# Link（模型链接）设计

本文档描述如何将 **canonical 存储** 中的模型文件，按 **不同目标软件** 的目录约定，映射为 **软链接** 或 **硬链接**。实现与 CLI 行为须与本文档一致；若代码先行变更，须同步修订本文件。

## 目标

- **多平台布局**：同一物理文件（或同一 hub 版本目录下的文件）可映射到多种软件的「组织格式」（目录名、层级、命名规则不同）。
- **双链接类型**：支持 **符号链接（symlink）** 与 **硬链接（hard link）**，由用户或配置选择；在不可用时有明确降级或报错策略。
- **可发现、可撤销**：能列出某平台下由 modomo 管理的链接，并支持解除链接（删除链接文件，不删除 canonical 存储）。

## 概念

### Canonical 存储（源）

- 模型文件在 hub 存储树中的真实路径（见 `spec/overall-architecture.md` 中 `(hub)/(version)/...` 与 `prelude` 的约定）。
- **源路径**始终解析为 `FileSystem` 根下的绝对逻辑路径（相对于 `rootDir` 的 POSIX 风格路径字符串）。

### 平台布局（目标）

- 每种目标软件对应一个 **布局配置（Layout Profile）**：定义 `ModelType`（及可选的细分子类型）→ **相对目录** + **文件名规则**。
- 链接落点位于 `prelude/<platform>/...` 下（与现有 README 中 `prelude/(platform)/` 一致），与 canonical 树分离，避免污染下载目录。

### 链接类型

| 类型 | 说明 | 适用 |
|------|------|------|
| **symbolic（软链）** | 指向源路径或相对路径字符串；可跨文件系统 | 默认推荐；便携、易迁移 |
| **hard（硬链）** | 与源 inode 相同；仅常规文件 | 同卷、无「跨盘」需求时节省 inode 解析开销 |

**硬链接限制**（实现必须校验并给出可读错误）：

- 源与目标必须在 **同一文件系统**（同设备、同 mount）。
- 多数系统 **不支持对目录硬链**；模型链接仅针对 **普通文件**。
- 若用户选择 `hard` 且校验失败，应 **明确失败**（不建议静默改软链，除非配置 `fallbackToSymbolic: true`）。

**软链接建议**：

- 在 `prelude` 与 canonical 同属一棵目录树时，优先使用 **相对路径** 作为 symlink 目标（`path.relative(linkDir, sourceFile)`），便于整体搬迁 `rootDir`。

## 布局配置（按软件）

每种 `platform` 注册一份 **LayoutProfile**（可随版本迭代，字段可扩展）：

- **`platformId`**：如 `webui`、`comfy`、`lmstudio`（与 CLI `link <platform>` 对齐）。
- **`folderByModelType`**：`Record<ModelType, string>` 或「类型 → 相对目录」函数（支持未来多子目录）。
- **`fileNameRule`**（可选）：默认 `basename(source)`；可扩展为「去 hash」「加前缀」等。

### 示例：SD WebUI（AUTOMATIC1111 等）

与当前 `WebuiLinker` 中思路对齐（实现以代码为准后需与本表一致）：

| `ModelType` | 相对目录（位于 `prelude/webui/` 下） |
|-------------|--------------------------------------|
| `checkpoint` | `Stable-diffusion` |
| `lora` | `Lora` |
| `controlnet` | `ControlNet` |
| `embedding` | `embeddings` |

### 示例：ComfyUI

ComfyUI 常用模型目录与 WebUI 不同，需单独 **LayoutProfile**（以下为常见约定，实现时可配置覆盖）：

| `ModelType` | 相对目录（位于 `prelude/comfy/` 下，示例） |
|-------------|---------------------------------------------|
| `checkpoint` | `models/checkpoints` |
| `lora` | `models/loras` |
| `controlnet` | `models/controlnet` |
| `embedding` | `models/embeddings` |

### 示例：LM Studio（口语中常称 LLM Studio）

