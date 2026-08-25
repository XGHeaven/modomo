# 下载能力设计

本文档描述 `@modomo/core` 中「文件下载」的统一能力：直连下载（含断点续传与进度）、以及通过 **aria2 RPC** 下发任务并查询进度。实现时应与本文档保持一致；若代码先行变更，须同步修订本文件。

## 目标与非目标

### 目标

- **直连下载**：不依赖外部守护进程，通过 HTTP(S) 拉取文件。
- **内置断点续传**：在目标路径已存在部分文件时，可从中断处继续（依赖服务端支持 Range）。
- **进度可观测**：调用方（如 CLI）能持续获得统一结构的进度事件，用于进度条、百分比、速率等展示。
- **代理下载**：builtin 引擎可显式使用 HTTP(S) 代理，适配受限网络环境。
- **文件夹代理传输**：Web 服务可从指定本地目录复制 payload 并限速，用真实字节流完成下载而不消耗外网流量。
- **aria2 下载**：将同一 URL 任务提交给本机或远程 **aria2**（JSON-RPC over WebSocket 或 HTTP），并能**轮询或订阅式**查询任务状态与进度。

### 非目标（当前阶段）

- 不规定具体 UI 组件（CLI 用 `ora` 还是多行进度条由 CLI 决定）。
- 不强制实现 BitTorrent、磁力链等多协议（可预留扩展点）。
- 不替代 aria2 自身的队列调度策略；仅负责「提交 + 状态映射」。

## 模式选择

下载在运行时可选择两种**引擎**（策略）：

| 模式 | 说明 | 适用场景 |
|------|------|----------|
| `builtin` | 内置 HTTP 直连，自管 Range 与落盘 | 无 aria2、或希望零外部依赖 |
| `aria2` | 通过 RPC 将 URI 交给 aria2，由 aria2 落盘与多连接 | 需要 aria2 的多线程、队列、或与现有 aria2 实例统一 |

选择方式建议：

- 由 `Modomo` 或上层构造时注入具体 `Downloader` 实现；或
- 通过配置项 `download: { engine: 'builtin' | 'aria2', aria2?: Aria2ClientOptions }` 解析为对应实现。

**不得**在业务层（Hub/Storage）内写死某一种引擎，应依赖抽象接口。

### 与解析层的边界

- 「从 HF/Civitai 拉元数据、决定下载哪些文件」由 **`spec/model-resolve-design.md`** 中的解析与 `DownloadPlan` 负责。
- Downloader 只消费 **已解析好的** URL（或签名 URL）与目标路径；不在此层推断模型类型或分片完整性。

## 统一抽象（建议演进方向）

当前代码中 `Downloader` 仅包含 `downloadFile` 与 `getDownloadStatus`，且返回类型较宽。建议演进为以下形态（可与现有类并存、逐步迁移）。

### 下载句柄 `DownloadHandle`

- `id`：字符串或强类型联合（`builtin:<opaque>` / `aria2:<gid>`），用于后续取消、查询。
- `engine`：`'builtin' | 'aria2'`。

### 进度与状态 `DownloadProgress`

与后端无关的**归一化**结构，便于 CLI 与测试断言：

```typescript
// 示意，实际以代码为准
type DownloadState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

interface DownloadProgress {
  handleId: string;
  state: DownloadState;
  /** 已下载字节数（断点续传后为当前文件已有 + 本次增量） */
  completedBytes: number;
  /** 总字节数，未知时为 undefined */
  totalBytes?: number;
  /** 比例 0–1，未知时 undefined */
  fraction?: number;
  /** 可选：瞬时速率 bytes/s */
  bytesPerSecond?: number;
  /** 失败时错误信息 */
  error?: { message: string; code?: string };
}
```

### 能力接口 `Downloader`（概念）

- `startDownload(input: DownloadRequest): Promise<DownloadHandle>`
  - `DownloadRequest` 至少包含：`url`、`destPath`（最终文件路径）、可选 `headers`（鉴权 Cookie 等）、可选 `resume: boolean`（默认 `true`）。
- `getProgress(handle: DownloadHandle): Promise<DownloadProgress>`
- `pause(handle)` / `resume(handle)`：**aria2** 映射到 `aria2.pause`/`unpause`；**builtin** 可为取消当前请求并在下次 `start`/`resume` 时继续 Range（若实现复杂可一期仅支持 `cancel`）。
- `cancel(handle)`：停止写入、删除或保留部分文件策略见下文。

若需保持与旧 API 兼容，可保留 `downloadFile(url, dest)` 作为薄封装，内部调用 `startDownload`。

## 内置直连下载（`builtin`）

### HTTP(S) 代理

- `BuiltinDownloaderOptions.proxy` 接受 HTTP(S) 代理 URL；CLI 通过 `--proxy`、`download.proxy` 或 `MODOMO_DOWNLOAD_PROXY` 注入。
- 命令行覆盖环境变量，环境变量覆盖配置文件。代理认证可写在 URL 中，但所有配置展示接口必须隐藏用户名与密码。
- 代理仅作用于模型 payload 下载，不隐式改变模型元数据 API 的网络路径；aria2 使用其自身代理配置，不消费该字段。

### 协议与断点续传

