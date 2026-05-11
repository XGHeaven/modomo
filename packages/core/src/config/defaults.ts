import type { DownloadEngine, ModomoUserConfig } from './schema'

export const DEFAULT_DOWNLOAD_ENGINE: DownloadEngine = 'builtin'

export function defaultUserConfig (): ModomoUserConfig {
  return {
    download: {
      engine: DEFAULT_DOWNLOAD_ENGINE,
    },
    web: {
      host: '0.0.0.0',
      port: 7862,
    },
  }
}
