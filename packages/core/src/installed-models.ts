import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export const MODEL_FILE_MANIFEST_SUFFIX = '.modomo-manifest.json'

export function isModelFileManifestPath (filePath: string): boolean {
  return filePath.endsWith(MODEL_FILE_MANIFEST_SUFFIX)
}

export type InstalledModelHub = 'huggingface' | 'civitai'

export interface InstalledModel {
  hub: InstalledModelHub
  modelId: string
  versionId: string
  path: string
  fileCount: number
  sizeBytes: number
  updatedAt?: string
}

export interface InstalledModelFilter {
  hub?: InstalledModelHub | 'hf'
  query?: string
  version?: string
}

export interface InstalledModelRef {
  hub: InstalledModelHub
  modelId: string
  versionId: string
}

export interface InstalledModelFile {
  path: string
  name: string
  sizeBytes: number
  updatedAt?: string
}

export interface InstalledModelDetail extends InstalledModel {
  files: InstalledModelFile[]
}

interface FileStats {
  fileCount: number
  sizeBytes: number
  updatedAtMs?: number
}

async function pathExists (target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

async function readDirNames (dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

async function collectFileStats (dir: string): Promise<FileStats> {
  let fileCount = 0
  let sizeBytes = 0
  let updatedAtMs: number | undefined

  async function walk (current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath)
        continue
      }
      if (!entry.isFile()) {
        continue
      }
      if (isModelFileManifestPath(entry.name)) {
        continue
      }
      const stat = await fs.stat(fullPath)
      fileCount += 1
      sizeBytes += stat.size
      updatedAtMs = Math.max(updatedAtMs ?? 0, stat.mtimeMs)
    }
  }

  await walk(dir)
  return { fileCount, sizeBytes, updatedAtMs }
}

function normalizeHub (hub: InstalledModelFilter['hub']): InstalledModelHub | undefined {
  if (hub === 'hf') {
    return 'huggingface'
  }
  return hub
}

function matchesFilter (model: InstalledModel, filter: InstalledModelFilter): boolean {
  const hub = normalizeHub(filter.hub)
  if (hub && model.hub !== hub) {
    return false
  }

  const version = filter.version?.trim().toLowerCase()
  if (version && !model.versionId.toLowerCase().includes(version)) {
    return false
  }

  const query = filter.query?.trim().toLowerCase()
  if (query) {
    const haystack = [
      model.hub,
      model.modelId,
      model.versionId,
      model.path,
    ].join('\n').toLowerCase()
    if (!haystack.includes(query)) {
      return false
    }
  }

  return true
}

async function listHuggingFaceModels (storageRoot: string): Promise<InstalledModel[]> {
  const hubRoot = path.join(storageRoot, 'huggingface')
  if (!await pathExists(hubRoot)) {
    return []
  }

  const models: InstalledModel[] = []
  for (const namespace of await readDirNames(hubRoot)) {
    const namespaceRoot = path.join(hubRoot, namespace)
    for (const repo of await readDirNames(namespaceRoot)) {
      const modelRoot = path.join(namespaceRoot, repo)
      for (const versionId of await readDirNames(modelRoot)) {
        const versionRoot = path.join(modelRoot, versionId)
        const stats = await collectFileStats(versionRoot)
        if (stats.fileCount > 0) {
          models.push({
            hub: 'huggingface',
            modelId: `${namespace}/${repo}`,
            versionId,
            path: versionRoot,
            fileCount: stats.fileCount,
            sizeBytes: stats.sizeBytes,
            updatedAt: stats.updatedAtMs === undefined ? undefined : new Date(stats.updatedAtMs).toISOString(),
          })
        }
      }
    }
  }
  return models
}

async function listCivitaiModels (storageRoot: string): Promise<InstalledModel[]> {
  const hubRoot = path.join(storageRoot, 'civitai')
  if (!await pathExists(hubRoot)) {
    return []
  }

  const models: InstalledModel[] = []
  for (const modelId of await readDirNames(hubRoot)) {
    const modelRoot = path.join(hubRoot, modelId)
    for (const versionId of await readDirNames(modelRoot)) {
      const versionRoot = path.join(modelRoot, versionId)
      const stats = await collectFileStats(versionRoot)
      if (stats.fileCount > 0) {
        models.push({
          hub: 'civitai',
          modelId,
          versionId,
          path: versionRoot,
          fileCount: stats.fileCount,
          sizeBytes: stats.sizeBytes,
          updatedAt: stats.updatedAtMs === undefined ? undefined : new Date(stats.updatedAtMs).toISOString(),
        })
      }
    }
  }
  return models
}

