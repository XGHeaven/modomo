# 前端 Web UI 设计（`@modomo/frontend`）

## 定位

`apps/frontend` 提供浏览器中的 **可视化模型管理界面**。用户通过 CLI 命令 `modomo web` 在本地启动 Web 服务后，在浏览器中访问该界面（见 `spec/cli-design.md`）。**本地 HTTP API、事件流、安全边界与任务模型** 由服务端承载，详见 **`spec/web-server-design.md`**。

Web UI 与 CLI 是同一套 `@modomo/core` 能力的两种入口：

- CLI：适合脚本化、终端交互与一次性命令。
- Web UI：适合浏览、筛选、批量选择、观察下载进度、管理链接与配置。

## 目标

- 用户在浏览器中完成与 CLI 同领域的模型管理操作，体验侧重可视化与批量操作。
- **不重复实现业务逻辑**：解析、下载、存储、链接以 core 为准，前端通过 **本地 HTTP API** 与 **事件流** 驱动展示与操作。
- 提供长任务进度的清晰反馈（数据来自服务端事件，契约见 `spec/web-server-design.md`）。
- 依赖默认「仅本机可访问」的部署假设；不在前端假设可直连公网模型站。

## 非目标（当前阶段）

- 不做云端 SaaS 或多用户账号系统。
- 不要求在浏览器内直连 Hugging Face / Civitai（由本地服务代理，见 `spec/web-server-design.md`）。
- 不替代 CLI。

## 包与职责

| 包 / 目录 | 职责 |
|-----------|------|
| `apps/frontend` | 页面、组件、路由、客户端状态、调用本地 API / 订阅事件、错误与空状态展示 |
| `packages/cli` | 提供 `modomo web` 并启动本地服务（详见 `spec/cli-design.md` 与 `spec/web-server-design.md`） |
| `@modomo/core` | 领域与基础设施；由 **服务端** 调用，前端不直接依赖 Node-only API |

前端只依赖 **HTTP + 事件协议**，契约以 `spec/web-server-design.md` 为准。

## 与 `modomo web` 的关系

- 用户侧入口为 `modomo web`（参数、监听地址、只读模式等见 `spec/cli-design.md`）。
- 静态资源由本地服务托管；前端构建产物路径与部署约定见 `spec/web-server-design.md`。

## 一期 UI 能力范围（产品面）

当前 Web UI（`apps/frontend`）基于 Vite + React + Tailwind CSS 构建，并使用本地 shadcn 风格组件。已实现与 CLI 基础能力对齐的页面：

1. **搜索（模型信息）**  
   输入 HF repo/URL 或 Civitai 链接，调用 `GET /api/models/info?source=`，展示 Hub、名称、统计、版本 Tab、文件表（大小、类型）、每条文件的「打开 / 复制」下载链接。

2. **下载状态**  
   在文件表中勾选后 `POST /api/downloads`；展示每个文件的下载结果。只读模式禁用提交。`aria2` 后端由 API 返回 `501`，不在 UI 假成功。

3. **已安装模型**  
   调用 `GET /api/library/models` 展示当前存储根目录下已安装模型，支持按来源、关键词、版本 ID 过滤；表格展示来源、模型、版本、文件数、大小和更新时间，不展示本地完整路径。点击模型进入详情，`GET /api/library/models/files` 列出该版本目录下已安装文件（相对路径、大小、更新时间）。支持 `DELETE /api/library/models` 删除某一版本（只读模式禁用）。

4. **应用绑定**  
   展示 `webui` / `comfy` / `lmstudio` 平台状态。链接创建、删除和列表仍是后续能力。

5. **服务状态**  
   health、配置摘要（折叠）、SSE 事件日志。

尚未实现（规划中）：本地模型库浏览、下载队列与进度条、链接创建/删除、配置写入。

## 前端实现关注点

- **数据获取**：REST 调用与 `/api/events`（或等价）订阅方式见 `spec/web-server-design.md`；避免对进度类接口高频轮询。
- **状态与反馈**：加载中、失败重试、只读模式下的禁用态与文案；与 CLI 行为在语义上保持一致（解析/下载/链接见各专项 spec）。
- **安全假设**：默认视为同源本地服务；不在前端持久化或记录明文 token。

## 与配置的关系

展示与编辑的配置项须与 `spec/config-design.md` 中 `ModomoUserConfig` 一致；默认值与 `web.*` 对启动行为的影响见 **`spec/web-server-design.md`** 与 `spec/config-design.md`。

## 构建与开发脚本

- `pnpm --filter @modomo/frontend run dev`：启动 Vite 开发服务器，默认监听 `0.0.0.0:5173`，并将 `/api/*` 代理到 `MODOMO_WEB_BACKEND`，默认值为 `http://127.0.0.1:7862`。
- `pnpm --filter @modomo/frontend run build`：构建静态产物到 `apps/frontend/dist`。

发布构建时，根目录 `pnpm run build` 会在前端构建完成后执行 `@modomo/cli` 的 `build:frontend-assets` 脚本，将 `apps/frontend/dist` 复制到 `packages/cli/assets/frontend`。安装后的 `modomo web` 从 CLI 包内读取这份静态资源，避免 npm 包缺失前端文件。

## 验收标准（前端）

1. 在本地服务已启动的前提下，浏览器可加载 Web UI shell。
2. UI 能读取并展示当前配置与 storage root（经 API 脱敏字段）。
3. 主要列表与详情页在接口失败时有可理解的错误提示。
4. 契约或页面范围变更时，同步更新本文档与 `spec/web-server-design.md`（若涉及 API）。
