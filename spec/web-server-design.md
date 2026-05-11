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
   - **API**：提供 `/api/*` 能力。
   - **事件流**：提供下载/解析/任务进度订阅。
4. 在终端输出访问地址，例如 `http://0.0.0.0:7862`。
5. `--open` 为真时由 CLI 触发打开默认浏览器；默认不打开浏览器。

## 监听与启动参数

建议命令形态（与 CLI 文档一致）：

```bash
modomo [--config <file-or-dir>] web [--open] [--no-open] [--readonly]
```

| 参数 | 默认 | 说明 |
|------|------|------|
| `--open` / `--no-open` | false | 启动后是否打开浏览器 |
| `--readonly` | false | 只读：允许浏览/解析，禁止下载、删除、链接、写配置等写操作 |

## HTTP API（概念契约）

API 以 JSON 为主，路径与语义保持稳定，具体 handler 可逐步实现。

| 方法 / 路径 | 说明 | 一期实现 |
|-------------|------|----------|
| `GET /api/health` | 服务健康、版本、storageRoot、readonly、`downloadEngine` | 已实现 |
| `GET /api/config` | 返回已解析配置（敏感字段脱敏） | 已实现 |
| `PUT /api/config` | 保存用户配置（readonly 下禁用） | `501 not_implemented` |
| `GET /api/models/info?source=` | 与 CLI `getModelInfo()` 等价：HF/Civitai 元信息、版本、文件、`downloadUrl`；每个版本附带 `recommendedFileIds`（与 CLI 默认勾选相同，见 core `getRecommendedModelInfoFiles`） | 已实现 |
| `POST /api/downloads` | 请求体 `{ source, versionId, fileIds[] }`；`builtin` 引擎流式下载到 storageRoot；`aria2`/`mock` 返回 `501` 与明确错误 | 已实现（builtin） |
| `GET /api/links/platforms` | 支持的平台列表及是否已实现 | 已实现 |
| `GET /api/links/:platform` | 列出某平台链接 | `501 not_implemented`（固定 JSON shape） |
| `POST /api/links/:platform` | 创建链接 | `501 not_implemented` |
| `GET /api/library/models` | 列出本地已安装模型；支持 `hub`、`query`、`versionId` 过滤，返回 `{ storageRoot, models }` | 已实现 |
| `GET /api/library/models/files` | 查询参数 `hub`、`modelId`、`versionId`；返回该版本已安装文件列表（相对路径、大小、更新时间） | 已实现 |
| `DELETE /api/library/models` | 请求体 `{ hub, modelId, versionId }`；删除对应已安装版本目录（readonly 下 **403**） | 已实现 |
| `POST /api/resolve` | 解析 HF/Civitai 输入，返回 `ResolvedModel` / `DownloadPlan` | 规划中（当前用 `/api/models/info`） |
| `GET /api/downloads` | 列出任务与最新进度 | 规划中 |
| `GET /api/events` | SSE，用于心跳/后续任务进度 | 已实现（心跳） |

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

约定：

- Downloader 的 `DownloadProgress` 映射为 task event。
- 客户端通过 `/api/events` 订阅，避免对进度类接口做高频轮询。
- 服务重启后任务是否恢复由实现决定；一期可只保证 **进程内** 任务状态。

## 安全与权限

默认策略：

- 默认监听 `0.0.0.0`；用户可显式设置 `web.host` 为 `127.0.0.1` 或 `localhost` 来限制本机访问。
- API 不返回明文 token/secret；aria2 secret、HF token 等默认脱敏。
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
