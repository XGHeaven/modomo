import * as path from 'node:path'
import * as fsp from 'node:fs/promises'
import { BuiltinDownloader, type ModelInfoFile, type ModelInfoResult } from '@modomo/core'
import type { WebRuntime } from './web-runtime.js'
import { t } from './i18n.js'
import { updateModelFileManifest } from './web-manifest.js'

export interface DownloadJobRequest {
  source: string
  versionId: string
  fileIds: string[]
  group?: string
}

export interface DownloadFileResult {
  fileId: string
  name: string
  dest: string
  status: 'completed' | 'failed' | 'skipped'
  message?: string
}

export interface DownloadJobResult {
  ok: boolean
  hub: ModelInfoResult['hub']
  modelId: string
  versionId: string
  engine: string
  results: DownloadFileResult[]
  error?: string
}

export type DownloadJobUpdate =
  | {
    type: 'started'
    files: Array<{ fileId: string; name: string; dest: string; totalBytes?: number }>
    totalBytes?: number
  }
  | { type: 'file-started'; fileId: string; name: string; completedBytes: number; totalBytes?: number }
  | { type: 'file-progress'; fileId: string; name: string; completedBytes: number; totalBytes?: number }
  | { type: 'file-finished'; fileId: string; name: string; status: DownloadFileResult['status'] }

function destRelativePath (info: ModelInfoResult, versionId: string, file: ModelInfoFile): string {
  const hubDir = info.hub === 'civitai' ? 'civitai' : 'huggingface'
  const rel = file.path || file.name
  return path.posix.join(hubDir, info.id, versionId, rel)
}

function findVersionFiles (
  info: ModelInfoResult,
  versionId: string,
  fileIds: string[]
): { versionName: string; files: ModelInfoFile[] } | null {
  const version = info.versions.find((v) => v.id === versionId)
  if (!version) {
    return null
  }
  const idSet = new Set(fileIds)
  const files = version.files.filter((f) => idSet.has(f.id))
  if (files.length === 0) {
    return null
  }
  return { versionName: version.name, files }
}

function delay (ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function folderProxyCandidates (
  sourceRoot: string,
  info: ModelInfoResult,
  versionId: string,
  file: ModelInfoFile
): string[] {
  const root = path.resolve(sourceRoot)
  const relativeFile = file.path || file.name
  const hubDirectory = info.hub === 'hf' ? 'hf' : 'civitai'
  const modelIds = [info.id]
  if (info.hub === 'hf') {
    const sourceId = (() => {
      if (!info.source.includes('://')) return info.source.split('@', 1)[0]
      try {
        return new URL(info.source).pathname.split('/').filter(Boolean).slice(0, 2).join('/')
      } catch {
        return undefined
      }
    })()
    if (sourceId && !modelIds.includes(sourceId)) modelIds.push(sourceId)
  }
  const relativeCandidates = [relativeFile]
  for (const modelId of modelIds) {
    relativeCandidates.push(
      path.join(modelId, relativeFile),
      path.join(modelId, versionId, relativeFile),
      path.join(hubDirectory, modelId, relativeFile),
      path.join(hubDirectory, modelId, versionId, relativeFile)
    )
  }
  const candidates: string[] = []
  for (const relativeCandidate of relativeCandidates) {
    const candidate = path.resolve(root, relativeCandidate)
    const relative = path.relative(root, candidate)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`folder_proxy_path_outside_root:${relativeFile}`)
    }
    if (!candidates.includes(candidate)) candidates.push(candidate)
  }
  return candidates
}

async function copyFolderProxyFile (
  runtime: WebRuntime,
  info: ModelInfoResult,
  versionId: string,
  destAbs: string,
  file: ModelInfoFile,
  onUpdate?: (update: DownloadJobUpdate) => void
): Promise<void> {
  const candidates = folderProxyCandidates(runtime.folderProxyRoot!, info, versionId, file)
  let sourceFile: string | undefined
  let sourceSize: number | undefined
  for (const candidate of candidates) {
    const candidateStat = await fsp.stat(candidate).catch(() => undefined)
    if (candidateStat?.isFile()) {
      sourceFile = candidate
      sourceSize = Number(candidateStat.size)
      break
    }
  }
  if (!sourceFile || sourceSize === undefined) {
    const tried = candidates.map((candidate) => path.relative(runtime.folderProxyRoot!, candidate)).join(',')
    throw new Error(`folder_proxy_file_not_found:${file.path || file.name}:tried=${tried}`)
  }
  if (path.resolve(sourceFile) === path.resolve(destAbs)) throw new Error('folder_proxy_matches_destination')

  await fsp.mkdir(path.dirname(destAbs), { recursive: true })
  const source = await fsp.open(sourceFile, 'r')
  const destination = await fsp.open(destAbs, 'w')
  const bytesPerSecond = runtime.folderProxyBytesPerSecond ?? 8 * 1024 * 1024
  const chunkSize = bytesPerSecond > 0
    ? Math.max(16 * 1024, Math.min(256 * 1024, Math.ceil(bytesPerSecond / 10)))
    : 256 * 1024
  const buffer = new Uint8Array(chunkSize)
  const startedAt = Date.now()
  let completedBytes = 0

  try {
    while (completedBytes < sourceSize) {
      const { bytesRead } = await source.read(buffer, 0, Math.min(buffer.length, sourceSize - completedBytes), completedBytes)
      if (bytesRead === 0) break
      await destination.write(buffer, 0, bytesRead, completedBytes)
      completedBytes += bytesRead
      onUpdate?.({
        type: 'file-progress',
        fileId: file.id,
        name: file.name,
        completedBytes,
        totalBytes: sourceSize,
      })
      if (bytesPerSecond > 0) {
        const expectedElapsed = (completedBytes / bytesPerSecond) * 1000
        const remainingDelay = expectedElapsed - (Date.now() - startedAt)
        if (remainingDelay > 1) await delay(remainingDelay)
      }
    }
  } finally {
    await Promise.all([source.close(), destination.close()])
  }
}