指桌面应用 **[LM Studio](https://lmstudio.ai/)**（本地运行 LLM / GGUF 等）。与扩散模型（checkpoint、LoRA）不同，LM Studio 侧通常按 **发行方 / 模型名 / 权重文件** 组织目录。官方导入说明见：<https://lmstudio.ai/docs/app/advanced/import-model>。

**约定目录结构**（与 LM Studio「My Models」下常见布局对齐，便于整目录软链到应用实际扫描路径）：

```text
prelude/lmstudio/
└── <publisher>/
    └── <modelSlug>/
        └── <file>.gguf   # 或其它权重扩展名
```

- **`publisher`**：如 Hugging Face 上的组织名、或 Civitai 作者名；若元数据缺失，由 CLI 选项 `--link-publisher`（或配置默认值）提供。
- **`modelSlug`**：模型标识短名；可由 Hub 元数据或 `--link-model-slug` 提供。
- **`ModelType`**：当前 `ModelType` 枚举面向扩散工作流；链接到 LM Studio 时 **不强制** 走 `folderByModelType`，而采用上述 **LLM 布局规则**（实现中可由 `LmStudioLinker` 单独分支，避免误把 checkpoint 映射到 GGUF 树）。

**与 LM Studio 实际目录的关系**：

- 应用默认模型目录因系统而异（常见为 `~/.lmstudio/models` 或 `~/.cache/lm-studio/models`，且可在应用内修改），modomo **不硬编码**该绝对路径。
- 推荐：将 `prelude/lmstudio` **整体** 软链到用户 LM Studio 模型根下的子目录，或在 LM Studio 中将「模型目录」指向 `rootDir/prelude/lmstudio`，使 `publisher/model/file` 结构保持一致。

### 新增平台 checklist

在 core 中新增 `XxxLinker` + 注册表项，并更新本节的表格与 `spec/cli-design.md` 中的 `choices`。

## 抽象边界

### `Linker`（平台策略）

职责：

- 输入：`ModelType`（扩散工作流）、canonical 下 **源文件路径**、可选元数据（模型名、版本）；**`lmstudio`** 另可接受发行方/模型 slug 等 LLM 布局参数（见上文 LM Studio 小节）。
- 输出：在 `prelude/<platform>/...` 下创建或更新链接；实现 **布局解析**（目标相对路径计算）。
- 不负责：HTTP 下载、hub API 调用（由 Hub/Storage 完成）。

### `FileSystem`（底层 IO）

职责：

- 提供 **明确的** 创建链接原语，例如：

  - `symlink(target: string, linkPath: string)`：`linkPath` 处创建指向 `target` 的符号链接（`target` 可为相对路径字符串，相对 **linkPath 所在目录** 解析）。
  - `hardlink(sourcePath: string, linkPath: string)`：为 **已存在** 的 `sourcePath` 在 `linkPath` 再建一条目录项。

语义须与 Node `fs.symlink(target, path)` / `fs.link(existingPath, newPath)` 一致，避免参数顺序与抽象方法名混用（与当前部分实现不一致处见文末「与当前代码的差异」）。

### 编排

- CLI / `Modomo`：选择 `platform`、链接类型、解析 `rootDir` 与 canonical 根；调用对应 `Linker`。
- **幂等**：同一 `(platform, source, layout)` 再次 link 时，若链接已存在且指向正确，应 **跳过或覆盖**（策略二选一，建议：**覆盖前先校验目标**，避免误删用户手工文件）。

## 操作

| 操作 | 说明 |
|------|------|
| **link** | 为单个文件（或批量文件）在目标布局下创建 symlink / hardlink |
| **list** | 列出某 `platform` 下 prelude 中已存在的链接（可选：仅 modomo 创建的，通过 `.modomo` 侧记或命名约定区分） |
| **unlink** | 仅删除 `prelude/...` 下链接，**不删除** canonical 文件 |

WebUI 一期使用 `prelude/webui/.modomo/manifest.json` 记录来源模型、版本、源文件、目标路径和绑定类型。列表只展示 modomo 管理的绑定，并实时校验目标是否正常、缺失或被外部修改。解绑仅删除校验通过的目标与对应记录，不删除 canonical 文件。

WebUI 创建规则：

- 默认创建相对软链接，相对路径以目标文件所在目录为基准计算。
- 可显式选择硬链接；来源与目标不在同一文件系统时直接报错，不自动降级。
- 目标文件名沿用源文件 basename。同一模型类型目录中发生重名时返回冲突，不覆盖已有绑定或用户文件。
- 对相同来源、目标布局及绑定类型重复创建时保持幂等。

## CLI 与配置

- 全局或子命令选项建议：
  - `--link-kind symbolic | hard`（默认 `symbolic`）
  - `--platform webui | comfy | lmstudio`（`lmstudio` 即 LM Studio / 口语中的 LLM Studio）
- CLI 来源输入与 `download` 保持一致：
  - `modomo link <platform> <source>`
  - `modomo link <platform> hf <source>`
  - `modomo link <platform> huggingface <source>`
  - 其中 `hf` / `huggingface` 是 Hugging Face 输入别名；存储目录仍使用完整名称 `huggingface`。
- 用户级默认可写入 `spec/config-design.md` 中 `ModomoUserConfig` 的扩展字段（如 `link: { defaultKind: 'symbolic' }`），实现配置后再更新该 spec。

## 错误与边界

- 目标路径已存在且为 **普通文件**：默认报错或要求 `--force`（产品决策；实现后写入本文档）。
- **Windows**：需文档说明是否依赖「开发者模式」或管理员权限以创建 symlink；若不可用，应提示改用 `hard` 或复制（复制属另一功能，不在 link 范围）。
- **跨平台路径**：内部统一 POSIX 风格相对段；`LocalFileSystem` 在 Windows 上与 `path` 模块拼接。

## 当前实现范围

- WebUI 已实现 Web API 与管理页面，包含创建、列表、状态校验和解绑。
- ComfyUI 与 LM Studio 仍为规划状态。
- `FileSystem` / `Linker` 旧抽象尚未承担平台编排；当前 WebUI 使用语义明确的 Node `symlink` / `link` 原语。后续平台复用时再收敛公共接口，避免保留易混淆的参数顺序。

## 相关文档

- 目录树约定：`spec/overall-architecture.md`
- Core 分层：`spec/core-design.md`
- CLI：`spec/cli-design.md`
- 用户配置（默认链接类型等）：`spec/config-design.md`
