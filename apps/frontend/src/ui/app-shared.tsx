import { cn } from '../lib/utils'

export interface HealthPayload {
  ok: boolean
  version: string
  storageRoot: string
  configDirectory: string
  readonly: boolean
  host: string
  port: number
  downloadEngine: string
}

export interface ModelInfoFile {
  id: string
  path: string
  name: string
  sizeBytes?: number
  downloadUrl?: string
  primary?: boolean
  type?: string
  format?: string
}

export interface ModelInfoVersion {
  id: string
  name: string
  modelType?: WebuiModelType
  imageUrl?: string
  hash?: string
  files: ModelInfoFile[]
  recommendedFileIds?: string[]
  totalBytes?: number
  createdAt?: string
  updatedAt?: string
  baseModel?: string
}

export interface ModelInfoResult {
  hub: 'hf' | 'civitai'
  source: string
  id: string
  name: string
  url: string
  description?: string | null
  tags?: string[]
  downloads?: number
  likes?: number
  updatedAt?: string
  totalBytes?: number
  versions: ModelInfoVersion[]
}

export interface LinkPlatform {
  id: string
  implemented: boolean
  description: string
}

export type WebuiLinkKind = 'relative-symlink' | 'hardlink'
export type WebuiModelType = 'checkpoint' | 'lora' | 'controlnet' | 'embedding'

