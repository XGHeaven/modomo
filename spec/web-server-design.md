# Modomo Web 后端 / 本地服务设计

## 定位

`modomo web` 启动的 **本地 HTTP 服务**：托管 `apps/frontend` 构建产物、提供 `/api/*` JSON API，以及下载/解析等 **事件流**（SSE 或 WebSocket）。服务与浏览器 UI 解耦：前端只通过 HTTP 与事件协议交互，不直接依赖 Node-only 的 `@modomo/core` 实现。

- **命令入口与参数形态**：见 `spec/cli-design.md` 中「Web UI 命令」。
- **浏览器端职责与一期 UI 能力范围**：见 `spec/frontend-design.md`。
- **`web` 配置字段、环境变量与优先级**：见 `spec/config-design.md`。

## 目标

- 在单用户本机场景下，为 Web UI 提供稳定、可版本化的 **服务端契约**（REST + 事件流）。
- **复用 `@modomo/core`** 的 FileSystem、Storage、Hub、Downloader、Linker 等；不在服务端重复实现 provider/下载/存储领域逻辑。
- 支持长任务进度外发：解析、下载、aria2 状态、链接结果等。
- **默认可访问性**：默认监听 `0.0.0.0:7862`，便于从本机与局域网地址访问；如需限制本机访问，可在配置中设置 `web.host` 为 `127.0.0.1` 或 `localhost`。

## 非目标（当前阶段）

- 不做云端 SaaS、多租户或账号体系。
- 不要求浏览器直连 Hugging Face / Civitai；跨域、鉴权与下载计划由 **本地服务代理** core 能力完成。
- 不替代 CLI；CLI 仍保留完整命令面。

## 包与职责

| 包 / 目录 | 职责 |
|-----------|------|
| `packages/cli` | 实现 `modomo web`：解析启动参数、加载配置、装配 `Modomo` 运行时、启动本地 HTTP 服务 |
| `@modomo/core` | 解析、下载、存储、链接、配置加载与保存等核心能力，由服务端 handler 调用 |
| 可选 `packages/web` / `packages/server` | 若 HTTP 路由、中间件、任务管理变复杂，可从 CLI 抽出独立包；一期可放在 CLI 内部模块 |

## 启动流程（服务端视角）

1. 加载用户配置（见 `spec/config-design.md`），再应用环境变量与 CLI 参数覆盖。
2. 装配 `Modomo` 运行时：FileSystem、Storage、Hub、Downloader、Linker 等。
3. 启动本地 HTTP 服务：
   - **静态资源**：服务 CLI 包内的 `assets/frontend`，该目录由根目录构建流程从 `apps/frontend/dist` 复制而来。
   - **SPA fallback**：除 `/api/*` 外，未命中的页面路径统一返回 `index.html`，支持前端 History API 深链接刷新。
   - **API**：提供 `/api/*` 能力。
   - **事件流**：提供下载/解析/任务进度订阅。
4. 在终端输出访问地址，例如 `http://0.0.0.0:7862`。
5. `--open` 为真时由 CLI 触发打开默认浏览器；默认不打开浏览器。

## 监听与启动参数

建议命令形态（与 CLI 文档一致）：

```bash
modomo [--config <file-or-dir>] web [--open] [--no-open] [--readonly] [--proxy <url>] [--folder-proxy <dir>] [--folder-proxy-speed <rate>]
```

| 参数 | 默认 | 说明 |
|------|------|------|
| `--open` / `--no-open` | false | 启动后是否打开浏览器 |
| `--readonly` | false | 只读：允许浏览/解析，禁止下载、删除、链接、写配置等写操作 |
| `--folder-proxy <dir>` | 未设置 | 使用本地文件夹代替远端服务器，从单模型目录、Hub 集合目录或其上级存储目录自动解析并复制 payload |
| `--folder-proxy-speed <rate>` | `8mb/s` | 文件夹代理复制限速；`0` / `unlimited` 表示不限速 |
| `--proxy <url>` | 未设置 | 一次性覆盖 builtin 文件下载的 HTTP(S) 代理 |

## HTTP API（概念契约）