export async function listInstalledModels (
  storageRoot: string,
  filter: InstalledModelFilter = {}
): Promise<InstalledModel[]> {
  const root = path.resolve(storageRoot)
  const hub = normalizeHub(filter.hub)
  const groups = hub === 'huggingface'
    ? [listHuggingFaceModels(root)]
    : hub === 'civitai'
      ? [listCivitaiModels(root)]
      : [listHuggingFaceModels(root), listCivitaiModels(root)]

  const models = (await Promise.all(groups))
    .flat()
    .filter((model) => matchesFilter(model, filter))

  return models.sort((a, b) => {
    const hubCompare = a.hub.localeCompare(b.hub)
    if (hubCompare !== 0) return hubCompare
    const modelCompare = a.modelId.localeCompare(b.modelId)
    if (modelCompare !== 0) return modelCompare
    return a.versionId.localeCompare(b.versionId)
  })
}

function isSafePathSegment (segment: string): boolean {
  return segment.length > 0 &&
    segment !== '.' &&
    segment !== '..' &&
    !segment.includes('/') &&
    !segment.includes('\\') &&
    !segment.includes('\0')
}

function assertWithinStorageRoot (storageRoot: string, target: string): void {
  const root = path.resolve(storageRoot)
  const resolved = path.resolve(target)
  const relative = path.relative(root, resolved)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('installed_model_path_outside_storage')
  }
}

export function resolveInstalledModelPath (
  storageRoot: string,
  ref: InstalledModelRef
): string {
  if (!isSafePathSegment(ref.versionId)) {
    throw new Error('installed_model_invalid_version')
  }

  const root = path.resolve(storageRoot)
  if (ref.hub === 'huggingface') {
    const parts = ref.modelId.split('/').filter(Boolean)
    if (parts.length !== 2 || !parts.every(isSafePathSegment)) {
      throw new Error('installed_model_invalid_model_id')
    }
    return path.join(root, 'huggingface', parts[0]!, parts[1]!, ref.versionId)
  }

  if (ref.hub === 'civitai') {
    if (!isSafePathSegment(ref.modelId)) {
      throw new Error('installed_model_invalid_model_id')
    }
    return path.join(root, 'civitai', ref.modelId, ref.versionId)
  }

  throw new Error('installed_model_invalid_hub')
}

export async function deleteInstalledModel (
  storageRoot: string,
  ref: InstalledModelRef
): Promise<InstalledModel> {
  const models = await listInstalledModels(storageRoot)
  const match = models.find((model) =>
    model.hub === ref.hub &&
    model.modelId === ref.modelId &&
    model.versionId === ref.versionId
  )
  if (!match) {
    throw new Error('installed_model_not_found')
  }

  const expectedPath = resolveInstalledModelPath(storageRoot, ref)
  assertWithinStorageRoot(storageRoot, expectedPath)
  if (path.resolve(match.path) !== path.resolve(expectedPath)) {
    throw new Error('installed_model_path_mismatch')
  }

  async function removePayloadFiles (directory: string, isVersionRoot = false): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await removePayloadFiles(fullPath)
      } else if (entry.isFile() && !isModelFileManifestPath(entry.name)) {
        await fs.rm(fullPath, { force: true })
      }
    }
    if (!isVersionRoot) {
      const remaining = await fs.readdir(directory)
      if (remaining.length === 0) await fs.rmdir(directory)
    }
  }

  await removePayloadFiles(match.path, true)
  return match
}

async function listFilesInVersionRoot (versionRoot: string): Promise<InstalledModelFile[]> {
  const files: InstalledModelFile[] = []

  async function walk (current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath)
        continue
      }
      if (!entry.isFile()) {
        continue
      }
      if (isModelFileManifestPath(entry.name)) {
        continue
      }
      const stat = await fs.stat(fullPath)
      const relativePath = path.relative(versionRoot, fullPath).split(path.sep).join('/')
      files.push({
        path: relativePath,
        name: entry.name,
        sizeBytes: stat.size,
        updatedAt: new Date(stat.mtimeMs).toISOString(),
      })
    }
  }

  await walk(versionRoot)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export async function getInstalledModelDetail (
  storageRoot: string,
  ref: InstalledModelRef
): Promise<InstalledModelDetail> {
  const models = await listInstalledModels(storageRoot)
  const match = models.find((model) =>
    model.hub === ref.hub &&
    model.modelId === ref.modelId &&
    model.versionId === ref.versionId
  )
  if (!match) {
    throw new Error('installed_model_not_found')
  }

  const expectedPath = resolveInstalledModelPath(storageRoot, ref)
  assertWithinStorageRoot(storageRoot, expectedPath)
  if (path.resolve(match.path) !== path.resolve(expectedPath)) {
    throw new Error('installed_model_path_mismatch')
  }

  const files = await listFilesInVersionRoot(match.path)
  return { ...match, files }
}
