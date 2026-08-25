import * as fs from 'node:fs'
import { confirm, input, password, select } from '@inquirer/prompts'
import {
  defaultUserConfig,
  getUserConfigFilePath,
  saveUserConfigSync,
  type Aria2RpcConfig,
  type DownloadEngine,
  type ModomoUserConfig,
} from '@modomo/core'
import { t } from './i18n.js'

const DEFAULT_ARIA2_HOST = '127.0.0.1'
const DEFAULT_ARIA2_PORT = 6800

type SetupOptions = {
  configPath?: string
  defaultStorageRoot: string
  currentConfig: ModomoUserConfig
}

type SetupAnswers = {
  storageRoot: string
  downloadEngine: DownloadEngine
  downloadProxy?: string
  aria2?: Aria2RpcConfig
  webHost: string
  webPort: number
}

function trimOrDefault (value: string, fallback: string): string {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : fallback
}

function parsePort (value: string, fallback: number): number {
  const trimmed = value.trim()
  if (trimmed.length === 0) return fallback
  const parsed = Number(trimmed)
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback
}

function normalizeConfig (answers: SetupAnswers, defaultStorageRoot: string): ModomoUserConfig {
  const defaults = defaultUserConfig()
  const out: ModomoUserConfig = {}

  if (answers.storageRoot !== defaultStorageRoot) {
    out.storage = { root: answers.storageRoot }
  }

  if (answers.downloadEngine !== defaults.download?.engine) {
    out.download = { engine: answers.downloadEngine }
  }

  if (answers.downloadEngine === 'builtin' && answers.downloadProxy) {
    out.download = out.download ?? { engine: 'builtin' }
    out.download.proxy = answers.downloadProxy
  }

  if (answers.downloadEngine === 'aria2' && answers.aria2) {
    const aria2: Aria2RpcConfig = {}
    if (answers.aria2.host && answers.aria2.host !== DEFAULT_ARIA2_HOST) aria2.host = answers.aria2.host
    if (answers.aria2.port && answers.aria2.port !== DEFAULT_ARIA2_PORT) aria2.port = answers.aria2.port
    if (answers.aria2.secret) aria2.secret = answers.aria2.secret
    if (answers.aria2.path) aria2.path = answers.aria2.path
    if (answers.aria2.pathPrefix) aria2.pathPrefix = answers.aria2.pathPrefix

    out.download = out.download ?? { engine: 'aria2' }
    if (Object.keys(aria2).length > 0) {
      out.download.aria2 = aria2
    }
  }

  const web: NonNullable<ModomoUserConfig['web']> = {}
  if (answers.webHost !== defaults.web?.host) web.host = answers.webHost
  if (answers.webPort !== defaults.web?.port) web.port = answers.webPort
  if (Object.keys(web).length > 0) out.web = web

  return out
}

