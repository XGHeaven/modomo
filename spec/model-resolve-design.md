# 模型解析与下载规划（HF / Civitai）

本文档描述：如何从 **Hugging Face（hf）** 与 **Civitai** 的地址或标识拉取元数据，**解析**出统一的模型信息（类型、格式、分片、总大小等），并**决定默认要下载哪些文件**；同时支持用户 **自定义文件选择**。实现须与本文档一致；若代码先行变更，须同步修订本文件。

## 目标

- **输入多样**：支持常见 URL、短 ID（如 Civitai `modelId` / `versionId`）、HF `namespace/repo` 或 `namespace/repo@revision`。
- **输出统一**：得到与 Hub 无关的 **解析结果（ResolvedModel）** 与 **下载计划（DownloadPlan）**，供 `Downloader` / `Storage` 消费（见 `spec/downloader-design.md`）。
- **按类型分流**：不同 **归一化模型类型**（及格式）采用不同 **文件包含/排除规则**（含分片、索引文件、配置等）。
- **可覆盖**：用户可指定「只下某几个文件」「排除某类文件」或交互式多选。

## 分层与职责

| 阶段 | 职责 | 建议位置（实现时） |
|------|------|-------------------|
| **输入归一化** | 识别来源 Hub、解析出 `modelRef`（API 查询键） | `resolve/input` 或 Hub 入口 |
| **拉取原始数据** | HF：Hub API / `@huggingface/hub`；Civitai：REST（如 `ModelVersionResponse`） | 各 Hub 客户端 |
| **语义解析** | 映射到统一 `ModelType` / `ModelFormat`、统计大小与分片、标记主文件 | `resolve/parser`（按 Hub + 规则表） |
| **文件筛选** | 应用默认规则 + 用户覆盖，生成 `DownloadPlan` | `resolve/plan` |
| **执行下载** | 仅消费 `DownloadPlan` 中的 URL 与落盘相对路径 | `Downloader` + `Storage` |

Hub 层（`Hub`）可暴露 `resolveDownloadPlan(ref, options)`，内部组合上述阶段，避免 CLI 散落解析逻辑。

## 统一数据模型（概念）

### `ResolvedModel`（解析摘要）

与 `packages/core/src/type.ts` 中领域类型对齐并扩展**只读解析字段**（名称示意，以代码为准）：

| 字段 | 说明 |
|------|------|
| `hub` | `ModelHub`：`hf` \| `civitai` |
| `modelId` / `versionId` | 平台侧主键（字符串化） |
| `displayName` / `versionName` | 展示用 |
| `modelType` | 归一化 `ModelType`（checkpoint / lora / controlnet / embedding；未来可扩展 `llm` 等） |
| `modelFormat` | `ModelFormat` + 必要时 `formatHint`（如 Civitai metadata `PickleTensor`） |
| `files[]` | **`ResolvedFile`** 列表（见下表） |
| `shardCount` | 逻辑分片数：多卷同一权重时为 shard 数；单文件为 `1` |
| `totalBytes` | **计划内**文件大小之和（未知大小时允许部分 `unknown`，`totalBytes` 可为 `undefined` 或区间） |
| `primaryFileId` | 默认「主文件」标识（对应 `ResolvedFile.id`） |

### `ResolvedFile`（候选文件一行）

| 字段 | 说明 |
|------|------|
| `id` | 稳定键：HF 用 `path` 或 LFS oid；Civitai 用 `file.id` 或 `name` 组合 |
| `logicalPath` | 落盘相对路径建议（如 HF 保持 repo 内相对路径） |
| `downloadUrl` | 可直接用于 GET 的 URL（含 Civitai `downloadUrl`、HF 签名 URL 等） |
| `sizeBytes` | 可选；HF 可由 API 给出，Civitai 可由 `sizeKB` 换算 |
| `role` | `primary` \| `shard` \| `index` \| `config` \| `aux` \| `documentation` \| `unknown` |
| `labels` | 可选：如 `safetensors`、`gguf`、`part-0001-of-0004` |

### `DownloadPlan`（下载执行输入）

