import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  getInstalledModelDetail,
  MODEL_FILE_MANIFEST_SUFFIX,
  type InstalledModelHub,
  type ModelInfoFile,
  type ModelInfoResult,
  type ModelInfoVersion,
  type ModelType,
} from '@modomo/core'

export type ModelFileManifestState =
  | 'not_downloaded'
  | 'queued'
  | 'downloading'
  | 'completed'
  | 'failed'

export interface ModelFileManifest {
  schemaVersion: 1
  hub: 'huggingface' | 'civitai'
  modelId: string
  modelName: string
  source: string
  url: string
  versionId: string
  versionName: string
  versionHash?: string
  versionImageUrl?: string
  versionBaseModel?: string
  modelType?: ModelType
  file: {
    id: string
    path: string
    name: string
    sizeBytes?: number
    primary?: boolean
    type?: string
    format?: string
  }
  state: ModelFileManifestState
  createdAt: string
  updatedAt: string
  error?: string
}

export interface ManagedModelVersion {
  hub: ModelFileManifest['hub']
  modelId: string
  modelName: string
  source: string
  url: string
  versionId: string
  versionName: string
  versionHash?: string
  versionImageUrl?: string
  versionBaseModel?: string
  modelType?: ModelType
  files: ModelFileManifest[]
}

function hubDirectory (info: ModelInfoResult): ModelFileManifest['hub'] {
  return info.hub === 'hf' ? 'huggingface' : 'civitai'
}

function resolveWithinStorage (storageRoot: string, ...segments: string[]): string {
  const root = path.resolve(storageRoot)
  const target = path.resolve(root, ...segments)
  const relative = path.relative(root, target)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('manifest_path_outside_storage')
  }
  return target
}

export function modelFileRelativePath (file: ModelInfoFile): string {
  return file.path || file.name
}

export function modelFileDestination (
  storageRoot: string,
  info: ModelInfoResult,
  versionId: string,
  file: ModelInfoFile
): string {
  return resolveWithinStorage(storageRoot, hubDirectory(info), info.id, versionId, modelFileRelativePath(file))
}

function assertManifestPathAvailable (version: ModelInfoVersion, files: ModelInfoFile[]): void {
  const remotePaths = new Set(version.files.map(modelFileRelativePath))
  for (const remotePath of remotePaths) {
    if (!remotePath.endsWith(MODEL_FILE_MANIFEST_SUFFIX)) continue
    const payloadPath = remotePath.slice(0, -MODEL_FILE_MANIFEST_SUFFIX.length)
    if (remotePaths.has(payloadPath)) {
      throw new Error(`manifest_path_conflict:${remotePath}`)
    }
  }
  for (const file of files) {
    const remotePath = modelFileRelativePath(file)
    if (remotePath.endsWith(MODEL_FILE_MANIFEST_SUFFIX)) {
      throw new Error(`manifest_path_conflict:${remotePath}`)
    }
  }
}

function toManifest (
  info: ModelInfoResult,
  version: ModelInfoVersion,
  file: ModelInfoFile,
  state: ModelFileManifestState,
  previous?: ModelFileManifest,
  error?: string
): ModelFileManifest {
  const now = new Date().toISOString()
  return {
    schemaVersion: 1,
    hub: hubDirectory(info),
    modelId: info.id,
    modelName: info.name,
    source: info.hub === 'hf' ? info.id : info.url,
    url: info.url,
    versionId: version.id,
    versionName: version.name,
    versionHash: version.hash,
    versionImageUrl: version.imageUrl,
    versionBaseModel: version.baseModel,
    modelType: version.modelType,
    file: {
      id: file.id,
      path: modelFileRelativePath(file),
      name: file.name,
      sizeBytes: file.sizeBytes,
      primary: file.primary,
      type: file.type,
      format: file.format,
    },
    state,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    error,
  }
}

function isManifest (value: unknown): value is ModelFileManifest {
  if (!value || typeof value !== 'object') return false
  const manifest = value as Partial<ModelFileManifest>
  return manifest.schemaVersion === 1 &&
    (manifest.hub === 'huggingface' || manifest.hub === 'civitai') &&
    typeof manifest.modelId === 'string' &&
    typeof manifest.versionId === 'string' &&
    typeof manifest.source === 'string' &&
    !!manifest.file &&
    typeof manifest.file.id === 'string' &&
    typeof manifest.file.path === 'string'
}

