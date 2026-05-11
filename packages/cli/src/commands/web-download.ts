import * as path from 'node:path'
import { BuiltinDownloader, type ModelInfoFile, type ModelInfoResult } from '@modomo/core'
import type { WebRuntime } from './web-runtime.js'
import { t } from './i18n.js'

export interface DownloadJobRequest {
  source: string
  versionId: string
  fileIds: string[]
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

export async function runDownloadJob (
  runtime: WebRuntime,
  info: ModelInfoResult,
  req: DownloadJobRequest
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

  if (runtime.downloadEngine === 'aria2') {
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
  const downloader = new BuiltinDownloader()
  for (const file of picked.files) {
    const destRel = destRelativePath(info, req.versionId, file)
    const destAbs = path.join(runtime.storageRoot, destRel)
    if (!file.downloadUrl) {
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'failed',
        message: t('missingDownloadUrl'),
      })
      continue
    }
    try {
      await downloader.downloadFile(file.downloadUrl, destAbs)
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'completed',
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      results.push({
        fileId: file.id,
        name: file.name,
        dest: destRel,
        status: 'failed',
        message: msg,
      })
    }
  }

  const ok = results.every((r) => r.status === 'completed')
  return {
    ok,
    hub: info.hub,
    modelId: info.id,
    versionId: req.versionId,
    engine: 'builtin',
    results,
    error: ok ? undefined : 'partial_or_failed',
  }
}
