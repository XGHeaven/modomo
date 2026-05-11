import { getModelInfo } from '@modomo/core'
import { normalizeDownloadSource } from './download.js'
import { t } from './i18n.js'

export interface LinkCommandOptions {
  modelType?: string
}

export function normalizeLinkSource (source: string, target?: string): string {
  return normalizeDownloadSource(source, target)
}

export async function runLinkCommand (
  platform: string,
  source: string,
  options: LinkCommandOptions = {}
): Promise<void> {
  const info = await getModelInfo(source)
  console.log(t('linkResolvedSource', {
    platform,
    hub: info.hub,
    name: info.name,
    modelType: options.modelType ?? 'auto',
  }))
  console.log(t('linkNotImplemented', { action: 'create' }))
}
