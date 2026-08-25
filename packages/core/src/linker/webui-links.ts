import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { resolveInstalledModelPath, type InstalledModelHub } from '../installed-models'
import { ModelType } from '../type'

export const WEBUI_MODEL_DIRECTORIES: Record<ModelType, string> = {
  [ModelType.CheckPoint]: 'Stable-diffusion',
  [ModelType.ControlNet]: 'ControlNet',
  [ModelType.Embedding]: 'embeddings',
  [ModelType.Lora]: 'Lora',
}

export type WebuiLinkKind = 'relative-symlink' | 'hardlink'
export type WebuiLinkStatus = 'active' | 'broken' | 'missing' | 'source-missing' | 'conflict'

export interface CreateWebuiLinkInput {
  hub: InstalledModelHub
  modelId: string
  versionId: string
  filePath: string
  modelType: ModelType
  kind?: WebuiLinkKind
}

export interface WebuiLinkRecord extends Required<CreateWebuiLinkInput> {
  id: string
  sourceRelativePath: string
  targetRelativePath: string
  createdAt: string
}

export interface WebuiLink extends WebuiLinkRecord {
  sourcePath: string
  targetPath: string
  status: WebuiLinkStatus
}

interface WebuiLinkManifest {
  schemaVersion: 1
  links: WebuiLinkRecord[]
}

const emptyManifest = (): WebuiLinkManifest => ({ schemaVersion: 1, links: [] })

function isModelType (value: string): value is ModelType {
  return Object.values(ModelType).includes(value as ModelType)
}

function isSafeRelativePath (value: string): boolean {
  return value.length > 0 &&
    !path.isAbsolute(value) &&
    !value.includes('\0') &&
    !value.split(/[\\/]/).some((part) => part === '' || part === '.' || part === '..')
}

function isWebuiModelFile (filePath: string): boolean {
  return /\.(safetensors|ckpt|pt|pth|bin)$/i.test(filePath)
}

function assertWithin (root: string, target: string, error: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target))
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(error)
}

