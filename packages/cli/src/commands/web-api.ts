import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  deleteInstalledModel,
  getInstalledModelDetail,
  getModelInfo,
  getRecommendedModelInfoFiles,
  listInstalledModels,
  ModelType,
  WebuiLinkManager,
  type CreateWebuiLinkInput,
  type InstalledModel,
  type InstalledModelFilter,
  type InstalledModelHub,
  type ModomoUserConfig,
} from '@modomo/core'
import type { WebRuntime } from './web-runtime.js'
import {
  runDownloadJob,
  type DownloadJobRequest,
  type DownloadJobUpdate,
} from './web-download.js'
import { WebTaskManager, type DownloadTaskProgress } from './web-tasks.js'
import {
  ensureInstalledModelManifests,
  listManagedModelVersions,
  markManagedVersionNotDownloaded,
  modelManifestPayloadExists,
  registerModelInfo,
  type ModelFileManifest,
} from './web-manifest.js'
import { t } from './i18n.js'

const LINK_PLATFORMS = ['webui', 'comfy', 'lmstudio'] as const

function mapWebuiLinkError (error: unknown): { status: number; body: Record<string, unknown> } {
  const message = error instanceof Error ? error.message : String(error)
  if (message === 'webui_link_not_found') return { status: 404, body: { error: 'not_found', message: '未找到该绑定记录' } }
  if (message === 'webui_link_target_conflict') return { status: 409, body: { error: 'target_conflict', message: '目标文件名已被其他绑定或本地文件占用' } }
  if (message === 'webui_link_target_changed') return { status: 409, body: { error: 'target_changed', message: '目标已被外部修改，为避免误删已停止解绑' } }
  if (message === 'webui_link_source_not_found') return { status: 404, body: { error: 'source_not_found', message: '本地模型文件不存在，无法创建绑定' } }
  if (message === 'webui_link_hardlink_cross_device' || (error as NodeJS.ErrnoException)?.code === 'EXDEV') {
    return { status: 400, body: { error: 'cross_device', message: '硬链接要求来源和目标位于同一文件系统，请改用相对软链接' } }
  }
  if (message.startsWith('webui_link_') || message.startsWith('installed_model_invalid_')) {
    return { status: 400, body: { error: 'bad_request', message } }
  }
  return { status: 500, body: { error: 'link_failed', message } }
}

export function determineManagedLocalState (
  manifests: Array<{ localExists: boolean; state: string }>,
  hasInstalledPayload: boolean
): 'missing' | 'partial' | 'installed' {
  const localFileCount = manifests.filter((manifest) => manifest.localExists).length
  if (
    manifests.length > 0 &&
    localFileCount === manifests.length &&
    manifests.every((manifest) => manifest.state === 'completed')
  ) return 'installed'
  if (localFileCount > 0 || hasInstalledPayload) return 'partial'
  return 'missing'
}

export interface WebApiContext {
  readonly: boolean
  effectiveStorageRoot: string
  configDirectory: string
  host: string
  port: number
  version: string
  resolvedConfig: ModomoUserConfig
  runtime: WebRuntime
  tasks: WebTaskManager
}

