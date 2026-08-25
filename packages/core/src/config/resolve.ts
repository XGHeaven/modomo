import { loadUserConfigSync } from './load'
import type { Aria2RpcConfig, DownloadEngine, DownloadUserConfig, ModomoUserConfig, WebUserConfig } from './schema'

function pickDownloadEngineFromEnv (): DownloadEngine | undefined {
  const v = process.env.MODOMO_DOWNLOAD_ENGINE
  if (v === 'builtin' || v === 'aria2') return v
  return undefined
}

function pickAria2FromEnv (): Partial<Aria2RpcConfig> | undefined {
  const host = process.env.MODOMO_ARIA2_HOST
  const portRaw = process.env.MODOMO_ARIA2_PORT
  const secret = process.env.MODOMO_ARIA2_SECRET
  const rpcPath = process.env.MODOMO_ARIA2_PATH
  const pathPrefix = process.env.MODOMO_ARIA2_PATH_PREFIX

  const out: Partial<Aria2RpcConfig> = {}
  if (host) out.host = host
  if (portRaw) {
    const port = Number(portRaw)
    if (Number.isFinite(port)) out.port = port
  }
  if (secret) out.secret = secret
  if (rpcPath) out.path = rpcPath
  if (pathPrefix) out.pathPrefix = pathPrefix
  return Object.keys(out).length > 0 ? out : undefined
}

function pickWebFromEnv (): Partial<WebUserConfig> | undefined {
  const host = process.env.MODOMO_WEB_HOST
  const portRaw = process.env.MODOMO_WEB_PORT

  const out: Partial<WebUserConfig> = {}
  if (host) out.host = host
  if (portRaw) {
    const port = Number(portRaw)
    if (Number.isFinite(port)) out.port = port
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 读取配置文件后，再应用环境变量覆盖（优先级：默认 < 配置文件 < 环境变量）。
 * CLI 层仍应以命令行参数覆盖此处结果（见 `spec/config-design.md`）。
 */
export function resolveUserConfigSync (configPath?: string): ModomoUserConfig {
  const base = loadUserConfigSync(configPath)
  const engine = pickDownloadEngineFromEnv()
  const aria2Env = pickAria2FromEnv()
  const webEnv = pickWebFromEnv()
  const storageRoot = process.env.MODOMO_STORAGE_ROOT
  const downloadProxy = process.env.MODOMO_DOWNLOAD_PROXY

  if (!engine && !aria2Env && !webEnv && !storageRoot && !downloadProxy) {
    return base
  }

  const download: DownloadUserConfig = {
    engine: base.download?.engine ?? 'builtin',
    proxy: base.download?.proxy,
    aria2: base.download?.aria2 ? { ...base.download.aria2 } : undefined,
  }
  if (engine) download.engine = engine
  if (downloadProxy) download.proxy = downloadProxy
  if (aria2Env) {
    download.aria2 = { ...(download.aria2 ?? {}), ...aria2Env }
  }

  return {
    ...base,
    ...(storageRoot ? { storage: { ...(base.storage ?? {}), root: storageRoot } } : {}),
    download,
    ...(webEnv ? { web: { ...(base.web ?? {}), ...webEnv } } : {}),
  }
}