async function lstat (target: string) {
  try {
    return await fs.lstat(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export class WebuiLinkManager {
  readonly storageRoot: string
  readonly platformRoot: string
  readonly manifestPath: string

  constructor (storageRoot: string) {
    this.storageRoot = path.resolve(storageRoot)
    this.platformRoot = path.join(this.storageRoot, 'prelude', 'webui')
    this.manifestPath = path.join(this.platformRoot, '.modomo', 'manifest.json')
  }

  async list (): Promise<WebuiLink[]> {
    const manifest = await this.readManifest()
    return Promise.all(manifest.links.map(async (record) => ({
      ...record,
      sourcePath: path.join(this.storageRoot, record.sourceRelativePath),
      targetPath: path.join(this.platformRoot, record.targetRelativePath),
      status: await this.inspect(record),
    })))
  }

  async create (input: CreateWebuiLinkInput): Promise<WebuiLink> {
    const kind = input.kind ?? 'relative-symlink'
    if (!isModelType(input.modelType)) throw new Error('webui_link_invalid_model_type')
    if (kind !== 'relative-symlink' && kind !== 'hardlink') throw new Error('webui_link_invalid_kind')
    if (!isSafeRelativePath(input.filePath)) throw new Error('webui_link_invalid_file_path')
    if (!isWebuiModelFile(input.filePath)) throw new Error('webui_link_unsupported_file')

    const versionRoot = resolveInstalledModelPath(this.storageRoot, input)
    const sourcePath = path.resolve(versionRoot, input.filePath)
    assertWithin(versionRoot, sourcePath, 'webui_link_source_outside_model')
    const sourceStat = await fs.stat(sourcePath).catch(() => undefined)
    if (!sourceStat?.isFile()) throw new Error('webui_link_source_not_found')

    const targetRelativePath = path.join(WEBUI_MODEL_DIRECTORIES[input.modelType], path.basename(input.filePath))
    const targetPath = path.join(this.platformRoot, targetRelativePath)
    assertWithin(this.platformRoot, targetPath, 'webui_link_target_outside_platform')

    const manifest = await this.readManifest()
    const existing = manifest.links.find((record) => record.targetRelativePath === targetRelativePath)
    if (existing) {
      const sameSource = path.join(this.storageRoot, existing.sourceRelativePath) === sourcePath
      if (sameSource && existing.kind === kind && await this.inspect(existing) === 'active') {
        return { ...existing, sourcePath, targetPath, status: 'active' }
      }
      throw new Error('webui_link_target_conflict')
    }
    if (await lstat(targetPath)) throw new Error('webui_link_target_conflict')

    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    if (kind === 'relative-symlink') {
      const relativeSource = path.relative(path.dirname(targetPath), sourcePath)
      await fs.symlink(relativeSource, targetPath, 'file')
    } else {
      const targetParentStat = await fs.stat(path.dirname(targetPath))
      if (targetParentStat.dev !== sourceStat.dev) throw new Error('webui_link_hardlink_cross_device')
      await fs.link(sourcePath, targetPath)
    }

    const record: WebuiLinkRecord = {
      ...input,
      kind,
      id: randomUUID(),
      sourceRelativePath: path.relative(this.storageRoot, sourcePath),
      targetRelativePath,
      createdAt: new Date().toISOString(),
    }
    try {
      await this.writeManifest({ ...manifest, links: [...manifest.links, record] })
    } catch (error) {
      await fs.unlink(targetPath).catch(() => undefined)
      throw error
    }
    return { ...record, sourcePath, targetPath, status: 'active' }
  }

  async remove (id: string): Promise<WebuiLinkRecord> {
    const manifest = await this.readManifest()
    const record = manifest.links.find((link) => link.id === id)
    if (!record) throw new Error('webui_link_not_found')
    const status = await this.inspect(record)
    if (status === 'conflict') throw new Error('webui_link_target_changed')
    const targetPath = path.join(this.platformRoot, record.targetRelativePath)
    if (await lstat(targetPath)) await fs.unlink(targetPath)
    await this.writeManifest({ ...manifest, links: manifest.links.filter((link) => link.id !== id) })
    return record
  }

  private async inspect (record: WebuiLinkRecord): Promise<WebuiLinkStatus> {
    const sourcePath = path.join(this.storageRoot, record.sourceRelativePath)
    const targetPath = path.join(this.platformRoot, record.targetRelativePath)
    const targetStat = await lstat(targetPath)
    if (!targetStat) return 'missing'
    const sourceStat = await fs.stat(sourcePath).catch(() => undefined)
    if (record.kind === 'relative-symlink') {
      if (!targetStat.isSymbolicLink()) return 'conflict'
      const linkTarget = await fs.readlink(targetPath)
      if (path.resolve(path.dirname(targetPath), linkTarget) !== sourcePath) return 'conflict'
      return sourceStat?.isFile() ? 'active' : 'broken'
    }
    if (!targetStat.isFile()) return 'conflict'
    if (!sourceStat?.isFile()) return 'source-missing'
    return targetStat.dev === sourceStat.dev && targetStat.ino === sourceStat.ino ? 'active' : 'conflict'
  }

  private async readManifest (): Promise<WebuiLinkManifest> {
    try {
      const value = JSON.parse(await fs.readFile(this.manifestPath, 'utf8')) as Partial<WebuiLinkManifest>
      if (value.schemaVersion !== 1 || !Array.isArray(value.links)) return emptyManifest()
      return {
        schemaVersion: 1,
        links: value.links.filter((record): record is WebuiLinkRecord => Boolean(
          record && typeof record.id === 'string' && typeof record.sourceRelativePath === 'string' &&
          typeof record.targetRelativePath === 'string' && typeof record.kind === 'string'
        )),
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyManifest()
      throw error
    }
  }

  private async writeManifest (manifest: WebuiLinkManifest): Promise<void> {
    await fs.mkdir(path.dirname(this.manifestPath), { recursive: true })
    const temporary = `${this.manifestPath}.tmp-${process.pid}-${randomUUID()}`
    await fs.writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await fs.rename(temporary, this.manifestPath)
  }
}