async function readManifest (manifestPath: string): Promise<ModelFileManifest | undefined> {
  try {
    const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as unknown
    return isManifest(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

async function writeManifest (manifestPath: string, manifest: ModelFileManifest): Promise<void> {
  await fs.mkdir(path.dirname(manifestPath), { recursive: true })
  const tempPath = `${manifestPath}.tmp-${process.pid}-${randomUUID()}`
  await fs.writeFile(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await fs.rename(tempPath, manifestPath)
}

export async function updateModelFileManifest (
  storageRoot: string,
  info: ModelInfoResult,
  versionId: string,
  file: ModelInfoFile,
  state: ModelFileManifestState,
  error?: string
): Promise<ModelFileManifest> {
  const version = info.versions.find((item) => item.id === versionId)
  if (!version) throw new Error('version_not_found')
  assertManifestPathAvailable(version, [file])
  const destination = modelFileDestination(storageRoot, info, versionId, file)
  const manifestPath = `${destination}${MODEL_FILE_MANIFEST_SUFFIX}`
  const previous = await readManifest(manifestPath)
  const manifest = toManifest(info, version, file, state, previous, error)
  await writeManifest(manifestPath, manifest)
  return manifest
}

export async function registerModelInfo (
  storageRoot: string,
  info: ModelInfoResult
): Promise<ModelFileManifest[]> {
  const manifests: ModelFileManifest[] = []
  for (const version of info.versions) {
    const files = version.files
    assertManifestPathAvailable(version, files)
    for (const file of files) {
      const destination = modelFileDestination(storageRoot, info, version.id, file)
      const existing = await readManifest(`${destination}${MODEL_FILE_MANIFEST_SUFFIX}`)
      if (existing) {
        manifests.push(await updateModelFileManifest(
          storageRoot,
          info,
          version.id,
          file,
          existing.state,
          existing.error
        ))
        continue
      }
      manifests.push(await updateModelFileManifest(storageRoot, info, version.id, file, 'not_downloaded'))
    }
  }
  return manifests
}

export async function ensureInstalledModelManifests (
  storageRoot: string,
  ref: { hub: InstalledModelHub; modelId: string; versionId: string }
): Promise<void> {
  const managed = (await listManagedModelVersions(storageRoot)).find((version) =>
    version.hub === ref.hub && version.modelId === ref.modelId && version.versionId === ref.versionId
  )
  const detail = await getInstalledModelDetail(storageRoot, ref)
  const source = managed?.source ?? (ref.hub === 'huggingface'
    ? ref.modelId
    : `https://civitai.com/models/${ref.modelId}`)
  const info: ModelInfoResult = {
    hub: ref.hub === 'huggingface' ? 'hf' : 'civitai',
    source,
    id: ref.modelId,
    name: managed?.modelName ?? ref.modelId,
    url: managed?.url ?? (source.startsWith('http') ? source : `https://huggingface.co/${ref.modelId}`),
    versions: [{
      id: ref.versionId,
      name: managed?.versionName ?? ref.versionId,
      imageUrl: managed?.versionImageUrl,
      baseModel: managed?.versionBaseModel,
      files: detail.files.map((file) => ({
        id: file.path,
        path: file.path,
        name: file.name,
        sizeBytes: file.sizeBytes,
      })),
    }],
  }
  await registerModelInfo(storageRoot, info)
}

export async function modelManifestPayloadExists (
  storageRoot: string,
  manifest: ModelFileManifest
): Promise<boolean> {
  const payloadPath = resolveWithinStorage(
    storageRoot,
    manifest.hub,
    manifest.modelId,
    manifest.versionId,
    manifest.file.path
  )
  try {
    return (await fs.stat(payloadPath)).isFile()
  } catch {
    return false
  }
}

export async function reconcileInterruptedModelDownloads (storageRoot: string): Promise<void> {
  for (const manifest of await listModelFileManifests(storageRoot)) {
    if (manifest.state !== 'queued' && manifest.state !== 'downloading') continue
    const manifestPath = resolveWithinStorage(
      storageRoot,
      manifest.hub,
      manifest.modelId,
      manifest.versionId,
      `${manifest.file.path}${MODEL_FILE_MANIFEST_SUFFIX}`
    )
    const payloadExists = await modelManifestPayloadExists(storageRoot, manifest)
    await writeManifest(manifestPath, {
      ...manifest,
      state: payloadExists ? 'completed' : 'failed',
      updatedAt: new Date().toISOString(),
      error: payloadExists ? undefined : 'download_interrupted',
    })
  }
}

export async function listModelFileManifests (storageRoot: string): Promise<ModelFileManifest[]> {
  const manifests: ModelFileManifest[] = []

  async function walk (directory: string): Promise<void> {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath)
      } else if (entry.isFile() && entry.name.endsWith(MODEL_FILE_MANIFEST_SUFFIX)) {
        const manifest = await readManifest(fullPath)
        if (manifest) manifests.push(manifest)
      }
    }
  }

  await Promise.all([
    walk(path.join(storageRoot, 'huggingface')),
    walk(path.join(storageRoot, 'civitai')),
  ])
  return manifests
}

export async function listManagedModelVersions (storageRoot: string): Promise<ManagedModelVersion[]> {
  const groups = new Map<string, ManagedModelVersion>()
  for (const manifest of await listModelFileManifests(storageRoot)) {
    const key = `${manifest.hub}:${manifest.modelId}:${manifest.versionId}`
    const group = groups.get(key) ?? {
      hub: manifest.hub,
      modelId: manifest.modelId,
      modelName: manifest.modelName,
      source: manifest.source,
      url: manifest.url,
      versionId: manifest.versionId,
      versionName: manifest.versionName,
      versionHash: manifest.versionHash,
      versionImageUrl: manifest.versionImageUrl,
      versionBaseModel: manifest.versionBaseModel,
      modelType: manifest.modelType,
      files: [],
    }
    group.files.push(manifest)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => {
    const model = a.modelId.localeCompare(b.modelId)
    return model !== 0 ? model : a.versionId.localeCompare(b.versionId)
  })
}

export async function markManagedVersionNotDownloaded (
  storageRoot: string,
  ref: { hub: ModelFileManifest['hub']; modelId: string; versionId: string }
): Promise<void> {
  const manifests = (await listModelFileManifests(storageRoot)).filter((manifest) =>
    manifest.hub === ref.hub &&
    manifest.modelId === ref.modelId &&
    manifest.versionId === ref.versionId
  )
  for (const manifest of manifests) {
    const manifestPath = resolveWithinStorage(
      storageRoot,
      manifest.hub,
      manifest.modelId,
      manifest.versionId,
      `${manifest.file.path}${MODEL_FILE_MANIFEST_SUFFIX}`
    )
    await writeManifest(manifestPath, {
      ...manifest,
      state: 'not_downloaded',
      updatedAt: new Date().toISOString(),
      error: undefined,
    })
  }
}
