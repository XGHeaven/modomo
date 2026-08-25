import { ModelType } from './type'

export type ModelInfoHub = 'hf' | 'civitai'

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
  modelType?: ModelType
  imageUrl?: string
  hash?: string
  files: ModelInfoFile[]
  totalBytes?: number
  createdAt?: string
  updatedAt?: string
  baseModel?: string
}

export interface ModelInfoResult {
  hub: ModelInfoHub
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
  raw?: unknown
}

interface HuggingFaceRef {
  repo: string
  revision: string
  pathFilter?: string
}

interface HuggingFaceApiModel {
  id?: string
  modelId?: string
  tags?: string[]
  downloads?: number
  likes?: number
  lastModified?: string
  sha?: string
  [key: string]: unknown
}

interface HuggingFaceTreeFile {
  type: 'file' | 'directory'
  path: string
  size?: number
  lfs?: {
    size?: number
    oid?: string
  }
  [key: string]: unknown
}

interface CivitaiModelResponse {
  id: number
  name: string
  description?: string | null
  tags?: string[]
  stats?: {
    downloadCount?: number
    favoriteCount?: number
    thumbsUpCount?: number
    [key: string]: unknown
  }
  modelVersions: CivitaiVersionResponse[]
  [key: string]: unknown
}

interface CivitaiVersionResponse {
  id: number
  modelId?: number
  name: string
  createdAt?: string
  updatedAt?: string
  baseModel?: string
  description?: string | null
  files?: CivitaiFileResponse[]
  images?: Array<{
    url?: string
    type?: string
    [key: string]: unknown
  }>
  model?: {
    name?: string
    type?: string
  }
  stats?: {
    downloadCount?: number
    [key: string]: unknown
  }
  [key: string]: unknown
}

interface CivitaiFileResponse {
  id: number
  name: string
  sizeKB?: number
  primary?: boolean
  type?: string
  downloadUrl?: string
  metadata?: {
    format?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

function compactUndefined<T extends Record<string, unknown>> (value: T): T {
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) {
      delete value[key]
    }
  }
  return value
}

async function fetchJson<T> (url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
      'user-agent': 'modomo-info/1.0',
    },
  })
  if (!response.ok) {
    throw new Error('请求失败 ' + response.status + ' ' + response.statusText + ': ' + url)
  }
  return (await response.json()) as T
}

export async function getModelInfo (source: string): Promise<ModelInfoResult> {
  const trimmed = source.trim()
  if (!trimmed) {
    throw new Error('模型地址不能为空')
  }
  if (isCivitaiSource(trimmed)) {
    return getCivitaiModelInfo(trimmed)
  }
  return getHuggingFaceModelInfo(trimmed)
}

function isCivitaiSource (source: string): boolean {
  return source.includes('civitai.com')
}

function parseHuggingFaceRef (source: string): HuggingFaceRef {
  if (!source.includes('://')) {
    const [repoPart, revisionPart] = source.split('@', 2)
    const segments = repoPart.split('/').filter(Boolean)
    if (segments.length < 2) {
      throw new Error('无法识别 Hugging Face 模型地址: ' + source)
    }
    return {
      repo: segments[0] + '/' + segments[1],
      revision: revisionPart || 'main',
    }
  }

  const url = new URL(source)
  if (url.hostname !== 'huggingface.co' && !url.hostname.endsWith('.huggingface.co')) {
    throw new Error('无法识别模型地址: ' + source)
  }

  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2) {
    throw new Error('无法识别 Hugging Face 模型地址: ' + source)
  }

  const repo = segments[0] + '/' + segments[1]
  let revision = 'main'
  let pathFilter: string | undefined
  const markerIndex = segments.findIndex((segment) => segment === 'tree' || segment === 'blob' || segment === 'resolve')
  if (markerIndex >= 0) {
    revision = segments[markerIndex + 1] || revision
    const rest = segments.slice(markerIndex + 2)
    if (rest.length > 0) {
      pathFilter = rest.join('/')
    }
  }

  return { repo, revision, pathFilter }
}

async function getHuggingFaceModelInfo (source: string): Promise<ModelInfoResult> {
  const ref = parseHuggingFaceRef(source)
  const encodedRepo = ref.repo.split('/').map(encodeURIComponent).join('/')
  const metadata = await fetchJson<HuggingFaceApiModel>(
    'https://huggingface.co/api/models/' + encodedRepo + '/revision/' + encodeURIComponent(ref.revision)
  )
  const treeUrl = new URL('https://huggingface.co/api/models/' + encodedRepo + '/tree/' + encodeURIComponent(ref.revision))
  treeUrl.searchParams.set('recursive', '1')
  treeUrl.searchParams.set('expand', 'true')

  const tree = await fetchJson<HuggingFaceTreeFile[]>(treeUrl.toString())
  const files = tree
    .filter((file) => file.type === 'file')
    .filter((file) => !ref.pathFilter || file.path === ref.pathFilter || file.path.startsWith(ref.pathFilter + '/'))
    .map((file) => {
      const sizeBytes = file.lfs?.size ?? file.size
      return compactUndefined({
        id: file.path,
        path: file.path,
        name: file.path.split('/').pop() || file.path,
        sizeBytes,
        downloadUrl: 'https://huggingface.co/' + ref.repo + '/resolve/' + ref.revision + '/' + file.path,
      }) as unknown as ModelInfoFile
    })

  const totalBytes = sumKnownBytes(files)
  const modelId = metadata.modelId || metadata.id || ref.repo
  return compactUndefined({
    hub: 'hf',
    source,
    id: modelId,
    name: modelId,
    url: 'https://huggingface.co/' + ref.repo,
    tags: metadata.tags,
    downloads: metadata.downloads,
    likes: metadata.likes,
    updatedAt: metadata.lastModified,
    totalBytes,
    versions: [compactUndefined({
      id: ref.revision,
      name: ref.revision,
      modelType: ModelType.CheckPoint,
      hash: metadata.sha,
      totalBytes,
      files,
    }) as unknown as ModelInfoVersion],
  }) as unknown as ModelInfoResult
}

