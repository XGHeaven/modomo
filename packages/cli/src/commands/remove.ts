import * as path from 'node:path'
import { confirm } from '@inquirer/prompts'
import {
  deleteInstalledModel,
  getModomoEnvPaths,
  resolveUserConfigSync,
  type InstalledModelHub,
  type InstalledModelRef,
} from '@modomo/core'
import { t } from './i18n.js'
import { ensureInstalledModelManifests, markManagedVersionNotDownloaded } from './web-manifest.js'

export interface RemoveCommandOptions {
  configPath?: string
  hub: string
  modelId: string
  versionId: string
  yes?: boolean
  json?: boolean
}

function normalizeHub (hub: string): InstalledModelHub {
  const value = hub.toLowerCase()
  if (value === 'hf' || value === 'huggingface') {
    return 'huggingface'
  }
  if (value === 'civitai') {
    return 'civitai'
  }
  throw new Error(t('removeInvalidHub', { hub }))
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

function mapDeleteError (error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error)
  }
  switch (error.message) {
    case 'installed_model_not_found':
      return t('removeNotFound')
    case 'installed_model_invalid_hub':
    case 'installed_model_invalid_model_id':
    case 'installed_model_invalid_version':
      return t('removeInvalidRef')
    case 'installed_model_path_outside_storage':
    case 'installed_model_path_mismatch':
      return t('removeUnsafePath')
    default:
      return error.message
  }
}

export async function runRemoveCommand (options: RemoveCommandOptions): Promise<void> {
  const config = resolveUserConfigSync(options.configPath)
  const storageRoot = path.resolve(config.storage?.root ?? getModomoEnvPaths().data)
  const ref: InstalledModelRef = {
    hub: normalizeHub(options.hub),
    modelId: options.modelId.trim(),
    versionId: options.versionId.trim(),
  }

  if (!ref.modelId || !ref.versionId) {
    throw new Error(t('removeMissingRef'))
  }

  if (!options.yes) {
    const accepted = await confirm({
      message: t('removeConfirm', {
        hub: ref.hub,
        modelId: ref.modelId,
        versionId: ref.versionId,
      }),
      default: false,
    })
    if (!accepted) {
      console.log(t('removeCancelled'))
      return
    }
  }

  try {
    await ensureInstalledModelManifests(storageRoot, ref)
    const removed = await deleteInstalledModel(storageRoot, ref)
    await markManagedVersionNotDownloaded(storageRoot, ref)
    if (options.json) {
      console.log(JSON.stringify({ ok: true, storageRoot, removed }, null, 2))
      return
    }
    console.log(t('removeDone', {
      hub: removed.hub,
      modelId: removed.modelId,
      versionId: removed.versionId,
      files: String(removed.fileCount),
      size: formatBytes(removed.sizeBytes),
    }))
  } catch (error) {
    throw new Error(mapDeleteError(error))
  }
}