async function executeDownloadTask (
  ctx: WebApiContext,
  taskId: string,
  request: DownloadJobRequest
): Promise<void> {
  ctx.tasks.update(taskId, { state: 'running' })
  const fileBytes = new Map<string, number>()
  const completedFiles = new Set<string>()
  let taskFiles: DownloadTaskProgress['files'] = request.fileIds.map((fileId) => ({
    fileId,
    name: fileId,
    status: 'queued',
    completedBytes: 0,
  }))
  let totalBytes: number | undefined
  let currentFile: DownloadTaskProgress['currentFile']
  let lastProgressAt = 0

  const publishProgress = (update: DownloadJobUpdate): void => {
    if (update.type === 'started') {
      totalBytes = update.totalBytes
      taskFiles = update.files.map((file) => ({
        ...file,
        status: 'queued',
        completedBytes: 0,
      }))
    } else if (update.type === 'file-started') {
      currentFile = {
        fileId: update.fileId,
        name: update.name,
        completedBytes: update.completedBytes,
        totalBytes: update.totalBytes,
      }
      taskFiles = taskFiles.map((file) => file.fileId === update.fileId
        ? { ...file, status: 'downloading', completedBytes: update.completedBytes, totalBytes: update.totalBytes }
        : file)
    } else if (update.type === 'file-progress') {
      fileBytes.set(update.fileId, update.completedBytes)
      currentFile = {
        fileId: update.fileId,
        name: update.name,
        completedBytes: update.completedBytes,
        totalBytes: update.totalBytes,
      }
      taskFiles = taskFiles.map((file) => file.fileId === update.fileId
        ? { ...file, status: 'downloading', completedBytes: update.completedBytes, totalBytes: update.totalBytes }
        : file)
      if (taskFiles.every((file) => file.totalBytes !== undefined)) {
        totalBytes = taskFiles.reduce((sum, file) => sum + (file.totalBytes ?? 0), 0)
      }
      const now = Date.now()
      const isFinalProgress = update.totalBytes !== undefined && update.completedBytes >= update.totalBytes
      if (!isFinalProgress && now - lastProgressAt < 200) return
      lastProgressAt = now
    } else {
      completedFiles.add(update.fileId)
      currentFile = undefined
      taskFiles = taskFiles.map((file) => file.fileId === update.fileId
        ? { ...file, status: update.status }
        : file)
    }

    const current = ctx.tasks.get(taskId)
    if (!current) return
    ctx.tasks.update(taskId, {
      progress: {
        filesCompleted: completedFiles.size,
        filesTotal: current.progress.filesTotal,
        completedBytes: [...fileBytes.values()].reduce((sum, value) => sum + value, 0),
        totalBytes,
        files: taskFiles,
        currentFile,
      },
    })
  }

  try {
    const info = await getModelInfo(request.source)
    const result = await runDownloadJob(ctx.runtime, info, request, publishProgress)
    const current = ctx.tasks.get(taskId)
    const resultByFileId = new Map(result.results.map((file) => [file.fileId, file]))
    ctx.tasks.update(taskId, {
      state: result.ok ? 'completed' : 'failed',
      result,
      error: result.ok ? undefined : { message: result.error ?? 'download_failed', code: result.error },
      progress: current
        ? {
            ...current.progress,
            filesCompleted: result.results.length,
            files: current.progress.files.map((file) => {
              const finalResult = resultByFileId.get(file.fileId)
              return finalResult
                ? { ...file, status: finalResult.status, message: finalResult.message }
                : file
            }),
          }
        : undefined,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    ctx.tasks.update(taskId, {
      state: 'failed',
      error: { message, code: 'download_failed' },
      progress: ctx.tasks.get(taskId)
        ? {
            ...ctx.tasks.get(taskId)!.progress,
            files: ctx.tasks.get(taskId)!.progress.files.map((file) => ({
              ...file,
              status: 'failed',
              message,
            })),
          }
        : undefined,
    })
  }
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
  if (clone.download?.proxy) {
    try {
      const proxy = new URL(clone.download.proxy)
      if (proxy.username) proxy.username = '***'
      if (proxy.password) proxy.password = '***'
      clone.download.proxy = proxy.toString()
    } catch {
      clone.download.proxy = '***'
    }
  }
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

function serializeModelInfo (info: Awaited<ReturnType<typeof getModelInfo>>) {
  return {
    ...info,
    versions: info.versions.map((version) => ({
      ...version,
      recommendedFileIds: getRecommendedModelInfoFiles(version.files, info.hub).map((file) => file.id),
    })),
  }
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
      configDirectory: ctx.configDirectory,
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
    res.write('retry: 2000\n\n')
    const send = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`)
    }
    const unsubscribe = ctx.tasks.subscribe(send)
    const iv = setInterval(() => {
      send({ type: 'heartbeat', timestamp: new Date().toISOString() })
    }, 15000)
    req.on('close', () => {
      clearInterval(iv)
      unsubscribe()
    })
    return true
  }

  // GET/POST /api/models
  if (pathname === '/api/models') {
    if (method === 'GET') {
      try {
        const [managedVersions, installedModels] = await Promise.all([
          listManagedModelVersions(ctx.effectiveStorageRoot),
          listInstalledModels(ctx.effectiveStorageRoot),
        ])
        type ManagedManifestFile = ModelFileManifest & { localExists: boolean }
        const records = new Map<string, {
          hub: InstalledModelHub
          modelId: string
          name: string
          source: string
          url?: string
          versions: Array<{
            id: string
            name: string
            hash?: string
            imageUrl?: string
            baseModel?: string
            modelType?: ModelType
            localState: 'missing' | 'partial' | 'installed'
            manifestFiles: ManagedManifestFile[]
            installed?: InstalledModel
          }>
        }>()

        for (const version of managedVersions) {
          const manifestFiles = await Promise.all(version.files.map(async (manifest) => ({
            ...manifest,
            localExists: await modelManifestPayloadExists(ctx.effectiveStorageRoot, manifest),
          })))
          const installed = installedModels.find((candidate) =>
            candidate.hub === version.hub &&
            candidate.modelId === version.modelId &&
            candidate.versionId === version.versionId
          )
          const localState = determineManagedLocalState(manifestFiles, Boolean(installed))
          const key = `${version.hub}:${version.modelId}`
          const record = records.get(key) ?? {
            hub: version.hub,
            modelId: version.modelId,
            name: version.modelName,
            source: version.source,
            url: version.url,
            versions: [],
          }
          record.versions.push({
            id: version.versionId,
            name: version.versionName,
            hash: version.versionHash,
            imageUrl: version.versionImageUrl,
            baseModel: version.versionBaseModel,
            modelType: version.modelType,
            localState,
            manifestFiles,
            installed,
          })
          records.set(key, record)
        }

        for (const installed of installedModels) {
          const key = `${installed.hub}:${installed.modelId}`
          const fallbackSource = installed.hub === 'huggingface'
            ? installed.modelId
            : `https://civitai.com/models/${installed.modelId}`
          const record = records.get(key) ?? {
            hub: installed.hub,
            modelId: installed.modelId,
            name: installed.modelId,
            source: fallbackSource,
            versions: [],
          }
          const existingVersion = record.versions.find((version) => version.id === installed.versionId)
          if (existingVersion) {
            existingVersion.installed = installed
          } else {
            record.versions.push({
              id: installed.versionId,
              name: installed.versionId,
              localState: 'installed',
              manifestFiles: [],
              installed,
            })
          }
          records.set(key, record)
        }

        sendJson(res, 200, {
          storageRoot: ctx.effectiveStorageRoot,
          models: [...records.values()].map((model) => ({
            ...model,
            versions: model.versions.sort((a, b) => a.name.localeCompare(b.name)),
          })).sort((a, b) => a.name.localeCompare(b.name)),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 500, { error: 'model_list_failed', message })
      }
      return true
    }

    if (method === 'POST') {
      if (writeBlocked) {
        sendJson(res, 403, { error: 'forbidden', message: t('readonlyWriteForbidden') })
        return true
      }
      let body: { source?: string }
      try {
        body = await readJsonBody<{ source?: string }>(req)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 400, { error: 'bad_request', message })
        return true
      }
      const source = body.source?.trim()
      if (!source) {
        sendJson(res, 400, { error: 'bad_request', message: t('missingSourceQuery') })
        return true
      }
      try {
        const info = await getModelInfo(source)
        await registerModelInfo(ctx.effectiveStorageRoot, info)
        sendJson(res, 201, serializeModelInfo(info))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const status = message.startsWith('manifest_path_conflict:') ? 409 : 502
        sendJson(res, status, { error: status === 409 ? 'manifest_path_conflict' : 'upstream_error', message })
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
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, 400, { error: 'bad_request', message })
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
        await ensureInstalledModelManifests(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        const removed = await deleteInstalledModel(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        await markManagedVersionNotDownloaded(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        sendJson(res, 200, { ok: true, removed })
      } catch (error) {
        const mapped = mapDeleteInstalledModelError(error)
        sendJson(res, mapped.status, mapped.body)
      }
      return true
    }

    sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'POST', 'DELETE'] })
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
      sendJson(res, 200, serializeModelInfo(info))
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
        await ensureInstalledModelManifests(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        const removed = await deleteInstalledModel(ctx.effectiveStorageRoot, { hub, modelId, versionId })
        await markManagedVersionNotDownloaded(ctx.effectiveStorageRoot, { hub, modelId, versionId })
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

  // GET/POST /api/downloads
  if (pathname === '/api/downloads') {
    if (method === 'GET') {
      sendJson(res, 200, { tasks: ctx.tasks.list() })
      return true
    }
    if (method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'POST'] })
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
    if (
      !body.source?.trim() ||
      !body.versionId?.trim() ||
      !Array.isArray(body.fileIds) ||
      body.fileIds.length === 0 ||
      !body.fileIds.every((fileId) => typeof fileId === 'string' && fileId.trim().length > 0) ||
      (body.group !== undefined && (typeof body.group !== 'string' || body.group.trim().length === 0))
    ) {
      sendJson(res, 400, {
        error: 'bad_request',
        message: t('invalidDownloadRequest'),
      })
      return true
    }
    const request: DownloadJobRequest = {
      source: body.source.trim(),
      versionId: body.versionId.trim(),
      fileIds: [...new Set(body.fileIds.map((fileId) => fileId.trim()))],
      group: body.group?.trim(),
    }
    const group = request.group ?? `${request.source}#${request.versionId}`
    const active = ctx.tasks.getActiveDownloadByGroup(group)
    if (active) {
      sendJson(res, 202, { task: active, reused: true })
      return true
    }
    const task = ctx.tasks.createDownload(request)
    sendJson(res, 202, { task })
    ctx.tasks.schedule(task.id, () => executeDownloadTask(ctx, task.id, request))
    return true
  }

  const downloadTaskMatch = pathname.match(/^\/api\/downloads\/([^/]+)$/)
  if (downloadTaskMatch) {
    if (method !== 'GET') {
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET'] })
      return true
    }
    const task = ctx.tasks.get(decodeURIComponent(downloadTaskMatch[1]!))
    if (!task) {
      sendJson(res, 404, { error: 'not_found', message: 'Download task not found' })
      return true
    }
    sendJson(res, 200, { task })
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
        implemented: id === 'webui',
        description: id === 'webui'
          ? '通过 prelude/webui 统一组织模型文件，支持相对软链接和硬链接'
          : t('linkNotImplementedDescription'),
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
    if (platform === 'webui') {
      const manager = new WebuiLinkManager(ctx.effectiveStorageRoot)
      if (method === 'GET') {
        try {
          sendJson(res, 200, { platform, root: manager.platformRoot, links: await manager.list() })
        } catch (error) {
          const mapped = mapWebuiLinkError(error)
          sendJson(res, mapped.status, mapped.body)
        }
        return true
      }
      if (method === 'POST') {
        if (writeBlocked) {
          sendJson(res, 403, { error: 'forbidden', message: t('readonlyLinkForbidden') })
          return true
        }
        try {
          const body = await readJsonBody<Partial<CreateWebuiLinkInput>>(req)
          if (
            (body.hub !== 'huggingface' && body.hub !== 'civitai') ||
            typeof body.modelId !== 'string' || typeof body.versionId !== 'string' ||
            typeof body.filePath !== 'string' || typeof body.modelType !== 'string' ||
            !Object.values(ModelType).includes(body.modelType as ModelType)
          ) throw new Error('webui_link_invalid_request')
          const link = await manager.create(body as CreateWebuiLinkInput)
          sendJson(res, 201, { link })
        } catch (error) {
          const mapped = mapWebuiLinkError(error)
          sendJson(res, mapped.status, mapped.body)
        }
        return true
      }
      if (method === 'DELETE') {
        if (writeBlocked) {
          sendJson(res, 403, { error: 'forbidden', message: t('readonlyLinkForbidden') })
          return true
        }
        try {
          const body = await readJsonBody<{ id?: string }>(req)
          if (!body.id?.trim()) throw new Error('webui_link_invalid_request')
          const link = await manager.remove(body.id.trim())
          sendJson(res, 200, { ok: true, link })
        } catch (error) {
          const mapped = mapWebuiLinkError(error)
          sendJson(res, mapped.status, mapped.body)
        }
        return true
      }
      sendJson(res, 405, { error: 'method_not_allowed', allowed: ['GET', 'POST', 'DELETE'] })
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