function parseCivitaiSource (source: string): { modelId?: string; versionId?: string } {
  const url = new URL(source)
  const segments = url.pathname.split('/').filter(Boolean)
  const modelsIndex = segments.indexOf('models')
  if (modelsIndex >= 0 && segments[modelsIndex + 1] && segments[modelsIndex - 1] !== 'download') {
    const modelId = segments[modelsIndex + 1].match(/^\d+/)?.[0]
    const versionId = url.searchParams.get('modelVersionId') ?? undefined
    return { modelId, versionId }
  }

  const downloadIndex = segments.findIndex((segment, index) => segment === 'models' && segments[index - 1] === 'download')
  if (downloadIndex >= 0 && segments[downloadIndex + 1]) {
    return { versionId: segments[downloadIndex + 1] }
  }

  const versionIndex = segments.indexOf('model-versions')
  if (versionIndex >= 0 && segments[versionIndex + 1]) {
    return { versionId: segments[versionIndex + 1] }
  }

  throw new Error('无法识别 Civitai 模型地址: ' + source)
}

async function getCivitaiModelInfo (source: string): Promise<ModelInfoResult> {
  const ref = parseCivitaiSource(source)
  if (ref.versionId && !ref.modelId) {
    const version = await fetchJson<CivitaiVersionResponse>('https://civitai.com/api/v1/model-versions/' + encodeURIComponent(ref.versionId))
    const versionInfo = parseCivitaiVersion(version)
    return compactUndefined({
      hub: 'civitai',
      source,
      id: version.modelId?.toString() ?? ref.versionId,
      name: version.model?.name ?? version.name,
      url: version.modelId ? 'https://civitai.com/models/' + version.modelId : source,
      description: version.description,
      downloads: version.stats?.downloadCount,
      totalBytes: versionInfo.totalBytes,
      versions: [versionInfo],
    }) as unknown as ModelInfoResult
  }

  if (!ref.modelId) {
    throw new Error('无法识别 Civitai 模型地址: ' + source)
  }

  const model = await fetchJson<CivitaiModelResponse>('https://civitai.com/api/v1/models/' + encodeURIComponent(ref.modelId))
  const selectedVersions = ref.versionId
    ? model.modelVersions.filter((version) => version.id.toString() === ref.versionId)
    : model.modelVersions
  const versions = selectedVersions.map(parseCivitaiVersion)
  const totalBytes = sumVersionBytes(versions)
  return compactUndefined({
    hub: 'civitai',
    source,
    id: model.id.toString(),
    name: model.name,
    url: 'https://civitai.com/models/' + model.id,
    description: model.description,
    tags: model.tags,
    downloads: model.stats?.downloadCount,
    likes: model.stats?.favoriteCount ?? model.stats?.thumbsUpCount,
    totalBytes,
    versions,
  }) as unknown as ModelInfoResult
}

function parseCivitaiVersion (version: CivitaiVersionResponse): ModelInfoVersion {
  const files = (version.files ?? []).map((file) => {
    const sizeBytes = file.sizeKB === undefined ? undefined : Math.round(file.sizeKB * 1024)
    return compactUndefined({
      id: file.id.toString(),
      path: file.name,
      name: file.name,
      sizeBytes,
      downloadUrl: file.downloadUrl,
      primary: file.primary,
      type: file.type,
      format: file.metadata?.format,
    }) as unknown as ModelInfoFile
  })
  return compactUndefined({
    id: version.id.toString(),
    name: version.name,
    modelType: parseCivitaiModelType(version.model?.type),
    imageUrl: version.images?.find((image) => image.type === 'image' && image.url)?.url ??
      version.images?.find((image) => image.url)?.url,
    files,
    totalBytes: sumKnownBytes(files),
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    baseModel: version.baseModel,
  }) as unknown as ModelInfoVersion
}

function parseCivitaiModelType (type?: string): ModelType | undefined {
  switch (type?.toLowerCase()) {
    case 'checkpoint': return ModelType.CheckPoint
    case 'lora': return ModelType.Lora
    case 'controlnet': return ModelType.ControlNet
    case 'textualinversion': return ModelType.Embedding
    default: return undefined
  }
}

function sumKnownBytes (files: ModelInfoFile[]): number | undefined {
  let total = 0
  let hasKnownSize = false
  for (const file of files) {
    if (typeof file.sizeBytes === 'number') {
      total += file.sizeBytes
      hasKnownSize = true
    }
  }
  return hasKnownSize ? total : undefined
}

function sumVersionBytes (versions: ModelInfoVersion[]): number | undefined {
  let total = 0
  let hasKnownSize = false
  for (const version of versions) {
    if (typeof version.totalBytes === 'number') {
      total += version.totalBytes
      hasKnownSize = true
    }
  }
  return hasKnownSize ? total : undefined
}