export async function runDownloadJob (
  runtime: WebRuntime,
  info: ModelInfoResult,
  req: DownloadJobRequest,
  onUpdate?: (update: DownloadJobUpdate) => void
): Promise<DownloadJobResult> {
  const picked = findVersionFiles(info, req.versionId, req.fileIds)
  if (!picked) {
    return {
      ok: false,
      hub: info.hub,
      modelId: info.id,
      versionId: req.versionId,
      engine: runtime.downloadEngine,
      results: [],
      error: 'version_or_files_not_found',
    }
  }

  for (const file of picked.files) {
    await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'queued')
  }

  onUpdate?.({
    type: 'started',
    files: picked.files.map((file) => ({
      fileId: file.id,
      name: file.name,
      dest: destRelativePath(info, req.versionId, file),
      totalBytes: file.sizeBytes,
    })),
    totalBytes: picked.files.every((file) => file.sizeBytes !== undefined)
      ? picked.files.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0)
      : undefined,
  })

  if (runtime.downloadEngine === 'aria2') {
    for (const file of picked.files) {
      await updateModelFileManifest(
        runtime.storageRoot,
        info,
        req.versionId,
        file,
        'failed',
        t('aria2WebNotImplemented')
      )
    }
    return {
      ok: false,
      hub: info.hub,
      modelId: info.id,
      versionId: req.versionId,
      engine: 'aria2',
      results: picked.files.map((f) => ({
        fileId: f.id,
        name: f.name,
        dest: destRelativePath(info, req.versionId, f),
        status: 'skipped' as const,
        message: t('aria2WebNotImplemented'),
      })),
      error: 'not_implemented',
    }
  }

  const results: DownloadFileResult[] = []
  for (const file of picked.files) {
    const destRel = destRelativePath(info, req.versionId, file)
    const destAbs = path.join(runtime.storageRoot, destRel)
    onUpdate?.({
      type: 'file-started',
      fileId: file.id,
      name: file.name,
      completedBytes: 0,
      totalBytes: file.sizeBytes,
    })
    await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'downloading')
    if (runtime.downloadEngine === 'folder-proxy') {
      try {
        await copyFolderProxyFile(runtime, info, req.versionId, destAbs, file, onUpdate)
        await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'completed')
        results.push({
          fileId: file.id,
          name: file.name,
          dest: destRel,
          status: 'completed',
          message: 'folder proxy copy',
        })
        onUpdate?.({ type: 'file-finished', fileId: file.id, name: file.name, status: 'completed' })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'failed', msg)
        results.push({ fileId: file.id, name: file.name, dest: destRel, status: 'failed', message: msg })
        onUpdate?.({ type: 'file-finished', fileId: file.id, name: file.name, status: 'failed' })
      }
      continue
    }
    if (!file.downloadUrl) {
      await updateModelFileManifest(
        runtime.storageRoot,
        info,
        req.versionId,
        file,
        'failed',
        t('missingDownloadUrl')
      )
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'failed',
        message: t('missingDownloadUrl'),
      })
      onUpdate?.({ type: 'file-finished', fileId: file.id, name: file.name, status: 'failed' })
      continue
    }
    try {
      const downloader = new BuiltinDownloader({
        proxy: runtime.config.download?.proxy,
        onProgress: (progress) => {
          onUpdate?.({
            type: 'file-progress',
            fileId: file.id,
            name: file.name,
            completedBytes: progress.completedBytes,
            totalBytes: progress.totalBytes ?? file.sizeBytes,
          })
        },
      })
      try {
        await downloader.downloadFile(file.downloadUrl, destAbs)
      } finally {
        await downloader.close()
      }
      await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'completed')
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'completed',
      })
      onUpdate?.({ type: 'file-finished', fileId: file.id, name: file.name, status: 'completed' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await updateModelFileManifest(runtime.storageRoot, info, req.versionId, file, 'failed', msg)
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'failed',
        message: msg,
      })
      onUpdate?.({ type: 'file-finished', fileId: file.id, name: file.name, status: 'failed' })
    }
  }

  const ok = results.every((r) => r.status === 'completed')
  return {
    ok,
    hub: info.hub,
    modelId: info.id,
    versionId: req.versionId,
    engine: runtime.downloadEngine,
    results,
    error: ok ? undefined : 'partial_or_failed',
  }
}