async function askSetupAnswers (current: ModomoUserConfig, defaultStorageRoot: string): Promise<SetupAnswers> {
  const defaults = defaultUserConfig()
  const currentEngine = current.download?.engine ?? defaults.download!.engine
  const currentAria2 = current.download?.aria2
  const storageRoot = trimOrDefault(
    await input({
      message: t('setupStorageRoot'),
      default: current.storage?.root ?? defaultStorageRoot,
    }),
    defaultStorageRoot
  )
  const downloadEngine = await select<DownloadEngine>({
    message: t('setupDownloadEngine'),
    default: currentEngine,
    choices: [
      { name: t('setupDownloadEngineBuiltin'), value: 'builtin' },
      { name: t('setupDownloadEngineAria2'), value: 'aria2' },
    ],
  })

  const aria2: Aria2RpcConfig = {}
  let downloadProxy: string | undefined
  if (downloadEngine === 'builtin') {
    const proxy = await input({
      message: t('setupDownloadProxy'),
      default: current.download?.proxy ?? '',
    })
    if (proxy.trim()) downloadProxy = proxy.trim()
  }
  if (downloadEngine === 'aria2') {
    aria2.host = trimOrDefault(
      await input({
        message: t('setupAria2Host'),
        default: currentAria2?.host ?? DEFAULT_ARIA2_HOST,
      }),
      DEFAULT_ARIA2_HOST
    )
    aria2.port = parsePort(
      await input({
        message: t('setupAria2Port'),
        default: String(currentAria2?.port ?? DEFAULT_ARIA2_PORT),
      }),
      DEFAULT_ARIA2_PORT
    )
    const secret = await password({
      message: t('setupAria2Secret'),
      mask: '*',
    })
    if (secret.trim()) aria2.secret = secret.trim()
    else if (currentAria2?.secret) aria2.secret = currentAria2.secret
    const rpcPath = await input({
      message: t('setupAria2Path'),
      default: currentAria2?.path ?? '',
    })
    if (rpcPath.trim()) aria2.path = rpcPath.trim()
    const pathPrefix = await input({
      message: t('setupAria2PathPrefix'),
      default: currentAria2?.pathPrefix ?? '',
    })
    if (pathPrefix.trim()) aria2.pathPrefix = pathPrefix.trim()
  }

  const webHost = trimOrDefault(
    await input({
      message: t('setupWebHost'),
      default: current.web?.host ?? defaults.web!.host,
    }),
    defaults.web!.host!
  )
  if (webHost !== defaults.web?.host && webHost !== '127.0.0.1' && webHost !== 'localhost') {
    const acknowledged = await confirm({
      message: t('setupWebHostWarning', { host: webHost }),
      default: false,
    })
    if (!acknowledged) {
      return askSetupAnswers({ ...current, web: { ...(current.web ?? {}), host: defaults.web!.host } }, defaultStorageRoot)
    }
  }

  const webPort = parsePort(
    await input({
      message: t('setupWebPort'),
      default: String(current.web?.port ?? defaults.web!.port),
    }),
    defaults.web!.port!
  )

  return {
    storageRoot,
    downloadEngine,
    downloadProxy,
    aria2: downloadEngine === 'aria2' ? aria2 : undefined,
    webHost,
    webPort,
  }
}

function formatConfigPreview (config: ModomoUserConfig): string {
  return JSON.stringify(config, null, 2)
}

export async function runSetup (options: SetupOptions): Promise<void> {
  const filePath = getUserConfigFilePath(options.configPath)
  const exists = fs.existsSync(filePath)
  let currentConfig = options.currentConfig
  console.log(exists ? t('setupExistingConfig', { path: filePath }) : t('setupNewConfig', { path: filePath }))

  if (exists) {
    const action = await select<'edit' | 'recreate' | 'exit'>({
      message: t('setupExistingAction'),
      choices: [
        { name: t('setupActionEdit'), value: 'edit' },
        { name: t('setupActionRecreate'), value: 'recreate' },
        { name: t('setupActionExit'), value: 'exit' },
      ],
    })
    if (action === 'exit') {
      console.log(t('setupCancelled'))
      return
    }
    if (action === 'recreate') {
      const confirmed = await confirm({
        message: t('setupOverwriteConfirm'),
        default: false,
      })
      if (!confirmed) {
        console.log(t('setupCancelled'))
        return
      }
      currentConfig = defaultUserConfig()
    }
  }

  const answers = await askSetupAnswers(currentConfig, options.defaultStorageRoot)
  const nextConfig = normalizeConfig(answers, options.defaultStorageRoot)
  console.log('')
  console.log(t('setupPreview'))
  console.log(formatConfigPreview(nextConfig))
  const shouldWrite = await confirm({
    message: t('setupWriteConfirm'),
    default: true,
  })
  if (!shouldWrite) {
    console.log(t('setupCancelled'))
    return
  }
  saveUserConfigSync(nextConfig, options.configPath)
  console.log(t('setupSaved', { path: filePath }))
}
