import * as path from 'node:path'
import {
  BuiltinDownloader,
  CivitaiStorage,
  LocalFileSystem,
  Modomo,
  resolveUserConfigSync,
  type ModomoUserConfig,
} from '@modomo/core'

export interface WebRuntime {
  storageRoot: string
  config: ModomoUserConfig
  fs: LocalFileSystem
  storage: CivitaiStorage
  modomo: Modomo
  downloader: BuiltinDownloader
  downloadEngine: 'builtin' | 'aria2' | 'folder-proxy'
  folderProxyRoot?: string
  folderProxyBytesPerSecond?: number
}

export interface WebFolderProxyOptions {
  root: string
  bytesPerSecond?: number
}

export function createWebRuntime (
  effectiveStorageRoot: string,
  config?: ModomoUserConfig,
  folderProxy?: WebFolderProxyOptions
): WebRuntime {
  const resolved = config ?? resolveUserConfigSync()
  const storageRoot = path.resolve(effectiveStorageRoot)
  const fs = new LocalFileSystem(storageRoot)
  const storage = new CivitaiStorage(fs)
  const modomo = new Modomo()
  const downloader = new BuiltinDownloader({ proxy: resolved.download?.proxy })
  modomo.fs = fs
  const engine = resolved.download?.engine ?? 'builtin'
  return {
    storageRoot,
    config: { ...resolved, storage: { ...(resolved.storage ?? {}), root: storageRoot } },
    fs,
    storage,
    modomo,
    downloader,
    downloadEngine: folderProxy ? 'folder-proxy' : (engine === 'aria2' ? 'aria2' : 'builtin'),
    folderProxyRoot: folderProxy ? path.resolve(folderProxy.root) : undefined,
    folderProxyBytesPerSecond: folderProxy?.bytesPerSecond,
  }
}
