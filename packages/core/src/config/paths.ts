import * as path from 'node:path'
import envPaths = require('env-paths')

const APP_ID = 'modomo'

/** 用户配置文件名（位于各 OS 的配置目录内） */
export const USER_CONFIG_FILE_NAME = 'config.json'

/**
 * 返回本应用在常见操作系统下的标准目录（基于 `env-paths` v2）。
 *
 * - Linux: 遵循 XDG Base Directory Specification，`$XDG_CONFIG_HOME/modomo` 或默认 `~/.config/modomo`
 * - macOS: `~/Library/Preferences/modomo`
 * - Windows: `%APPDATA%\modomo\Config`（env-paths 在 Windows 下将 config 置于 Roaming 下子目录）
 */
export function getModomoEnvPaths () {
  return envPaths(APP_ID, { suffix: '' })
}

/** 用户配置文件绝对路径 */
export function getUserConfigFilePath (configPath?: string): string {
  if (configPath) {
    const resolved = path.resolve(configPath)
    if (path.basename(resolved) === USER_CONFIG_FILE_NAME || path.extname(resolved) === '.json') {
      return resolved
    }
    return path.join(resolved, USER_CONFIG_FILE_NAME)
  }
  return path.join(getModomoEnvPaths().config, USER_CONFIG_FILE_NAME)
}
