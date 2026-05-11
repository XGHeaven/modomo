import * as path from 'node:path'
import {
  getModomoEnvPaths,
  listInstalledModels,
  resolveUserConfigSync,
  type InstalledModel,
  type InstalledModelFilter,
} from '@modomo/core'
import { t } from './i18n.js'

export interface ListCommandOptions {
  configPath?: string
  hub?: string
  query?: string
  versionId?: string
  json?: boolean
}

function normalizeHub (hub?: string): InstalledModelFilter['hub'] {
  const value = hub?.toLowerCase()
  if (!value) return undefined
  if (value === 'hf') return 'hf'
  if (value === 'huggingface') return 'huggingface'
  if (value === 'civitai') return 'civitai'
  throw new Error(t('listInvalidHub', { hub: hub ?? '' }))
}

function formatBytes (bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function pad (value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length)
}

function formatUpdatedAt (value?: string): string {
  return value ? value.slice(0, 19).replace('T', ' ') : '-'
}

function formatModelsHuman (models: InstalledModel[], storageRoot: string): string {
  if (models.length === 0) {
    return `${t('listEmpty')}\n${t('listStorageRoot', { path: storageRoot })}`
  }

  const rows = models.map((model) => ({
    hub: model.hub,
    model: model.modelId,
    version: model.versionId,
    files: String(model.fileCount),
    size: formatBytes(model.sizeBytes),
    updated: formatUpdatedAt(model.updatedAt),
  }))

  const widths = {
    hub: Math.max(t('listHeaderHub').length, ...rows.map((row) => row.hub.length)),
    model: Math.max(t('listHeaderModel').length, ...rows.map((row) => row.model.length)),
    version: Math.max(t('listHeaderVersion').length, ...rows.map((row) => row.version.length)),
    files: Math.max(t('listHeaderFiles').length, ...rows.map((row) => row.files.length)),
    size: Math.max(t('listHeaderSize').length, ...rows.map((row) => row.size.length)),
    updated: Math.max(t('listHeaderUpdated').length, ...rows.map((row) => row.updated.length)),
  }

  const lines = [
    t('listStorageRoot', { path: storageRoot }),
    '',
    [
      pad(t('listHeaderHub'), widths.hub),
      pad(t('listHeaderModel'), widths.model),
      pad(t('listHeaderVersion'), widths.version),
      pad(t('listHeaderFiles'), widths.files),
      pad(t('listHeaderSize'), widths.size),
      pad(t('listHeaderUpdated'), widths.updated),
    ].join('  '),
    [
      '-'.repeat(widths.hub),
      '-'.repeat(widths.model),
      '-'.repeat(widths.version),
      '-'.repeat(widths.files),
      '-'.repeat(widths.size),
      '-'.repeat(widths.updated),
    ].join('  '),
  ]

  for (const row of rows) {
    lines.push([
      pad(row.hub, widths.hub),
      pad(row.model, widths.model),
      pad(row.version, widths.version),
      pad(row.files, widths.files),
      pad(row.size, widths.size),
      pad(row.updated, widths.updated),
    ].join('  '))
  }

  return lines.join('\n')
}

export async function runListCommand (options: ListCommandOptions = {}): Promise<void> {
  const config = resolveUserConfigSync(options.configPath)
  const storageRoot = path.resolve(config.storage?.root ?? getModomoEnvPaths().data)
  const filter: InstalledModelFilter = {
    hub: normalizeHub(options.hub),
    query: options.query,
    version: options.versionId,
  }
  const models = await listInstalledModels(storageRoot, filter)

  if (options.json) {
    console.log(JSON.stringify({ storageRoot, models }, null, 2))
    return
  }

  console.log(formatModelsHuman(models, storageRoot))
}
