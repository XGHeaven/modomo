import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as http from 'node:http'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ModomoUserConfig } from '@modomo/core'
import { handleApi } from './web-api.js'
import { createWebRuntime } from './web-runtime.js'
import { WebTaskManager } from './web-tasks.js'
import { reconcileInterruptedModelDownloads } from './web-manifest.js'
import { t } from './i18n.js'

export interface WebCommandArgv {
  host: string
  port: number
  configDirectory: string
  open?: boolean
  readonly: boolean
  folderProxy?: string
  folderProxyBytesPerSecond?: number
}

export function parseByteRate (value: string | number): number {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0) return value
    throw new Error('invalid_transfer_speed')
  }
  const normalized = value.trim().toLowerCase().replace(/\s+/g, '')
  if (normalized === 'unlimited' || normalized === 'unlimited/s') return 0
  const match = normalized.match(/^(\d+(?:\.\d+)?)(b|k|kb|kib|m|mb|mib|g|gb|gib)?(?:\/s|ps)?$/)
  if (!match) throw new Error(`invalid_transfer_speed:${value}`)
  const amount = Number(match[1])
  const unit = match[2] ?? 'b'
  const multipliers: Record<string, number> = {
    b: 1,
    k: 1024,
    kb: 1024,
    kib: 1024,
    m: 1024 ** 2,
    mb: 1024 ** 2,
    mib: 1024 ** 2,
    g: 1024 ** 3,
    gb: 1024 ** 3,
    gib: 1024 ** 3,
  }
  const result = amount * multipliers[unit]
  if (!Number.isFinite(result) || result < 0) throw new Error(`invalid_transfer_speed:${value}`)
  return Math.round(result)
}

function cliPackageRoot (fromImportMetaUrl: string): string {
  return path.dirname(fileURLToPath(new URL('../../package.json', fromImportMetaUrl)))
}

function readCliVersion (fromImportMetaUrl: string): string {
  try {
    const pkgPath = fileURLToPath(new URL('../../package.json', fromImportMetaUrl))
    const raw = fs.readFileSync(pkgPath, 'utf8')
    const j = JSON.parse(raw) as { version?: string }
    return j.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function contentType (filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.png': 'image/png',
    '.webp': 'image/webp',
  }
  return map[ext] ?? 'application/octet-stream'
}

function sendJson (res: ServerResponse, status: number, body: unknown): void {
  const payload = `${JSON.stringify(body)}\n`
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  })
  res.end(payload)
}

function isSafeStaticSegment (seg: string): boolean {
  return seg.length > 0 && seg !== '.' && seg !== '..'
}

function openBrowser (url: string): void {
  const isWin = process.platform === 'win32'
  const isMac = process.platform === 'darwin'
  const cmd = isWin ? 'cmd' : isMac ? 'open' : 'xdg-open'
  const args = isWin ? ['/c', 'start', '', url] : [url]
  try {
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref()
  } catch {
    // ignore
  }
}

async function tryListen (
  server: http.Server,
  host: string,
  port: number,
  maxAttempts: number
): Promise<number> {
  let lastErr: NodeJS.ErrnoException | undefined
  for (let i = 0; i < maxAttempts; i++) {
    const p = port + i
    try {
      await new Promise<void>((resolve, reject) => {
        const onErr = (err: NodeJS.ErrnoException) => {
          server.removeListener('error', onErr)
          reject(err)
        }
        server.once('error', onErr)
        server.listen(p, host, () => {
          server.removeListener('error', onErr)
          resolve()
        })
      })
      return p
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      lastErr = err
      if (err.code !== 'EADDRINUSE') {
        throw err
      }
    }
  }
  throw lastErr ?? new Error(t('portBindFailed'))
}

async function serveStatic (
  req: IncomingMessage,
  res: ServerResponse,
  staticRoot: string
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, { error: 'method_not_allowed' })
    return
  }

  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = decodeURIComponent(url.pathname)
  if (pathname.includes('\0')) {
    sendJson(res, 400, { error: 'bad_request' })
    return
  }

  const segments = pathname.split('/').filter(Boolean)
  if (!segments.every(isSafeStaticSegment)) {
    sendJson(res, 400, { error: 'bad_request' })
    return
  }

  let filePath = path.join(staticRoot, ...segments)
  const statTry = async (p: string) => {
    try {
      return await fsp.stat(p)
    } catch {
      return null
    }
  }

  let st = await statTry(filePath)
  if (st?.isDirectory()) {
    filePath = path.join(filePath, 'index.html')
    st = await statTry(filePath)
  }

  if (!st?.isFile()) {
    filePath = path.join(staticRoot, 'index.html')
    st = await statTry(filePath)
  }

  if (!st?.isFile()) {
    sendJson(res, 404, { error: 'not_found', message: t('frontendMissing') })
    return
  }

  const ctype = contentType(filePath)
  if (method === 'HEAD') {
    res.writeHead(200, {
      'Content-Type': ctype,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    })
    res.end()
    return
  }

  res.writeHead(200, {
    'Content-Type': ctype,
    'Content-Length': st.size,
    'Cache-Control': pathname.endsWith('.html') ? 'no-store' : 'public, max-age=3600',
  })
  fs.createReadStream(filePath).pipe(res)
}

export async function startWebServer (
  argv: WebCommandArgv,
  resolvedConfig: ModomoUserConfig,
  effectiveStorageRoot: string
): Promise<void> {
  const here = import.meta.url
  const staticRoot = path.join(cliPackageRoot(here), 'assets/frontend')
  const version = readCliVersion(here)
  const host = argv.host
  const readonly = argv.readonly

  if (!argv.folderProxy && argv.folderProxyBytesPerSecond !== undefined) {
    throw new Error(t('webFolderProxySpeedRequiresFolder'))
  }
  if (argv.folderProxy) {
    const sourceStat = await fsp.stat(argv.folderProxy).catch(() => undefined)
    if (!sourceStat?.isDirectory()) throw new Error(t('webFolderProxyInvalid', { path: argv.folderProxy }))
  }
  const runtime = createWebRuntime(
    effectiveStorageRoot,
    resolvedConfig,
    argv.folderProxy
      ? { root: argv.folderProxy, bytesPerSecond: argv.folderProxyBytesPerSecond }
      : undefined
  )
  const tasks = new WebTaskManager()
  await reconcileInterruptedModelDownloads(effectiveStorageRoot)

  const server = http.createServer((req, res) => {
    const addr = server.address() as import('node:net').AddressInfo | null
    const ctx = {
      readonly,
      effectiveStorageRoot,
      configDirectory: argv.configDirectory,
      host,
      port: addr?.port ?? argv.port,
      version,
      resolvedConfig: runtime.config,
      runtime,
      tasks,
    }
    handleApi(req, res, ctx)
      .then((handled) => {
        if (handled) {
          return
        }
        return serveStatic(req, res, staticRoot)
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        sendJson(res, 500, { error: 'internal_error', message: msg })
      })
  })

  const actualPort = await tryListen(server, host, argv.port, 12)

  const displayHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const baseUrl = `http://${displayHost}:${actualPort}`

  console.log(`${t('webStarted')}: ${baseUrl}`)

  if (argv.open !== false) {
    openBrowser(baseUrl)
  }
}