API 以 JSON 为主，路径与语义保持稳定，具体 handler 可逐步实现。

| 方法 / 路径 | 说明 | 一期实现 |
|-------------|------|----------|
| `GET /api/health` | 服务健康、版本、`configDirectory`、storageRoot、readonly、`downloadEngine` | 已实现 |
| `GET /api/config` | 返回已解析配置（敏感字段脱敏） | 已实现 |
| `PUT /api/config` | 保存用户配置（readonly 下禁用） | `501 not_implemented` |
| `GET /api/models/info?source=` | 与 CLI `getModelInfo()` 等价：HF/Civitai 元信息、版本、文件、`downloadUrl`；每个版本附带 `recommendedFileIds`（与 CLI 默认勾选相同，见 core `getRecommendedModelInfoFiles`） | 已实现 |
| `GET /api/models` | 合并 sidecar manifest 与本地 payload，返回全部已纳管模型、逐文件存在性及 `missing / partial / installed` 版本状态 | 已实现 |
| `POST /api/models` | 请求体 `{ source }`；解析模型并为各版本全部文件创建缺失的 `not_downloaded` sidecar；已有 sidecar 状态不得被覆盖 | 已实现 |
| `DELETE /api/models` | 请求体 `{ hub, modelId, versionId }`；删除对应版本 payload、保留或补齐 sidecar（readonly 下 **403**） | 已实现 |
| `POST /api/downloads` | 请求体 `{ source, versionId, fileIds[], group? }`；校验请求后创建进程内异步任务，立即返回 `202 { task }`，不等待解析或下载完成；`group` 用于客户端聚合同一模型版本的多次提交 | 已实现 |
| `GET /api/links/platforms` | 支持的平台列表及是否已实现 | 已实现 |
| `GET /api/links/:platform` | 列出某平台链接 | WebUI 已实现；其他平台返回 `501` |
| `POST /api/links/:platform` | 创建链接 | WebUI 已实现相对软链接（默认）与硬链接 |
| `DELETE /api/links/:platform` | 解除链接 | WebUI 已实现；只删除绑定，不删除 canonical 文件 |
| `GET /api/library/models` | 列出本地已安装模型；支持 `hub`、`query`、`versionId` 过滤，返回 `{ storageRoot, models }` | 已实现 |
| `GET /api/library/models/files` | 查询参数 `hub`、`modelId`、`versionId`；返回该版本已安装文件列表（相对路径、大小、更新时间） | 已实现 |
| `DELETE /api/library/models` | 旧版兼容入口；语义与 `DELETE /api/models` 相同，前端不再使用 | 已实现 |
| `POST /api/resolve` | 解析 HF/Civitai 输入，返回 `ResolvedModel` / `DownloadPlan` | 规划中（当前用 `/api/models/info`） |
| `GET /api/downloads` | 返回 `{ tasks }`，按创建时间倒序列出进程内下载任务及最新进度 | 已实现 |
| `GET /api/downloads/:taskId` | 返回指定下载任务；不存在时返回 `404` | 已实现 |
| `GET /api/events` | SSE，连接时发送任务快照，之后推送任务变更与心跳 | 已实现 |

## 长任务与事件模型

Web 层宜引入轻量 **任务管理器**（可在 CLI 内实现）：

```typescript
interface WebTask<T = unknown> {
  id: string;
  type: 'resolve' | 'download' | 'link' | 'config';
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  result?: T;
  error?: { message: string; code?: string };
}
```

下载任务的 `progress.files[]` 在模型解析完成后立即包含完整文件计划。每项包含 `fileId`、名称、目标相对路径、已完成/总字节数及 `queued | downloading | completed | failed | skipped` 状态，供下载管理器式 UI 展示。

## 同目录 sidecar manifest

