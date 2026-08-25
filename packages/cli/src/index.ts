import yargs from 'yargs'
import { hideBin } from 'yargs/helpers'
import * as fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { currentLocale, t } from './commands/i18n.js'
import * as path from 'path'

const rawArgs = hideBin(process.argv)

function readCliVersion (): string {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
    const raw = fs.readFileSync(pkgPath, 'utf8')
    const pkg = JSON.parse(raw) as { version?: string }
    return pkg.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function pickConfigPath (args: string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--config') {
      return args[i + 1]
    }
    if (arg?.startsWith('--config=')) {
      return arg.slice('--config='.length)
    }
  }
  return undefined
}

const configPath = pickConfigPath(rawArgs)

yargs(rawArgs)
  .locale(currentLocale() === 'zh' ? 'zh_CN' : 'en')
  .updateStrings(
    currentLocale() === 'zh'
      ? {
          'Commands:': '命令：',
          'Options:': '选项：',
          'Show help': t('helpDesc'),
        }
      : {}
  )
  .help('help', t('helpDesc'))
  .version('version', readCliVersion())
  .option('config', {
    type: 'string',
    desc: t('configPathDesc'),
  })
  .command(
    'download <source> [target]',
    t('downloadCommand'),
    args => {
      return args
        .positional('source', {
          desc: t('downloadSourceDesc'),
          type: 'string',
          demandOption: true,
        })
        .positional('target', {
          desc: t('downloadTargetDesc'),
          type: 'string',
        })
        .option('list', {
          desc: t('listInsteadOfDownloadDesc'),
          type: 'boolean'
        })
        .option('all', {
          desc: t('downloadAllDesc'),
          type: 'boolean'
        })
        .option('proxy', {
          desc: t('downloadProxyDesc'),
          type: 'string'
        })
    },
    async argv => {
      const { normalizeDownloadSource, runDownloadCommand } = await import('./commands/download.js')
      await runDownloadCommand(normalizeDownloadSource(argv.source as string, argv.target as string | undefined), {
        configPath,
        listOnly: argv.list as boolean | undefined,
        all: argv.all as boolean | undefined,
        proxy: argv.proxy as string | undefined,
      })
    }
  )
  .command('link <platform> <source> [target]', t('linkCommand'), args => {
    return args
      .positional('platform', {
        type: 'string',
        choices: ['webui', 'comfy', 'lmstudio']
      })
      .positional('source', {
        type: 'string',
        desc: t('linkSourceDesc'),
        demandOption: true,
      })
      .positional('target', {
        type: 'string',
        desc: t('linkTargetDesc'),
      })
      .option('model-type', {
        type: 'string',
        desc: t('modelTypeDesc'),
        choices: ['auto', 'lora', 'entrypoint'],
        default: 'auto'
      })
  }, async argv => {
    if (argv.source === 'list' && !argv.target) {
      console.log(t('linkNotImplemented', { action: 'list' }))
      return
    }
    const { normalizeLinkSource, runLinkCommand } = await import('./commands/link.js')
    await runLinkCommand(
      argv.platform as string,
      normalizeLinkSource(argv.source as string, argv.target as string | undefined),
      {
        modelType: argv.modelType as string | undefined,
      }
    )
  })
  .command(
    'info <url>',
    t('infoCommand'),
    (y) =>
      y
        .positional('url', {
          type: 'string',
          describe: t('infoUrlDesc'),
          demandOption: true,
        })
        .option('json', {
          type: 'boolean',
          default: false,
          describe: t('infoJsonDesc'),
        }),
    async (argv) => {
      const [{ getModelInfo }, { formatModelInfoHuman }] = await Promise.all([
        import('@modomo/core'),
        import('./commands/info-format.js'),
      ])
      const info = await getModelInfo(argv.url as string)
      if (argv.json) {
        console.log(JSON.stringify(info, null, 2))
      } else {
        console.log(formatModelInfoHuman(info))
      }
    }
  )
  .command(
    'config',
    t('configCommand'),
    (y) =>
      y
        .command(
          'show',
          t('configShowCommand'),
          (yy) =>
            yy
              .option('json', {
                type: 'boolean',
                default: false,
                describe: t('configShowJsonDesc'),
              }),
          async (argv) => {
            const [{ getModomoEnvPaths, resolveUserConfigSync }, { formatConfigHuman, getConfigJson }] = await Promise.all([
              import('@modomo/core'),
              import('./commands/config.js'),
            ])
            const defaultStorageRoot = getModomoEnvPaths().data
            if (argv.json) {
              console.log(JSON.stringify(getConfigJson({ defaultStorageRoot, configPath }), null, 2))
            } else {
              console.log(formatConfigHuman(resolveUserConfigSync(configPath), { defaultStorageRoot, configPath }))
            }
          }
        )
        .demandCommand()
  )
  .command(
    'setup',
    t('setupCommand'),
    (y) => y,
    async () => {
      const [{ getModomoEnvPaths, loadUserConfigSync }, { runSetup }] = await Promise.all([
        import('@modomo/core'),
        import('./commands/setup.js'),
      ])
      const defaultStorageRoot = getModomoEnvPaths().data
      await runSetup({
        configPath,
        defaultStorageRoot,
        currentConfig: loadUserConfigSync(configPath),
      })
    }
  )
  .command(
    'list',
    t('listCommand'),
    (y) =>
      y
        .option('hub', {
          type: 'string',
          choices: ['hf', 'huggingface', 'civitai'],
          describe: t('listHubDesc'),
        })
        .option('query', {
          alias: 'q',
          type: 'string',
          describe: t('listQueryDesc'),
        })
        .option('version-id', {
          type: 'string',
          describe: t('listVersionDesc'),
        })
        .option('json', {
          type: 'boolean',
          default: false,
          describe: t('listJsonDesc'),
        }),
    async (argv) => {
      const { runListCommand } = await import('./commands/list.js')
      await runListCommand({
        configPath,
        hub: argv.hub as string | undefined,
        query: argv.query as string | undefined,
        versionId: argv.versionId as string | undefined,
        json: argv.json as boolean | undefined,
      })
    }
  )
  .command(
    'remove',
    t('removeCommand'),
    (y) =>
      y
        .option('hub', {
          type: 'string',
          choices: ['hf', 'huggingface', 'civitai'],
          demandOption: true,
          describe: t('removeHubDesc'),
        })
        .option('model', {
          type: 'string',
          demandOption: true,
          describe: t('removeModelDesc'),
        })
        .option('version', {
          type: 'string',
          demandOption: true,
          describe: t('removeVersionDesc'),
        })
        .option('yes', {
          alias: 'y',
          type: 'boolean',
          default: false,
          describe: t('removeYesDesc'),
        })
        .option('json', {
          type: 'boolean',
          default: false,
          describe: t('removeJsonDesc'),
        }),
    async (argv) => {
      const { runRemoveCommand } = await import('./commands/remove.js')
      await runRemoveCommand({
        configPath,
        hub: argv.hub as string,
        modelId: argv.model as string,
        versionId: argv.version as string,
        yes: argv.yes as boolean | undefined,
        json: argv.json as boolean | undefined,
      })
    }
  )
  .command(
    'web',
    t('webCommand'),
    (y) =>
      y
        .option('open', {
          type: 'boolean',
          default: false,
          describe: t('openDesc'),
        })
        .option('readonly', {
          type: 'boolean',
          default: false,
          describe: t('readonlyDesc'),
        })
        .option('folder-proxy', {
          type: 'string',
          describe: t('webFolderProxyDesc'),
        })
        .option('folder-proxy-speed', {
          type: 'string',
          describe: t('webFolderProxySpeedDesc'),
        })
        .option('proxy', {
          type: 'string',
          describe: t('downloadProxyDesc'),
        }),
    async (argv) => {
      const [{ getModomoEnvPaths, getUserConfigFilePath, resolveUserConfigSync }, { parseByteRate, startWebServer }] = await Promise.all([
        import('@modomo/core'),
        import('./commands/web.js'),
      ])
      const defaultStorageRoot = getModomoEnvPaths().data
      const cfg = resolveUserConfigSync(configPath)
      const root = cfg.storage?.root ?? defaultStorageRoot
      const effectiveStorageRoot = path.resolve(root)
      const merged = {
        ...cfg,
        storage: { ...(cfg.storage ?? {}), root: effectiveStorageRoot },
        download: {
          engine: cfg.download?.engine ?? 'builtin',
          ...cfg.download,
          ...(argv.proxy ? { proxy: argv.proxy as string } : {}),
        },
      }
      await startWebServer(
        {
          host: cfg.web?.host ?? '0.0.0.0',
          port: cfg.web?.port ?? 7862,
          configDirectory: path.dirname(getUserConfigFilePath(configPath)),
          open: argv.open as boolean,
          readonly: argv.readonly as boolean,
          folderProxy: argv.folderProxy ? path.resolve(argv.folderProxy as string) : undefined,
          folderProxyBytesPerSecond: argv.folderProxySpeed === undefined
            ? undefined
            : parseByteRate(argv.folderProxySpeed as string),
        },
        merged,
        effectiveStorageRoot
      )
    }
  )
  .scriptName('modomo')
  .demandCommand()
  .parse()
