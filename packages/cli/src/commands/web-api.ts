import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  deleteInstalledModel,
  getInstalledModelDetail,
  getModelInfo,
  getRecommendedModelInfoFiles,
  listInstalledModels,
  type InstalledModelFilter,
  type InstalledModelHub,
  type ModomoUserConfig,
} from '@modomo/core'
import type { WebRuntime } from './web-runtime.js'
import { runDownloadJob, type DownloadJobRequest } from './web-download.js'
import { t } from './i18n.js'

const LINK_PLATFORMS = ['webui', 'comfy', 'lmstudio'] as const

export interface WebApiContext {
  readonly: boolean
  effectiveStorageRoot: string
  host: string
  port: number
  version: string
  resolvedConfig: ModomoUserConfig
  runtime: WebRuntime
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

function redactConfig (c: ModomoUserConfig): ModomoUserConfig {
  const clone = JSON.parse(JSON.stringify(c)) as ModomoUserConfig
  if (clone.download?.aria2?.secret) {
    clone.download.aria2 = { ...clone.download.aria2, secret: '***' }
  }
  return clone
}

async function readJsonBody<T> (req: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) {
    throw new Error('empty_body')
  }
  return JSON.parse(raw) as T
}

function linkNotImplemented (platform: string, action: string) {
  return {
    error: 'not_implemented',
    message: t('linkNotImplemented', { action }),
    platform,
    supportedPlatforms: [...LINK_PLATFORMS],
  }
}

function normalizeInstalledModelHub (hub: string | null): InstalledModelFilter['hub'] {
  if (!hub) return undefined
  if (hub === 'hf' || hub === 'huggingface' || hub === 'civitai') return hub
  return undefined
}

function normalizeInstalledModelHubRequired (hub: string): InstalledModelHub | undefined {
  const value = hub.toLowerCase()
  if (value === 'hf' || value === 'huggingface') return 'huggingface'
  if (value === 'civitai') return 'civitai'
  return undefined
}

function mapDeleteInstalledModelError (error: unknown): { status: number; body: Record<string, unknown> } {
  if (!(error instanceof Error)) {
    return { status: 500, body: { error: 'delete_failed', message: String(error) } }
  }
  switch (error.message) {
    case 'installed_model_not_found':
      return { status: 404, body: { error: 'not_found', message: t('removeNotFound') } }
    case 'installed_model_invalid_hub':
    case 'installed_model_invalid_model_id':
    case 'installed_model_invalid_version':
      return { status: 400, body: { error: 'bad_request', message: t('removeInvalidRef') } }
    case 'installed_model_path_outside_storage':
    case 'installed_model_path_mismatch':
      return { status: 400, body: { error: 'bad_request', message: t('removeUnsafePath') } }
    default:
      return { status: 500, body: { error: 'delete_failed', message: error.message } }
  }
}

