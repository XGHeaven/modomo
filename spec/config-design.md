# 用户配置文件设计

## 目标

- 在 **各操作系统默认的配置目录** 存放用户级设置（下载引擎、aria2 RPC、存储根目录等），并使用各操作系统默认的 **用户数据目录** 存放模型数据。
- 路径解析使用第三方库 **`env-paths@2`**（CommonJS 兼容），避免手写 `process.platform` 分支。
- **Linux** 下用户目录布局遵循 **[XDG Base Directory Specification](https://specifications.freedesktop.org/basedir-spec/basedir-spec-latest.html)**（`$XDG_CONFIG_HOME`、`~/.config` 等）；`env-paths` 在 Linux 上的返回值与该规范一致。
- 配置 **类型定义** 位于 `@modomo/core` 的 `config` 模块，与本文档保持一致。

## 配置文件位置

- **目录**：由 `getModomoEnvPaths().config` 返回（应用 ID 为 `modomo`，且 `suffix: ''` 以避免默认的 `-nodejs` 后缀）。
- **文件名**：`config.json`（常量 `USER_CONFIG_FILE_NAME`）。
- **绝对路径**：`getUserConfigFilePath()`。

各系统典型结果（随用户环境变量可能变化）：

| 系统 | 配置目录（示例语义） |
|------|----------------------|
| Linux（XDG） | `$XDG_CONFIG_HOME/modomo`；未设置 `XDG_CONFIG_HOME` 时通常为 `~/.config/modomo` |
| macOS | `~/Library/Preferences/modomo` |
| Windows | `%APPDATA%\modomo\Config`（由 `env-paths` 约定） |

配置文件 **不必预先存在**；不存在时使用内置默认配置。

## 默认存储根目录

未设置 `storage.root` 时，CLI 使用 `getModomoEnvPaths().data` 作为模型/缓存数据根目录。

各系统典型结果（随用户环境变量可能变化）：

| 系统 | 数据目录（示例语义） |
|------|----------------------|
| Linux（XDG） | `$XDG_DATA_HOME/modomo`；未设置 `XDG_DATA_HOME` 时通常为 `~/.local/share/modomo` |
| macOS | `~/Library/Application Support/modomo` |
| Windows | `%LOCALAPPDATA%\modomo\Data`（由 `env-paths` 约定） |

## 文件格式

- 编码：**UTF-8**
- 格式：**JSON 对象**（根节点必须为 object）
- 建议写入时使用 2 空格缩进（`saveUserConfigSync` 已实现）
- `modomo setup` 写入配置时应保持最小化：等于默认行为的字段不写入；如果全部使用默认行为，写入 `{}`。

## 配置结构（`ModomoUserConfig`）

与 `packages/core/src/config/schema.ts` 一致。

| 字段 | 类型 | 说明 |
|------|------|------|
| `download` | 对象（可选） | 下载相关 |
| `download.engine` | `"builtin"` \| `"aria2"` | 下载引擎，默认 `builtin` |
| `download.proxy` | string | builtin 文件下载使用的 HTTP(S) 代理 URL |
| `download.aria2` | 对象（可选） | 使用 aria2 时的 RPC 参数 |
| `download.aria2.host` | string | RPC 主机 |
| `download.aria2.port` | number | RPC 端口 |
| `download.aria2.secret` | string | RPC token（若有） |
| `download.aria2.path` | string | RPC 子路径（反向代理等场景） |
| `download.aria2.pathPrefix` | string | 与下载落盘路径组合的前缀（见 `spec/downloader-design.md`） |
| `storage` | 对象（可选） | 模型文件与缓存的本地存储配置 |
| `storage.root` | string（可选） | 模型/缓存数据根目录；未设置时由 CLI 使用 `getModomoEnvPaths().data` |
| `web` | 对象（可选） | Web UI / `modomo web` 本地服务相关（行为与安全见 `spec/web-server-design.md`） |
| `web.host` | string | `modomo web` 默认监听地址，默认 `0.0.0.0` |
| `web.port` | number | `modomo web` 默认端口，默认 `7862` |

默认配置文件可以为空对象：

```json
{}
```

仅覆盖非默认行为时写入对应字段，例如：

```json
{
  "storage": {
    "root": "/path/to/modomo-data"
  },
  "download": {
    "engine": "aria2"
  },
  "web": {
    "port": 9000
  }
}
```

## 优先级

适用于「同一键多处可设置」时的覆盖顺序：

1. 代码内置默认值  
2. 用户配置文件 `config.json`  
3. 环境变量（见下节）  
CLI 全局 `--config <file-or-dir>` 只选择配置文件或配置目录，不参与单个配置键的覆盖优先级。

实现参考：CLI 解析 `--config <file-or-dir>` → `loadUserConfigSync(configPath)` → `resolveUserConfigSync(configPath)`（应用环境变量）。

## 环境变量（可选覆盖）

与 `packages/core/src/config/resolve.ts` 一致：

| 变量 | 作用 |
|------|------|
| `MODOMO_STORAGE_ROOT` | 覆盖 `storage.root` |
| `MODOMO_DOWNLOAD_ENGINE` | `builtin` 或 `aria2`，覆盖 `download.engine` |
| `MODOMO_DOWNLOAD_PROXY` | 覆盖 `download.proxy` |
| `MODOMO_ARIA2_HOST` | 覆盖/合并 `download.aria2.host` |
| `MODOMO_ARIA2_PORT` | 覆盖/合并 `download.aria2.port` |
| `MODOMO_ARIA2_SECRET` | 覆盖/合并 `download.aria2.secret` |
| `MODOMO_ARIA2_PATH` | 覆盖/合并 `download.aria2.path` |
| `MODOMO_ARIA2_PATH_PREFIX` | 覆盖/合并 `download.aria2.pathPrefix` |
| `MODOMO_WEB_HOST` | 覆盖 `web.host` |
| `MODOMO_WEB_PORT` | 覆盖 `web.port` |

## API（`@modomo/core`）

| 导出 | 说明 |
|------|------|
| `getModomoEnvPaths()` | 返回 `env-paths` 的 data/config/cache/log/temp |
| `getUserConfigFilePath(configPath?)` | `config.json` 绝对路径；可接收配置文件或配置目录 |
| `loadUserConfigSync(configPath?)` | 读文件并与默认合并；无文件不报错 |
| `resolveUserConfigSync(configPath?)` | 在文件配置之上应用环境变量 |
| `saveUserConfigSync(config, configPath?)` | 写入配置（创建父目录） |
| `defaultUserConfig()` / `mergeUserConfig()` | 默认与合并逻辑（测试与工具可用） |

## Web UI 配置

`modomo web` 读取 `web` 字段作为默认启动参数；HTTP 服务、只读模式与远程监听等语义见 `spec/web-server-design.md`。示例：

```json
{
  "web": {
    "host": "0.0.0.0",
    "port": 7862
  }
}
```

安全约定（与实现细节对齐时以 `spec/web-server-design.md` 为准）：

- 默认 host 为 `0.0.0.0`，便于从本机与局域网地址访问。
- 用户可显式设置 `127.0.0.1` 或 `localhost` 将 Web 服务限制在本机访问。
- 如需调整 Web 监听地址或端口，请修改配置文件的 `web.host` / `web.port`。
- `--open` 是一次性 CLI 行为，不进入用户配置；默认不打开浏览器。

## 与下载设计的关系

- `download` 字段语义与 `spec/downloader-design.md` 中的引擎选择一致。
- 若仅改下载行为，优先改 `config.json` 或环境变量，并在两处 spec 中保持描述一致。

## 依赖说明

- 使用 **`env-paths@2.2.1`**：与 `@modomo/core` 的 **CommonJS** 输出兼容。  
- **`env-paths@4`** 为纯 ESM 且要求 Node 20+，当前 core 包未采用 ESM 输出前不应升级，否则 `require` 链会断裂。

## 相关文档

- `spec/downloader-design.md`
- `spec/cli-design.md`
- `spec/core-design.md`
- `spec/frontend-design.md`
- `spec/web-server-design.md`
