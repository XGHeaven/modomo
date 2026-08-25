import * as path from 'node:path'
import { checkbox, select } from '@inquirer/prompts'
import * as cliProgress from 'cli-progress'
import {
  Aria2Downloader,
  BuiltinDownloader,
  getModelInfo,
  getModomoEnvPaths,
  getRecommendedModelInfoFiles,
  resolveUserConfigSync,
  type BuiltinDownloadProgress,
  type Downloader,
  type ModelInfoFile,
  type ModelInfoResult,
  type ModelInfoVersion,
} from '@modomo/core'
import { t } from './i18n.js'

export interface DownloadCommandOptions {
  configPath?: string
  listOnly?: boolean
  all?: boolean
  proxy?: string
}

export function normalizeDownloadSource (source: string, target?: string): string {
  const provider = source.toLowerCase()
  if (provider === 'hf' || provider === 'huggingface') {
    if (!target) {
      throw new Error(t('downloadMissingSourceAfterProvider', { provider: source }))
    }
    return target
  }
  if (provider === 'civitai') {
    if (!target) {
      throw new Error(t('downloadMissingSourceAfterProvider', { provider: source }))
    }
    return target
  }
  return source
}

function formatBytes (bytes: number | undefined): string {
  if (bytes === undefined) return '-'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function destRelativePath (info: ModelInfoResult, versionId: string, file: ModelInfoFile): string {
  const hubDir = info.hub === 'civitai' ? 'civitai' : 'huggingface'
  const rel = file.path || file.name
  return path.join(hubDir, info.id, versionId, rel)
}

function createDownloader (
  configPath: string | undefined,
  proxyOverride?: string,
  onProgress?: (progress: BuiltinDownloadProgress) => void
): Downloader<string> {
  const config = resolveUserConfigSync(configPath)
  if (config.download?.engine === 'aria2') {
    return new Aria2Downloader({
      host: config.download.aria2?.host ?? '127.0.0.1',
      port: config.download.aria2?.port ?? 6800,
      path: config.download.aria2?.path,
      pathPrefix: config.download.aria2?.pathPrefix,
    })
  }
  return new BuiltinDownloader({ onProgress, proxy: proxyOverride ?? config.download?.proxy })
}

function printFileList (info: ModelInfoResult): void {
  for (const version of info.versions) {
    console.log(`${version.name} (${version.id})`)
    for (const file of version.files) {
      const size = formatBytes(file.sizeBytes)
      console.log(`  ${file.id}  ${size}`)
    }
  }
}

function recommendedFiles (files: ModelInfoFile[], hub: ModelInfoResult['hub']): Set<string> {
  return new Set(getRecommendedModelInfoFiles(files, hub).map((file) => file.id))
}

async function pickVersion (info: ModelInfoResult, options: DownloadCommandOptions): Promise<ModelInfoVersion> {
  if (options.all || info.versions.length === 1) {
    return info.versions[0]!
  }
  return select<ModelInfoVersion>({
    message: t('downloadChooseVersion'),
    choices: info.versions.map((version) => ({
      name: `${version.name} (${version.id}) - ${formatBytes(version.totalBytes)}`,
      value: version,
    })),
  })
}

function pickAllDownloadableFiles (version: ModelInfoVersion): ModelInfoFile[] {
  return version.files.filter((file) => !!file.downloadUrl)
}

function createProgressBar (fileName: string): cliProgress.SingleBar | undefined {
  if (!process.stderr.isTTY) {
    return undefined
  }
  return new cliProgress.SingleBar({
    format: '{bar} {percentage}% | {valueText}/{totalText} | {filename}',
    barsize: 24,
    clearOnComplete: false,
    hideCursor: true,
    stream: process.stderr,
  }, cliProgress.Presets.shades_classic)
}

function updateProgressBar (
  bar: cliProgress.SingleBar | undefined,
  fileName: string,
  progress: BuiltinDownloadProgress
): void {
  if (!bar) return
  const total = progress.totalBytes ?? Math.max(progress.completedBytes, 1)
  const value = Math.min(progress.completedBytes, total)
  const payload = {
    filename: fileName,
    valueText: formatBytes(progress.completedBytes),
    totalText: progress.totalBytes === undefined ? '?' : formatBytes(progress.totalBytes),
  }
  if (!bar.isActive) {
    bar.start(total, value, payload)
  } else {
    if (bar.getTotal() !== total) {
      bar.setTotal(total)
    }
    bar.update(value, payload)
  }
}

async function pickFiles (
  version: ModelInfoVersion,
  options: DownloadCommandOptions,
  hub: ModelInfoResult['hub']
): Promise<ModelInfoFile[]> {
  if (version.files.length === 0) {
    return []
  }
  if (options.all) {
    return pickAllDownloadableFiles(version)
  }
  const recommended = recommendedFiles(version.files, hub)
  return checkbox<ModelInfoFile>({
    message: t('downloadChooseFiles'),
    required: true,
    choices: version.files.map((file) => ({
      name: `${file.name} - ${formatBytes(file.sizeBytes)}`,
      value: file,
      checked: recommended.has(file.id),
    })),
  })
}

export async function runDownloadCommand (source: string, options: DownloadCommandOptions = {}): Promise<void> {
  const info = await getModelInfo(source)
  if (options.listOnly) {
    printFileList(info)
    return
  }

  const version = await pickVersion(info, options)
  const files = await pickFiles(version, options, info.hub)
  if (files.length === 0) {
    console.log(t('downloadNoFiles'))
    return
  }

  const config = resolveUserConfigSync(options.configPath)
  const storageRoot = config.storage?.root ?? getModomoEnvPaths().data

  for (const file of files) {
    if (!file.downloadUrl) {
      console.log(`${t('downloadSkipMissingUrl')}: ${file.name}`)
      continue
    }
    const destRel = destRelativePath(info, version.id, file)
    const destAbs = path.join(storageRoot, destRel)
    const bar = createProgressBar(file.name)
    let lastRender = 0
    const downloader = createDownloader(options.configPath, options.proxy, (progress) => {
      const now = Date.now()
      if (now - lastRender > 100 || progress.completedBytes === progress.totalBytes) {
        updateProgressBar(bar, file.name, progress)
        lastRender = now
      }
    })
    try {
      await downloader.downloadFile(file.downloadUrl, destAbs)
    } finally {
      bar?.stop()
      if (downloader instanceof BuiltinDownloader) await downloader.close()
    }
  }
}