export interface WebuiLink {
  id: string
  hub: ManagedModel['hub']
  modelId: string
  versionId: string
  filePath: string
  modelType: WebuiModelType
  kind: WebuiLinkKind
  sourcePath: string
  targetPath: string
  sourceRelativePath: string
  targetRelativePath: string
  status: 'active' | 'broken' | 'missing' | 'source-missing' | 'conflict'
  createdAt: string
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

export type DownloadTaskState = 'queued' | 'running' | 'completed' | 'failed'

export interface DownloadWebTask {
  id: string
  type: 'download'
  group: string
  state: DownloadTaskState
  createdAt: string
  updatedAt: string
  request: { source: string; versionId: string; fileIds: string[]; group?: string }
  progress: {
    filesCompleted: number
    filesTotal: number
    completedBytes: number
    totalBytes?: number
    files: Array<{
      fileId: string
      name: string
      dest?: string
      status: 'queued' | 'downloading' | 'completed' | 'failed' | 'skipped'
      completedBytes: number
      totalBytes?: number
      message?: string
    }>
    currentFile?: {
      fileId: string
      name: string
      completedBytes: number
      totalBytes?: number
    }
  }
  result?: DownloadJobResult
  error?: { message: string; code?: string }
}

export type WebTaskEvent =
  | { type: 'connected'; tasks: DownloadWebTask[] }
  | { type: 'task'; task: DownloadWebTask }
  | { type: 'heartbeat'; timestamp: string }

export interface DownloadTaskGroup {
  key: string
  source: string
  versionId: string
  state: DownloadTaskState
  tasks: DownloadWebTask[]
  filesCompleted: number
  filesTotal: number
  completedBytes: number
  totalBytes?: number
}

export interface InstalledModel {
  hub: 'huggingface' | 'civitai'
  modelId: string
  versionId: string
  path: string
  fileCount: number
  sizeBytes: number
  updatedAt?: string
}

export interface ManagedModelVersion {
  id: string
  name: string
  modelType?: WebuiModelType
  imageUrl?: string
  baseModel?: string
  hash?: string
  localState: 'missing' | 'partial' | 'installed'
  manifestFiles: Array<{
    state: 'not_downloaded' | 'queued' | 'downloading' | 'completed' | 'failed'
    updatedAt: string
    localExists: boolean
    error?: string
    file: {
      id: string
      path: string
      name: string
      sizeBytes?: number
      primary?: boolean
      type?: string
      format?: string
    }
  }>
  installed?: InstalledModel
}

export interface ManagedModel {
  hub: 'huggingface' | 'civitai'
  modelId: string
  name: string
  source: string
  url?: string
  versions: ManagedModelVersion[]
}

export interface ManagedModelsPayload {
  storageRoot: string
  models: ManagedModel[]
}

export interface LinkDialogTarget {
  model: ManagedModel
  version: ManagedModelVersion
}

export interface LogicalFileDescriptor {
  id: string
  path: string
  name: string
  sizeBytes?: number
}

export interface LogicalFileGroup<T> {
  key: string
  name: string
  path: string
  files: T[]
  sharded: boolean
  expectedParts?: number
}

export function shardFileInfo (file: LogicalFileDescriptor) {
  const match = file.name.match(/^(.*?)-(\d+)-of-(\d+)(\.[^.]+)$/i)
  if (!match) return undefined
  const total = Number(match[3])
  if (total <= 1) return undefined
  const directoryEnd = file.path.lastIndexOf('/')
  const directory = directoryEnd >= 0 ? file.path.slice(0, directoryEnd + 1) : ''
  const logicalName = `${match[1]}${match[4]}`
  return {
    key: `shard:${directory}${logicalName}:${Number(match[3])}`,
    name: logicalName,
    path: `${directory}${logicalName}`,
    part: Number(match[2]),
    total,
  }
}

export function groupLogicalFiles<T> (
  files: T[],
  describe: (file: T) => LogicalFileDescriptor
): LogicalFileGroup<T>[] {
  const groups = new Map<string, LogicalFileGroup<T>>()
  for (const file of files) {
    const descriptor = describe(file)
    const shard = shardFileInfo(descriptor)
    const key = shard?.key ?? `file:${descriptor.id}`
    const group = groups.get(key) ?? {
      key,
      name: shard?.name ?? descriptor.name,
      path: shard?.path ?? descriptor.path,
      files: [],
      sharded: Boolean(shard),
      expectedParts: shard?.total,
    }
    group.files.push(file)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    if (!group.sharded) continue
    group.files.sort((left, right) => {
      const leftPart = shardFileInfo(describe(left))?.part ?? 0
      const rightPart = shardFileInfo(describe(right))?.part ?? 0
      return leftPart - rightPart
    })
  }
  return [...groups.values()]
}

export function totalLogicalFileBytes<T> (
  group: LogicalFileGroup<T>,
  describe: (file: T) => LogicalFileDescriptor
): number | undefined {
  const sizes = group.files.map((file) => describe(file).sizeBytes)
  return sizes.every((size) => size !== undefined)
    ? sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
    : undefined
}

export type Section = 'models' | 'links' | 'status'

export interface AppRoute {
  section: Section
  model?: {
    hub: ManagedModel['hub']
    modelId: string
    versionId?: string
  }
}

export const sections: Array<{ value: Section; label: string }> = [
  { value: 'models', label: '模型管理' },
  { value: 'links', label: '应用绑定' },
  { value: 'status', label: '状态' },
]

export function safeDecodeURIComponent (value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

export function hasDistinctSecondaryText (primary: string, secondary?: string | null): secondary is string {
  return Boolean(secondary && secondary.trim() && secondary.trim() !== primary.trim())
}

export function readAppRoute (): AppRoute {
  const parts = window.location.pathname.split('/').filter(Boolean)
  if (parts[0] === 'links') return { section: 'links' }
  if (parts[0] === 'status') return { section: 'status' }
  if (parts[0] === 'models' && parts.length >= 3) {
    const hub = parts[1]
    const modelId = safeDecodeURIComponent(parts.slice(2).join('/'))
    if ((hub === 'huggingface' || hub === 'civitai') && modelId) {
      return {
        section: 'models',
        model: {
          hub,
          modelId,
          versionId: new URLSearchParams(window.location.search).get('version') ?? undefined,
        },
      }
    }
  }
  return { section: 'models' }
}

export function sectionPath (section: Section): string {
  return section === 'models' ? '/models' : `/${section}`
}

export function modelPath (model: Pick<ManagedModel, 'hub' | 'modelId'>, versionId?: string): string {
  const params = new URLSearchParams()
  if (versionId) params.set('version', versionId)
  const query = params.toString()
  return `/models/${model.hub}/${encodeURIComponent(model.modelId)}${query ? `?${query}` : ''}`
}

export async function loadJson<T> (url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = await response.json().catch(() => ({})) as { message?: string; error?: string }
  if (!response.ok) {
    throw new Error(payload.message || payload.error || `${response.status} ${response.statusText}`)
  }
  return payload as T
}

export function managedModelToInfo (model: ManagedModel): ModelInfoResult {
  return {
    hub: model.hub === 'huggingface' ? 'hf' : 'civitai',
    source: model.source,
    id: model.modelId,
    name: model.name,
    url: model.url ?? model.source,
    versions: model.versions.map((version) => ({
      id: version.id,
      name: version.name,
      modelType: version.modelType,
      imageUrl: version.imageUrl,
      baseModel: version.baseModel,
      hash: version.hash,
      files: version.manifestFiles.map((manifest) => ({
        id: manifest.file.id,
        path: manifest.file.path,
        name: manifest.file.name,
        sizeBytes: manifest.file.sizeBytes,
        primary: manifest.file.primary,
        type: manifest.file.type,
        format: manifest.file.format,
      })),
    })),
  }
}

export function formatBytes (value?: number): string {
  if (typeof value !== 'number') {
    return '-'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

export function formatNumber (value?: number): string {
  return typeof value === 'number' ? value.toLocaleString() : '-'
}

export function shortHash (value?: string): string {
  return value ? value.slice(0, 12) : '未记录'
}

export function ModelCover ({ src, alt, className }: { src?: string; alt: string; className?: string }) {
  if (!src) return null
  return (
    <img
      src={src}
      alt={alt}
      loading='lazy'
      referrerPolicy='no-referrer'
      className={cn('shrink-0 rounded-md border bg-muted object-cover', className)}
      onError={(event) => { event.currentTarget.hidden = true }}
    />
  )
}

export function defaultSelectedFileIds (
  version?: ModelInfoVersion,
  managedVersion?: ManagedModelVersion,
  hub?: ModelInfoResult['hub']
): string[] {
  if (!version) {
    return []
  }
  const completedIds = new Set(
    managedVersion?.manifestFiles
      .filter((manifest) => manifest.localExists)
      .map((manifest) => manifest.file.id) ?? []
  )
  if (hub === 'civitai') {
    const primaryIds = version.files
      .filter((file) => file.primary === true && !completedIds.has(file.id))
      .map((file) => file.id)
    if (primaryIds.length > 0) {
      return primaryIds
    }
  }
  if (version.recommendedFileIds && version.recommendedFileIds.length > 0) {
    return version.recommendedFileIds.filter((id) => !completedIds.has(id))
  }
  const downloadable = version.files.filter((file) => file.downloadUrl && !completedIds.has(file.id))
  if (downloadable.length === 0) {
    return []
  }
  const largest = [...downloadable].sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0))[0]
  return largest ? [largest.id] : []
}

export function modelDownloadGroup (info: ModelInfoResult, versionId: string): string {
  return `${info.hub}:${info.id}:${versionId}`
}

export function groupDownloadTasks (tasks: DownloadWebTask[]): DownloadTaskGroup[] {
  const groups = new Map<string, DownloadWebTask>()
  for (const task of tasks) {
    const current = groups.get(task.group)
    if (!current || task.createdAt.localeCompare(current.createdAt) > 0) {
      groups.set(task.group, task)
    }
  }
  return [...groups.entries()].map(([key, task]) => {
    return {
      key,
      source: task.request.source,
      versionId: task.request.versionId,
      state: task.state,
      tasks: [task],
      filesCompleted: task.progress.filesCompleted,
      filesTotal: task.progress.filesTotal,
      completedBytes: task.progress.completedBytes,
      totalBytes: task.progress.totalBytes,
    }
  }).sort((a, b) => b.tasks[0].createdAt.localeCompare(a.tasks[0].createdAt))
}

export function logicalDownloadFileCounts (group: DownloadTaskGroup) {
  const files = group.tasks.flatMap((task) => task.progress.files.map((file) => ({ ...file, taskId: task.id })))
  const logicalFiles = groupLogicalFiles(files, (file) => ({
    id: `${file.taskId}:${file.fileId}`,
    path: file.dest ?? file.name,
    name: file.name,
    sizeBytes: file.totalBytes,
  }))
  return {
    completed: logicalFiles.filter((logicalFile) =>
      logicalFile.files.every((file) => file.status === 'completed' || file.status === 'skipped')
    ).length,
    total: logicalFiles.length,
  }
}
