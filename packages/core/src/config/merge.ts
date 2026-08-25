import type { Aria2RpcConfig, DownloadUserConfig, ModomoUserConfig, StorageUserConfig, WebUserConfig } from './schema'
import { defaultUserConfig } from './defaults'

function isPlainObject (v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function mergeAria2 (base: Aria2RpcConfig | undefined, over: Aria2RpcConfig | undefined): Aria2RpcConfig | undefined {
  if (!base && !over) return undefined
  return { ...(base ?? {}), ...(over ?? {}) }
}

function mergeDownload (base: DownloadUserConfig, over: DownloadUserConfig | undefined): DownloadUserConfig {
  if (!over) return { ...base }
  return {
    engine: over.engine ?? base.engine,
    proxy: over.proxy ?? base.proxy,
    aria2: mergeAria2(base.aria2, over.aria2),
  }
}

function mergeWeb (base: WebUserConfig, over: WebUserConfig | undefined): WebUserConfig {
  if (!over) return { ...base }
  return {
    host: over.host ?? base.host,
    port: over.port ?? base.port,
  }
}

function mergeStorage (base: StorageUserConfig | undefined, over: StorageUserConfig | undefined): StorageUserConfig | undefined {
  if (!base && !over) return undefined
  return {
    ...(base ?? {}),
    ...(over ?? {}),
  }
}

/** 将文件中的部分配置与默认配置深度合并（仅处理已知字段）。 */
export function mergeUserConfig (partial: unknown): ModomoUserConfig {
  const base = defaultUserConfig()
  if (!isPlainObject(partial)) {
    return base
  }

  const out: ModomoUserConfig = { ...base }

  if (isPlainObject(partial.download)) {
    const d = partial.download as Record<string, unknown>
    const over: DownloadUserConfig = {
      engine:
        d.engine === 'builtin' || d.engine === 'aria2' ? d.engine : base.download!.engine,
    }
    if (typeof d.proxy === 'string' && d.proxy.length > 0) over.proxy = d.proxy
    if (isPlainObject(d.aria2)) {
      const a = d.aria2 as Record<string, unknown>
      const aria2: Aria2RpcConfig = {}
      if (typeof a.host === 'string') aria2.host = a.host
      if (typeof a.port === 'number' && Number.isFinite(a.port)) aria2.port = a.port
      if (typeof a.secret === 'string') aria2.secret = a.secret
      if (typeof a.path === 'string') aria2.path = a.path
      if (typeof a.pathPrefix === 'string') aria2.pathPrefix = a.pathPrefix
      if (Object.keys(aria2).length > 0) over.aria2 = aria2
    }
    out.download = mergeDownload(base.download!, over)
  }

  if (isPlainObject(partial.web)) {
    const w = partial.web as Record<string, unknown>
    const over: WebUserConfig = {}
    if (typeof w.host === 'string' && w.host.length > 0) over.host = w.host
    if (typeof w.port === 'number' && Number.isFinite(w.port)) over.port = w.port
    out.web = mergeWeb(base.web!, over)
  }

  if (isPlainObject(partial.storage)) {
    const s = partial.storage as Record<string, unknown>
    const over: StorageUserConfig = {}
    if (typeof s.root === 'string' && s.root.length > 0) over.root = s.root
    out.storage = mergeStorage(base.storage, over)
  }

  return out
}