- 使用 **HTTP Range**（`Range: bytes=<existing>-`）继续下载。
- 流程建议：
  1. 若 `destPath` 不存在：从 0 开始 `GET`（或不带 Range）。
  2. 若已存在且 `resume === true`：读取本地文件大小 `L`，请求 `Range: bytes=L-`；若服务端返回 `206` 则追加写入；若返回 `200` 则按产品策略选择覆盖或报错（避免误把不支持 Range 的整文件重复拼在后面）。
  3. 写入时使用 **临时文件**（如 `destPath.part`）再 `rename` 到最终路径，避免半成品被误当作完成文件。
- **HEAD** 或首次 **GET** 的 `Content-Length` 用于填充 `totalBytes`；若无则进度仅展示已下载字节。

### 进度上报

- 在写入流或 `fetch`/HTTP 回调中按**字节阈值或时间间隔**节流触发（例如每 100ms 或每 512KB），调用 `onProgress?: (p: DownloadProgress) => void`。
- `getProgress` 在 builtin 模式下可返回最近一次缓存的快照，或在单次下载任务内由内部状态机维护。

### 安全与健壮性

- 校验 URL scheme（仅允许 `https:` / `http:`，可配置）。
- 超时、重试次数、重试退避可作为 `DownloadRequest` 的可选字段。

## aria2 下载（`aria2`）

### 连接与配置

- 使用已有依赖 **`libaria2`**（WebSocket JSON-RPC）连接 aria2；配置项包括：`host`、`port`、`path`（若 RPC 在子路径）、`secret`（token）等，**禁止**在仓库中硬编码主机与密钥（与当前示例代码脱钩，以配置为准）。
- 可选 `pathPrefix`：与 aria2 侧 `dir` 组合时统一最终落盘路径语义（与现有 `Aria2Downloader` 思路一致，但应文档化）。

### 任务提交

- 使用 `addUri`（或 `addUri` + 选项）提交单个或多个 URL；选项中指定：
  - `dir`：下载目录
  - `out`：文件名（与 `destPath` 的 basename 对齐）
  - 其他：`split`、`max-connection-per-server` 等可作为高级选项透传
- **是否默认暂停**：若需「先登记再统一开始」，可先 `pause: true` 再 `unpause`；若产品希望提交即下，则直接非暂停添加。设计建议：**默认提交后开始下载**，需要队列时再由上层显式 pause。

### 进度与状态查询

- 使用 `tellStatus(gid)`（或 `multicall` 批量）读取 aria2 字段，并映射到 `DownloadProgress`：
  - `completedLength` → `completedBytes`
  - `totalLength` → `totalBytes`（`0` 或缺失表示未知）
  - `downloadSpeed` → `bytesPerSecond`
  - `status`：`active`/`waiting`/`paused`/`complete`/`error` 等 → 归一化 `DownloadState`
- `getDownloadStatus` / `getProgress` **必须**返回完整结构（当前实现若未 `return`，属 bug，修复时以本文档为准）。

### 与直连的差异说明

- 实际落盘与多连接由 aria2 完成；本模块只负责 RPC 与状态映射。
- 断点续传：若同一 `out` + `dir` 下 aria2 已存在可续任务，可通过 `aria2.changeUri` / 重新 `addUri` 策略由产品决定；**一期**可约定「始终新 gid」，由上层保证目标路径不与冲突任务重叠。

## CLI 与上层集成

- **Core** 只暴露进度回调或 `getProgress`；不依赖 `ora`。
- **CLI** 在 `download` 命令中订阅进度，渲染单行或多行进度条；无 TTY 时可降级为周期性日志行。
- 下载引擎与 aria2 RPC 参数通过配置文件或环境变量设置（完整列表见 `spec/config-design.md`）。

## Web 模型 sidecar

Web 管理层在目标模型文件旁维护 `<fileName>.modomo-manifest.json`。sidecar 在下载前创建，并随 queued、downloading、completed、failed 状态原子更新；Downloader 本身仍只负责文件传输。保留后缀冲突由下载计划在传输前拒绝，manifest 不参与 payload 的文件数与大小统计。

文件夹代理可指定本地来源根目录，并依次兼容单模型目录 `<root>/<file>`、Hub 集合目录 `<root>/<modelId>/<file>`、以及存储集合目录 `<root>/<hub>/<modelId>/<file>`；同时识别带 `versionId` 的 Modomo 存储布局。Hugging Face 仓库发生所有者迁移时，同时尝试请求中原始 ID 与 API 返回的规范 ID，以复用旧缓存目录。复制过程使用实际文件大小上报进度，支持 bytes/s、KiB/s、MiB/s、GiB/s 级限速；所有候选路径必须保持在来源根目录内，缺失或越界直接失败，禁止回退到外网。下载结果写入正常配置的 storage root，不存在模拟文件或隔离临时存储。

## 与当前代码的差异（待对齐）

实现完成后应消除以下差异：

- `packages/core/src/downloader/aria2.ts` 中 `getDownloadStatus` 应返回映射后的状态对象。
- `BuiltinDownloader` 当前已提供基础直连下载、简单断点续传与进度回调；临时文件 rename、重试/超时仍需后续补齐。
- `Aria2Downloader` 已通过 downloader index 导出，但 secret/token 鉴权映射仍需按 `libaria2` 实际 API 补齐。

## 相关文档

- 整体分层：`spec/overall-architecture.md`
- Core 内部分层：`spec/core-design.md`
- CLI 展示与参数：`spec/cli-design.md`