- 每个纳管文件使用 `<fileName>.modomo-manifest.json`，与目标文件位于同一目录。
- `.modomo-manifest.json` 是 Modomo 保留后缀；注册和下载前针对完整版本文件集合检查 payload/sidecar 冲突，发现冲突返回 `manifest_path_conflict`，不得覆盖。
- manifest 保存规范化 `hub + modelId + versionId`、可用的不可变版本 Hash、来源、文件元数据和 `not_downloaded | queued | downloading | completed | failed` 状态。
- 版本仅在全部已登记 manifest 均为 `completed` 且 payload 存在时视为“已安装”；存在失败 manifest 或残留 payload 时保持“部分下载”，不得误判为完整安装。
- 写入采用同目录临时文件加原子 rename。
- 安装扫描、文件数量和大小统计排除 sidecar；删除 payload 后保留 sidecar，使模型回到未下载状态。

约定：

- `POST /api/downloads` 只负责创建任务；模型信息解析与文件下载在响应结束后于后台执行。
- 下载任务带有稳定的 `group`。Web UI 默认使用 `hub:modelId:versionId`，未提供时服务端回退为 `source#versionId`。
- Downloader 的字节进度映射为 task event，包含任务总体进度、当前文件以及全部文件的独立状态与进度；高频字节事件由服务端节流。
- SSE `data` 为 JSON，事件形态为 `{ type: 'connected', tasks }`、`{ type: 'task', task }` 或 `{ type: 'heartbeat', timestamp }`。
- 客户端通过 `/api/events` 订阅，断线后依赖 EventSource 自动重连；也可通过 `GET /api/downloads` 恢复快照，避免高频轮询。
- 任务当前只保证 **进程内** 状态，服务重启后不续传；启动时会将遗留的 queued/downloading manifest 按 payload 是否存在校准为 completed 或 `download_interrupted` 失败。终态任务最多保留最近 100 条。
- 同一任务组的界面当前态只取最新创建的任务；更早的重试历史不参与当前文件数、字节数和成功/失败状态聚合。
- 进程内调度器默认最多并发执行两个下载任务，其余任务保持 queued；同一任务组已有 queued/running 任务时重复提交会复用该任务，避免同一模型版本并发写入。
- `builtin` 引擎执行实际下载；当前选择 `aria2` 时任务会异步进入 `failed`，并在任务结果中返回明确的 `not_implemented` 错误。
- `modomo web --folder-proxy <dir>` 时 health 中的 `downloadEngine` 为 `folder-proxy`。服务从本地对应相对路径复制真实 payload 到正常 storage root，按实际字节数上报 SSE 进度，并由 `--folder-proxy-speed` 控制速度。来源文件缺失或路径逃逸时该文件明确失败，不回退到网络下载。

## 安全与权限

默认策略：

- 默认监听 `0.0.0.0`；用户可显式设置 `web.host` 为 `127.0.0.1` 或 `localhost` 来限制本机访问。
- API 不返回明文 token/secret；aria2 secret、代理 URL 用户名密码、HF token 等默认脱敏。
- 写操作在 `--readonly` 下统一返回 `403`。
- 静态文件服务不得将 `storage.root` 作为可浏览目录直接挂载；文件读取须走受控 API。
- CORS 默认仅允许同源。

## 与配置的关系

`web.host` / `web.port` 的默认值见 `spec/config-design.md` 的 `ModomoUserConfig.web` 与 `MODOMO_WEB_*` 环境变量。`--open` 是一次性 CLI 行为，不进入用户配置。

## 前端开发代理

开发 `apps/frontend` 时，Vite 服务器直接服务浏览器页面，并把 `/api/*` 代理到正在运行的 `modomo web` 后端：

```bash
pnpm --filter @modomo/cli run build
node packages/cli/dist/index.js web
pnpm --filter @modomo/frontend run dev
```

默认代理目标为 `http://127.0.0.1:7862`，可用 `MODOMO_WEB_BACKEND` 覆盖。发布构建时则反过来，由根目录构建流程把前端产物复制进 CLI 包，再由 CLI 托管。

## 验收标准（服务端）

实现本地服务时至少满足：

1. `modomo web` 可启动进程并打印可访问 URL。
2. `/api/health` 返回 JSON。
3. 默认监听地址、只读模式和敏感字段脱敏行为与上节安全策略一致。
4. 行为或契约变更时，同步更新本文档、`spec/cli-design.md`、`spec/config-design.md` 与 `spec/README.md` 索引。
