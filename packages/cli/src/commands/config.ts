import * as fs from 'node:fs'
import {
  getUserConfigFilePath,
  resolveUserConfigSync,
  type ModomoUserConfig,
} from '@modomo/core'
import { t } from './i18n.js'

type ConfigSummaryOptions = {
  defaultStorageRoot: string
  configPath?: string
}

function redactProxy (proxy?: string): string | undefined {
  if (!proxy) return undefined
  try {
    const url = new URL(proxy)
    if (url.username) url.username = '***'
    if (url.password) url.password = '***'
    return url.toString()
  } catch {
    return t('redacted')
  }
}

function redactConfig (config: ModomoUserConfig): ModomoUserConfig {
  const aria2 = config.download?.aria2
  return {
    ...config,
    download: config.download
      ? {
          ...config.download,
          proxy: redactProxy(config.download.proxy),
          aria2: aria2
            ? {
                ...aria2,
                ...(aria2.secret ? { secret: t('redacted') } : {}),
              }
            : undefined,
        }
      : undefined,
  }
}

function pushKV (lines: string[], label: string, value: string | number | undefined): void {
  lines.push(`${label.padEnd(18)} ${value ?? '-'}`)
}

export function formatConfigHuman (config: ModomoUserConfig, options: ConfigSummaryOptions): string {
  const filePath = getUserConfigFilePath(options.configPath)
  const exists = fs.existsSync(filePath)
  const lines: string[] = []
  lines.push(t('configTitle'))
  lines.push('')
  pushKV(lines, t('configFile'), filePath)
  pushKV(lines, t('fileExists'), exists ? t('yes') : t('no'))
  lines.push(t('storageSection'))
  pushKV(lines, t('storageRoot'), config.storage?.root ?? options.defaultStorageRoot)
  lines.push('')
  lines.push(t('downloadSection'))
  pushKV(lines, t('downloadEngine'), config.download?.engine)
  pushKV(lines, t('downloadProxy'), redactProxy(config.download?.proxy))
  pushKV(lines, t('aria2Host'), config.download?.aria2?.host)
  pushKV(lines, t('aria2Port'), config.download?.aria2?.port)
  pushKV(lines, t('aria2Path'), config.download?.aria2?.path)
  pushKV(lines, t('aria2Prefix'), config.download?.aria2?.pathPrefix)
  pushKV(lines, t('aria2Secret'), config.download?.aria2?.secret ? t('redacted') : undefined)
  lines.push('')
  lines.push(t('webSection'))
  pushKV(lines, t('webHost'), config.web?.host)
  pushKV(lines, t('webPort'), config.web?.port)
  lines.push('')
  lines.push(t('configJsonHint'))
  return lines.join('\n')
}

export function getConfigJson (options: ConfigSummaryOptions) {
  const filePath = getUserConfigFilePath(options.configPath)
  const config = resolveUserConfigSync(options.configPath)
  return {
    configFile: filePath,
    configFileExists: fs.existsSync(filePath),
    defaultStorageRoot: options.defaultStorageRoot,
    effectiveStorageRoot: config.storage?.root ?? options.defaultStorageRoot,
    config: redactConfig(config),
  }
}