| 字段 | 说明 |
|------|------|
| `resolved` | 上述 `ResolvedModel` |
| `entries[]` | 每条：`ResolvedFile` 子集 + **最终**相对路径 + 是否必选（用于 UI） |
| `selectionMode` | `default` \| `custom` \| `interactive` |
| `warnings[]` | 如「未检测到分片索引，仅下载可见单文件」 |

## 输入归一化

### Hugging Face

应识别至少：

- `https://huggingface.co/<namespace>/<repo>`（可选 `/tree/main/...` 子路径指向单文件或目录）
- 短形式：`namespace/repo`、`namespace/repo@revision`

归一化输出：`{ hub: 'hf', repo: { namespace, name }, revision?, pathFilter? }`。

### Civitai

应识别至少：

- `https://civitai.com/models/<numericId>`（默认版本或需再选版本）
- `https://civitai.com/models/<slug>`（若 API 支持 slug 解析）
- `https://civitai.com/api/download/models/<versionId>`（直接指向版本）
- 纯数字：当前不作为统一 `download <source>` 的推荐输入；Civitai 请使用模型页 URL、下载 URL 或 model-versions URL，避免和 Hugging Face repo 简写混淆。

归一化输出：`{ hub: 'civitai', modelId?, versionId }`（二者至少其一可解析到唯一版本）。

## Hugging Face：解析规则要点

1. **文件列表来源**：使用 Hub 提供的 **仓库文件树 / siblings**（通过 `@huggingface/hub` 或 HTTP API），在指定 `revision` 下列出目标路径下文件。
2. **模型类型推断**（启发式 + 可配置优先级）：
   - 若存在 `adapter_config.json` 且含 LoRA 特征 → 倾向 **LoRA**。
   - 若 `*.safetensors` / `pytorch_model*.bin` + `config.json` 且 `model_type` 指向 UNet 等 → **Checkpoint** 或扩散组件（可标为 `unknown` 子类型，由上层选择）。
   - `model.safetensors.index.json` 或 `*.safetensors` 带 `00001-of-00002` 命名 → **分片权重**。
   - `.gguf` → 可与 LLM 流程衔接（当前 `ModelType` 未含时可标 `formatHint: 'gguf'`，类型暂 `other` 或扩展枚举）。
3. **分片数量**：对同一前缀的 `*-of-N` 或 `index.json` 引用的权重列表计数；`shardCount = N`。
4. **总大小**：对 **计划内** 各 `ResolvedFile.sizeBytes` 求和；仅 HF LFS 有明确大小时填充，否则下载前可能未知，**允许渐进更新**（HEAD 或首轮 GET `Content-Length` 后写回计划）。
5. **默认下载集合**（可配置）：
   - **单文件 GGUF**：仅该文件。
   - **分片 safetensors**：所有 shard + **若存在** `model.safetensors.index.json`（或等价索引）。
   - **Transformers 整库**：默认「推理最小集」：`config.json`、tokenizer、`*.safetensors` 或 `bin` 主权重与索引；**排除** `.gitattributes`、部分 README 可选；大仓库可支持 `--hf-include-pattern`。
6. **子路径**：若用户给出 `tree/.../file`，则仅解析该文件或该目录子树，缩小 `files[]`。

## Civitai：解析规则要点

1. **数据源**：以 **`ModelVersionResponse`**（含 `files[]`、`model.type`）为准（与 `packages/core/src/hubs/civitai/api.ts` 一致）。
2. **模型类型映射**：`CivitaiModelType` → 内部 `ModelType`：

| Civitai `type` | 建议 `ModelType` |
|----------------|------------------|
| `Checkpoint` | `checkpoint` |
| `LORA` | `lora` |
| `Controlnet` | `controlnet` |
| `TextualInversion` | `embedding` |
| `Hypernetwork` / `AestheticGradient` / `Poses` | 可归入 `embedding` 或扩展类型 + `formatHint`（文档中写明映射表） |

3. **文件角色**：
   - `primary: true` 且 `type === 'Model'`（若 API 提供 file type）→ `role: primary`。
   - 同版本多个大文件 → 按 `metadata`（fp / pruned）与命名辅助区分；默认 **优先 fp16 / pruned 策略可配置**。