export async function handleApi (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WebApiContext
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase()
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = url.pathname.replace(/\/+$/, '') || '/'

  if (!pathname.startsWith('/api')) {
    return false
  }

  const writeBlocked = ctx.readonly && !['GET', 'HEAD', 'OPTIONS'].includes(method)

  if (pathname === '/api/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'HEAD'] })
      return true
    }
    if (method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end()
      return true
    }
    sendJson(res, 200, {
      ok: true,
      version: ctx.version,
      storageRoot: ctx.effectiveStorageRoot,
      readonly: ctx.readonly,
      host: ctx.host,
      port: ctx.port,
      downloadEngine: ctx.runtime.downloadEngine,
    })
    return true
  }

  if (pathname === '/api/config') {
    if (method === 'GET' || method === 'HEAD') {
      if (method === 'HEAD') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end()
        return true
      }
      sendJson(res, 200, redactConfig(ctx.resolvedConfig))
      return true
    }
    if (method === 'PUT' || method === 'PATCH' || method === 'POST' || method === 'DELETE') {
      if (writeBlocked) {
        sendJson(res, 403, { error: 'forbidden', message: t('readonlyConfigForbidden') })
        return true
      }
      sendJson(res, 501, { error: 'not_implemented', message: t('configSaveNotImplemented') })
      return true
    }
    sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'HEAD', 'PUT'] })
    return true
  }

  if (pathname === '/api/events') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] })
      return true
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    })
    res.write('retry: 5000\n\n')
    const send = (data: string) => {
      res.write(`data: ${data.replace(/\n/g, ' ')}\n\n`)
    }
    send('connected')
    const iv = setInterval(() => {
      send(`ping ${new Date().toISOString()}`)
    }, 15000)
    req.on('close', () => {
      clearInterval(iv)
    })
    return true
  }

  // GET /api/models/info?source=...
  if (pathname === '/api/models/info') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] })
      return true
    }
    const source = url.searchParams.get('source')?.trim()
    if (!source) {
      sendJson(res, 400, { error: 'bad_request', message: t('missingSourceQuery') })
      return true
    }
    try {
      const info = await getModelInfo(source)
      sendJson(res, 200, {
        ...info,
        versions: info.versions.map((version) => ({
          ...version,
          recommendedFileIds: getRecommendedModelInfoFiles(version.files).map((file) => file.id),
        })),
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      sendJson(res, 502, { error: 'upstream_error', message: msg })
    }
    return true
  }

  // GET/DELETE /api/library/models
  if (pathname === '/api/library/models') {
    if (method === 'GET') {
      try {
        const models = await listInstalledModels(ctx.effectiveStorageRoot, {
          hub: normalizeInstalledModelHub(url.searchParams.get('hub')),
          query: url.searchParams.get('query') ?? undefined,
          version: url.searchParams.get('versionId') ?? undefined,
        })
        sendJson(res, 200, {
          storageRoot: ctx.effectiveStorageRoot,
          models,
        })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        sendJson(res, 500, { error: 'library_scan_failed', message: msg })
      }
      return true
    }

    if (method === 'DELETE') {
      if (writeBlocked) {
        sendJson(res, 403, { error: 'forbidden', message: t('readonlyRemoveForbidden') })
        return true
      }
      let body: { hub?: string; modelId?: string; versionId?: string }
      try {
        body = await readJsonBody<{ hub?: string; modelId?: string; versionId?: string }>(req)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        sendJson(res, 400, { error: 'bad_request', message: msg })
        return true
      }
      const hub = body.hub ? normalizeInstalledModelHubRequired(body.hub) : undefined
      const modelId = body.modelId?.trim()
      const versionId = body.versionId?.trim()
      if (!hub || !modelId || !versionId) {
        sendJson(res, 400, { error: 'bad_request', message: t('invalidRemoveRequest') })
        return true
      }
      try {
        const removed = await deleteInstalledModel(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        sendJson(res, 200, { ok: true, removed })
      } catch (e) {
        const mapped = mapDeleteInstalledModelError(e)
        sendJson(res, mapped.status, mapped.body)
      }
      return true
    }

    sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'DELETE'] })
    return true
  }

  // GET /api/library/models/files?hub=&modelId=&versionId=
  if (pathname === '/api/library/models/files') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] })
      return true
    }
    const hub = normalizeInstalledModelHubRequired(url.searchParams.get('hub') ?? '')
    const modelId = url.searchParams.get('modelId')?.trim()
    const versionId = url.searchParams.get('versionId')?.trim()
    if (!hub || !modelId || !versionId) {
      sendJson(res, 400, { error: 'bad_request', message: t('invalidInstalledModelDetailRequest') })
      return true
    }
    try {
      const detail = await getInstalledModelDetail(ctx.effectiveStorageRoot, { hub, modelId, versionId })
      sendJson(res, 200, {
        hub: detail.hub,
        modelId: detail.modelId,
        versionId: detail.versionId,
        fileCount: detail.fileCount,
        sizeBytes: detail.sizeBytes,
        updatedAt: detail.updatedAt,
        files: detail.files,
      })
    } catch (e) {
      const mapped = mapDeleteInstalledModelError(e)
      sendJson(res, mapped.status, mapped.body)
    }
    return true
  }

  // POST /api/downloads
  if (pathname === '/api/downloads') {
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['POST'] })
      return true
    }
    if (writeBlocked) {
      sendJson(res, 403, { error: 'forbidden', message: t('readonlyDownloadForbidden') })
      return true
    }
    let body: DownloadJobRequest
    try {
      body = await readJsonBody<DownloadJobRequest>(req)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      sendJson(res, 400, { error: 'bad_request', message: msg })
      return true
    }
    if (!body.source?.trim() || !body.versionId || !Array.isArray(body.fileIds) || body.fileIds.length === 0) {
      sendJson(res, 400, {
        error: 'bad_request',
        message: t('invalidDownloadRequest'),
      })
      return true
    }
    try {
      const info = await getModelInfo(body.source.trim())
      const result = await runDownloadJob(ctx.runtime, info, {
        source: body.source.trim(),
        versionId: body.versionId,
        fileIds: body.fileIds,
      })
      if (result.error === 'not_implemented' || result.error === 'engine_not_available') {
        sendJson(res, 501, result)
        return true
      }
      const status = result.ok ? 200 : result.error === 'version_or_files_not_found' ? 404 : 207
      sendJson(res, status, result)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      sendJson(res, 502, { error: 'download_failed', message: msg })
    }
    return true
  }

  // GET /api/links/platforms
  if (pathname === '/api/links/platforms') {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] })
      return true
    }
    sendJson(res, 200, {
      platforms: LINK_PLATFORMS.map((id) => ({
        id,
        implemented: false,
        description: t('linkNotImplementedDescription'),
      })),
    })
    return true
  }

  // /api/links/:platform
  const linkMatch = pathname.match(/^\/api\/links\/([^/]+)$/)
  if (linkMatch) {
    const platform = decodeURIComponent(linkMatch[1]!)
    if (!LINK_PLATFORMS.includes(platform as (typeof LINK_PLATFORMS)[number])) {
      sendJson(res, 404, { error: 'not_found', message: t('unknownPlatform', { platform }) })
      return true
    }
    if (method === 'GET') {
      sendJson(res, 501, { ...linkNotImplemented(platform, 'list'), links: [] })
      return true
    }
    if (method === 'POST') {
      if (writeBlocked) {
        sendJson(res, 403, { error: 'forbidden', message: t('readonlyLinkForbidden') })
        return true
      }
      sendJson(res, 501, linkNotImplemented(platform, 'create'))
      return true
    }
    sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'POST'] })
    return true
  }

  if (writeBlocked && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    sendJson(res, 403, { error: 'forbidden', message: t('readonlyWriteForbidden') })
    return true
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'not_found', path: pathname })
    return true
  }

  return false
}
