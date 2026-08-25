# Core 设计（`@modomo/core`）

## 定位

`@modomo/core` 是模型管理的核心能力层，提供：

- provider/hub 抽象与接入能力
- 下载与存储相关能力
- 文件结构与链接能力的基础接口

CLI 或其他应用层应依赖本包，而不是直接实现底层逻辑。

## 包边界

路径：`packages/core`

职责：

- 提供跨 provider 的统一模型管理 API。
- 屏蔽 provider 差异（如 Civitai 与 HuggingFace 的结构差异）。
- 提供可被 CLI 直接调用的核心逻辑。
- 提供本地存储目录扫描能力，用于列出已安装模型版本。

非职责：

- 交互式用户输入与命令行参数解析（属于 CLI 层）。

## 内部分层体系

`@modomo/core` 内部建议按“领域抽象 -> 基础能力 -> provider/平台实现 -> 编排入口”组织，当前代码也基本按此方向分布：

1. 领域抽象层
   - 位置：`packages/core/src/type.ts`
   - 作用：定义统一领域模型与枚举（如 `Model`、`ModelVersion`、`ModelFile`、`HubFile`、`ModelType`、`ModelHub`）。
   - 要求：该层不依赖具体 provider 实现。

2. 能力接口层（Ports）
   - 位置：
     - `packages/core/src/hubs/hub.ts`（解析与下载计划见 `spec/model-resolve-design.md`）
     - `packages/core/src/storage/storage.ts`
     - `packages/core/src/fs/fs.ts`
     - `packages/core/src/downloader/downloader.ts`（详细行为见 `spec/downloader-design.md`）
     - `packages/core/src/host.ts`
     - `packages/core/src/linker/linker.ts`（详细行为见 `spec/link-design.md`）
   - 作用：声明核心能力边界（Hub、Storage、FileSystem、Downloader、Host、Linker）的抽象接口。
   - 要求：接口稳定优先，减少上层调用方受实现变更影响。

3. 适配实现层（Adapters）
   - 位置（当前已存在）：
     - Hub/Host：`packages/core/src/hosts/*.ts`、`packages/core/src/hubs/**/*`
     - Storage：`packages/core/src/storage/*.ts`
     - FileSystem：`packages/core/src/fs/local.ts`
     - Downloader：`packages/core/src/downloader/aria2.ts`、`packages/core/src/downloader/builtin.ts`
     - Linker：`packages/core/src/linker/*.ts`
   - 作用：针对具体 provider、平台或运行时实现接口层定义的能力。
   - 要求：实现层可以依赖接口与领域层，但不应反向污染领域抽象。

4. 编排入口层（Facade）
   - 位置：`packages/core/src/manager.ts`、`packages/core/src/index.ts`
   - 作用：由 `Modomo` 聚合核心组件，对外提供统一使用入口与导出面。
   - 要求：入口层负责装配，不承载与 provider 强绑定的细节逻辑。

5. 本地索引/扫描能力
   - 位置：`packages/core/src/installed-models.ts`
   - 作用：按当前落盘目录扫描已安装模型版本，并提供删除指定版本目录能力；供 CLI / Web UI 复用。
   - 约定：不维护独立数据库；Hugging Face 使用 `huggingface/<namespace>/<repo>/<version>`，Civitai 使用 `civitai/<modelId>/<version>`。

### 依赖方向约束

应保持单向依赖，避免循环：

- `type` -> 被所有层依赖（基础定义）
- `ports`（hubs/storage/fs/downloader/host/linker 抽象）依赖 `type`
- `adapters` 依赖 `ports` 与 `type`
- `manager/index` 依赖 `ports/adapters/type`

禁止：

- 让 `type` 依赖具体实现
- 让某个 provider 实现直接耦合另一个 provider 的内部细节
- 在 CLI 侧重复实现 core 已有能力

## 构建与模块配置

- 构建命令：`pnpm --filter @modomo/core run build`
- TypeScript 模块配置：`module: CommonJS`

变更要求：

- 不要无故切换模块系统或输出结构。
- 新增公开 API 时，保持命名一致且语义稳定。

## 设计原则

- 以“可复用、可组合”为优先，避免把 CLI 语义泄漏进 core。
- 同一功能若涉及 provider 分支逻辑，应优先通过抽象统一入口。
- 影响磁盘结构或元信息格式的改动，必须同步更新 `spec/overall-architecture.md`。
- 影响下载引擎、断点续传或进度语义的改动，必须同步更新 `spec/downloader-design.md`。
- 影响用户配置文件路径、字段或加载优先级的改动，必须同步更新 `spec/config-design.md`。
- 影响链接语义、布局映射或软/硬链策略的改动，必须同步更新 `spec/link-design.md`。
- 影响 HF/Civitai 解析、默认下载文件集或自定义选文件语义的改动，必须同步更新 `spec/model-resolve-design.md`。