4. **分片**：若 Civitai 单版本多文件均为同一次下载的「部分」（少见），按 `name` 模式检测；否则 `shardCount` 多为 1。
5. **总大小**：`sum(sizeKB) * 1024` 对入选文件求和。
6. **默认下载集合**：
   - **默认**：`primary === true` 的 **Model** 文件；排除纯预览图（`images` 不入 `DownloadPlan`，除非 `--include-preview`）。
   - **同版本多 primary 或零 primary**：降级为「最大单文件」或报错要求用户 `--files`（产品决策，实现后固化在本文档）。

## 按类型的默认文件策略（总表）

以下为 **`selectionMode: default`** 时的建议行为（实现可开关）：

| 归一化类型 | HF 默认包含 | Civitai 默认包含 |
|------------|-------------|------------------|
| `checkpoint` | 主权重文件 + 分片全集 + 必要 `index.json`；`config` 按需 | `primary` 权重；多文件时按上节 |
| `lora` | `adapter_model.safetensors` 或命名明确的 adapter 权重 | `primary` LoRA 文件 |
| `controlnet` | 权重 + 小型 config | `primary` |
| `embedding` | 主向量文件 | `TextualInversion` 对应 `primary` |
| 未识别 | 仅用户指定路径或交互选择 | 要求 `--files` 或交互 |

当前 core 提供轻量推荐文件规则，供 CLI 交互默认勾选使用：勾选 primary、权重文件（如 `.safetensors`、`.bin`、`.gguf`）、权重索引、`config.json`、tokenizer / vocab / merges / chat template / preprocessor 等运行必要文件；排除 README、LICENSE、`.gitattributes` 等说明或仓库元文件。若没有命中推荐文件，则兜底勾选最大可下载文件。

## 自定义选择文件

### 方式

1. **CLI 列表**：`--files idOrPath,idOrPath`（与 `ResolvedFile.id` 或 HF 相对路径一致）。
2. **CLI 模式**：`--file-glob "*.safetensors"`（仅 HF 树场景实用）。
3. **交互式**：展示 `ResolvedFile` 表格（大小、角色），用户勾选后生成 `DownloadPlan`。
4. **策略开关**（示例）：`--include-config`、`--include-docs`、`--all-shards`（默认 true）、`--no-aux`。

### 校验

- 自定义集合 **不得为空**；若与分片规则冲突（只选了部分 shard），应 **失败并提示** 缺失分片名或索引文件。

## CLI 与配置（建议）

- `modomo download <source> [--files ...]`
- `modomo download hf <source> [--files ...]`
- `modomo download huggingface <source> [--files ...]`
- `--dry-run-resolve`：仅打印 `ResolvedModel` + 计划文件列表与总大小，不发起下载。

默认策略写入用户配置时，扩展 `ModomoUserConfig`（如 `resolve.hf.defaultIncludes`），并同步 `spec/config-design.md`。

## 与现有类型的关系

- `ModelFile`、`HubFile`（`type.ts`）偏运行态与安装检测；**解析阶段**优先产出 `ResolvedModel` / `DownloadPlan`，再映射为内部 `ModelFile` 或存储元数据（`info.json`），避免把解析逻辑绑死在旧字段上。

## 冒烟验证（非正式单测）

仓库内脚本 **`scripts/model-resolve-smoke.mjs`** 对下列公开数据做拉取与简化解析断言（需网络，逻辑与本文档默认规则对齐，不等价于完整 `DownloadPlan` 实现）：

- Civitai：`model-versions/128713`（DreamShaper Checkpoint）、`135867`（LoRA）
- HF：`tiiuae/falcon-7b`（2 分片 `model-*-of-*.safetensors` + `model.safetensors.index.json`）
- HF：`latent-consistency/lcm-lora-sdxl`（单 LoRA 权重）
- HF：`stable-diffusion-v1-5/stable-diffusion-v1-5`（整库 + `v1-5-pruned-emaonly.safetensors`）

运行：`node scripts/model-resolve-smoke.mjs`

## 相关文档

- 整体分层：`spec/overall-architecture.md`
- Core Hub：`spec/core-design.md`
- 下载执行：`spec/downloader-design.md`
- CLI：`spec/cli-design.md`
- 配置：`spec/config-design.md`
