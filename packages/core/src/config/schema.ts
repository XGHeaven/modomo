/**
 * 用户配置文件（`config.json`）的结构定义。
 * 与 `spec/config-design.md` 保持一致。
 */

export type DownloadEngine = 'builtin' | 'aria2'

/** aria2 JSON-RPC（如 WebSocket）连接参数 */
export interface Aria2RpcConfig {
  host?: string
  port?: number
  secret?: string
  /** RPC 子路径（若 aria2 挂在反向代理路径下） */
  path?: string
  /** 与下载目标路径组合时使用的前缀（见 `spec/downloader-design.md`） */
  pathPrefix?: string
}

export interface DownloadUserConfig {
  engine: DownloadEngine
  /** builtin HTTP(S) 下载使用的代理 URL，例如 http://127.0.0.1:7890 */
  proxy?: string
  aria2?: Aria2RpcConfig
}

export interface WebUserConfig {
  host?: string
  port?: number
}

export interface StorageUserConfig {
  /**
   * 模型/缓存数据根目录。
   * 未设置时由 CLI 或其它入口使用系统用户数据目录。
   */
  root?: string
}

/** 根目录下的用户配置（可随版本扩展） */
export interface ModomoUserConfig {
  download?: DownloadUserConfig
  /** Web UI / 本地 HTTP 服务默认启动配置 */
  web?: WebUserConfig
  /** 模型文件与缓存的本地存储配置 */
  storage?: StorageUserConfig
}
