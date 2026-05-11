import * as fs from 'node:fs'
import * as path from 'node:path'
import { mergeUserConfig } from './merge'
import type { ModomoUserConfig } from './schema'
import { getUserConfigFilePath } from './paths'

function readJsonFile (filePath: string): unknown {
  const raw = fs.readFileSync(filePath, { encoding: 'utf8' })
  return JSON.parse(raw) as unknown
}

/**
 * 从用户配置目录读取 `config.json`，与默认值合并。
 * 文件不存在时返回默认配置，不抛错。
 * JSON 语法错误或根类型非 object 时抛出 Error。
 */
export function loadUserConfigSync (configPath?: string): ModomoUserConfig {
  const filePath = getUserConfigFilePath(configPath)
  if (!fs.existsSync(filePath)) {
    return mergeUserConfig({})
  }
  let parsed: unknown
  try {
    parsed = readJsonFile(filePath)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`无法解析用户配置文件 ${filePath}: ${msg}`)
  }
  if (parsed !== null && typeof parsed !== 'object') {
    throw new Error(`用户配置文件根节点必须为对象: ${filePath}`)
  }
  return mergeUserConfig(parsed)
}

/**
 * 将完整配置对象写入用户配置目录（会创建父目录）。
 * 调用方应传入已通过合并/校验的配置。
 */
export function saveUserConfigSync (config: ModomoUserConfig, configPath?: string): void {
  const filePath = getUserConfigFilePath(configPath)
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8' })
}
