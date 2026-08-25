# CLI 设计（`@modomo/cli`）

## 定位

`@modomo/cli` 提供用户可直接调用的命令行入口，将用户意图映射到 `@modomo/core` 的能力上。

路径：`packages/cli`  
可执行命令：`modomo`

## 当前命令面

基于当前实现，CLI 支持以下命令形态：

- `modomo download <source>`
- `modomo download hf <source>`
- `modomo download huggingface <source>`
- `modomo link <platform> <source>`
- `modomo link <platform> hf <source>`
- `modomo link <platform> huggingface <source>`
- `modomo link <platform> list`
- `modomo list`
- `modomo list --hub hf|huggingface|civitai`
- `modomo list --query <keyword>`
- `modomo list --version-id <version>`
- `modomo list --json`
- `modomo web`
- `modomo info <url>`
- `modomo config show`
- `modomo setup`

## 职责边界

CLI 负责：

- 命令和参数解析
- 交互式提示与用户反馈
- 根据系统语言选择用户可见文案
- 按命令懒加载对应实现，避免 `--help`、命令帮助、参数错误等轻量路径提前加载 core / web 相关模块
- 调用 core 层 API 组装最终行为
- 在 `modomo web` 中启动本地 Web 服务（详见 `spec/web-server-design.md`）并托管前端静态资源 / API

CLI 不应负责：

- provider 细节实现
- 核心下载/存储策略实现
- 领域模型定义
- 在前端或 Web server 中重复实现 core 已有业务逻辑

## 构建与模块配置

- 构建命令：`pnpm --filter @modomo/cli run build`
- TypeScript 模块配置：`module: NodeNext`
- CLI 入口应只保留命令注册、i18n 与轻量参数解析；具体命令处理器中再动态 `import()` 所需的 core / web / formatter 模块。

## 多语言

- CLI 使用 `os-locale` 检测系统语言。
- 当前支持中文与英文；系统语言以 `zh` 开头时显示中文，其余默认英文。
- 可用 `MODOMO_LANG=zh` 或 `MODOMO_LANG=en` 显式覆盖，便于测试与调试。
- 用户可见文案集中维护在 CLI 的 i18n 映射表中，避免命令实现里中英混杂。

## 变更约定

- 修改命令接口时，必须同步更新：
  - 命令处理逻辑
  - 帮助信息/文档说明
- 新增命令时，优先复用 core 层能力，不在 CLI 重复实现业务逻辑。
- 影响整体交互流程或命令体系时，需同步更新本文件与 `spec/README.md` 索引。

## 下载与进度展示

- 下载语义、直连断点续传、aria2 提交与状态映射以 `spec/downloader-design.md` 为准。
- `download <source>` 复用 `getModelInfo(source)` 的来源识别能力，支持 Hugging Face repo / URL 与 Civitai URL。
- `download hf <source>` 与 `download huggingface <source>` 是 Hugging Face 的命令别名；别名只影响 CLI 输入形式，不影响解析结果和目录命名。
- Hugging Face 文件落盘目录使用 `huggingface/`，不使用缩写 `hf/`。
- 交互选择文件时应默认勾选 core 推荐内容：primary 文件、权重/索引文件、模型运行必要配置与 tokenizer 文件；README、LICENSE、`.gitattributes` 等说明/仓库元文件默认不勾选。若规则没有命中，兜底勾选最大可下载文件。
- `--all` 跳过文件选择，默认使用第一个版本并下载该版本全部可下载文件。
- CLI 仅负责：加载配置、选择版本/文件、调用 core 下载引擎并渲染用户反馈；不得在命令入口中重复实现 HF/Civitai 解析。
- builtin 下载时，CLI 使用 `cli-progress` 为每个文件渲染一个进度条；非 TTY 输出可降级为开始/完成日志。

## 模型解析与选文件

- HF/Civitai 地址归一化、元数据拉取、类型/分片/大小推断及默认下载文件集以 `spec/model-resolve-design.md` 为准。
- CLI 提供 `--files`、`--dry-run-resolve` 等参数时，须与 core 产出的 `ResolvedFile.id` / HF 相对路径约定一致，并在帮助文案中说明。

## List（本地模型列表）

`modomo list` 用于列出当前 `storage.root` 下已经安装的模型版本。

命令形态：

```bash
modomo [--config <file-or-dir>] list [--hub hf|huggingface|civitai] [--query <keyword>] [--version-id <version>] [--json]
```

行为约定：

- CLI 通过 `@modomo/core` 扫描本地存储目录，不维护独立索引数据库。
- Hugging Face 模型扫描 `huggingface/<namespace>/<repo>/<version>`；Civitai 模型扫描 `civitai/<modelId>/<version>`。
- `--hub hf` 与 `--hub huggingface` 等价，输出中统一显示 `huggingface`。
- `--query` 匹配来源、模型 ID、版本 ID 与本地路径。
- `--version-id` 匹配版本 ID，避免与全局 `--version` 冲突。
- 默认输出人类可读表格，包含来源、模型、版本、文件数、总大小和更新时间。
- `--json` 输出 `{ storageRoot, models }`，便于脚本消费。

## Remove（删除已安装模型）

`modomo remove` 用于删除 `storage.root` 下某一已安装模型版本的 payload 文件。与 Web UI 一致，删除前会为历史安装补齐 sidecar manifest，删除后保留 sidecar，因此模型仍处于纳管状态并回到“未下载”。

命令形态：

```bash
modomo [--config <file-or-dir>] remove --hub hf|huggingface|civitai --model <modelId> --version <versionId> [--yes] [--json]
```

行为约定：

- 通过 `@modomo/core` 的 `deleteInstalledModel()` 定位并删除 payload；模型元数据使用相邻的 `<fileName>.modomo-manifest.json`，不维护集中式索引。
- Hugging Face：`--model` 为 `namespace/repo`（与 `list` 输出一致）；清理 `huggingface/<namespace>/<repo>/<version>` 下的 payload。
- Civitai：`--model` 为模型 ID；清理 `civitai/<modelId>/<versionId>` 下的 payload。
- `--hub hf` 与 `--hub huggingface` 等价。
- 默认交互确认；`--yes` / `-y` 跳过确认，便于脚本。
- `--json` 输出 `{ ok, storageRoot, removed }`。
- 仅删除受管存储布局内的版本目录；路径校验失败时拒绝删除。

## Web UI 命令

`modomo web` 用于启动本地浏览器 UI。服务端 API、事件流与安全边界见 `spec/web-server-design.md`；浏览器端页面与交互范围见 `spec/frontend-design.md`。

建议命令形态：

```bash
modomo [--config <file-or-dir>] web [--open] [--no-open] [--readonly] [--proxy <url>] [--folder-proxy <dir>] [--folder-proxy-speed <rate>]
```

约定：

- 默认监听 `0.0.0.0:7862`，允许从本机与局域网地址访问（扩展约定见 `spec/web-server-design.md`）。
- CLI 启动时加载配置；配置文件可由全局 `--config <file-or-dir>` 指定。
- 服务端 API 复用 `@modomo/core`；前端只通过 HTTP API / 事件流控制（契约见 `spec/web-server-design.md`）。
- `--readonly` 禁止下载、链接、删除、写配置等写操作。
- `--proxy` 一次性覆盖 builtin 下载代理；配置文件与环境变量能力见 `spec/config-design.md`。
- `--folder-proxy <dir>` 按模型文件相对路径从本地目录读取 payload，不请求远端文件 URL；目标仍为正常配置的模型存储目录，不创建隔离临时存储。
- `--folder-proxy-speed <rate>` 控制本地复制速度，接受 bytes/s 数字或 `kb/s`、`mb/s`、`gb/s`，`0` / `unlimited` 表示不限速；必须与 `--folder-proxy` 同用。
- 默认不自动打开浏览器；用户需要显式传入 `--open`。

## 用户配置

- 配置文件路径、JSON 结构、默认值与 `MODOMO_*` 环境变量见 `spec/config-design.md`。
- `modomo web` 的 `host`、`port` 默认值来自配置 `web` 字段。
- CLI 启动时应通过 `@modomo/core` 的 `resolveUserConfigSync()`（或等价流程）加载配置；全局 `--config` 仅选择配置文件或配置目录，不覆盖单个配置键。

## Config（配置查看）

`modomo config show` 用于查看当前用户配置状态，便于用户定位配置文件与确认环境变量覆盖后的有效配置。

输出约定：

- 默认输出人类可读摘要，包含配置文件绝对路径、文件是否存在、有效 `storage.root`、下载引擎、aria2 RPC 摘要、Web UI 默认 host/port。
- `--json` 输出结构化 JSON，包含 `configFile`、`configFileExists`、`defaultStorageRoot`、`effectiveStorageRoot` 与脱敏后的 `config`。
- 敏感字段（如 `download.aria2.secret`）不得明文输出。

## Setup（配置向导）

`modomo setup` 用于交互式创建或更新配置文件。命令形态：

```bash
modomo [--config <file-or-dir>] setup
```

行为约定：

- 配置文件不存在时，按首次配置流程创建配置文件。
- 配置文件已存在时，先提示用户选择：修改当前配置、重新生成配置、退出。
- 修改当前配置时，问题默认值来自配置文件与内置默认值的合并结果；不得把环境变量覆盖值写回配置文件。
- 重新生成配置时，需二次确认后再覆盖现有配置。
- 写入前展示最终 JSON，并询问是否确认写入。
- 默认行为不写入配置文件：默认存储根目录、`download.engine = "builtin"`、`web.host = "0.0.0.0"`、`web.port = 7862` 均应省略。
- 如果所有选项都是默认行为，最终写入 `{}`。
- `aria2` 作为非默认下载引擎时应写入 `download.engine = "aria2"`；aria2 RPC host/port 使用向导默认值时可省略，由后续使用方按默认行为处理。

## Link（模型映射）

- 多软件目录布局、符号链接与硬链接语义、幂等与错误策略以 `spec/link-design.md` 为准。
- 命令形态与 `download` 保持一致：`link <platform> <source>` 复用 `getModelInfo(source)` 的来源识别能力，支持 Hugging Face repo / URL 与 Civitai URL。
- `link <platform> hf <source>` 与 `link <platform> huggingface <source>` 是 Hugging Face 的命令别名；别名只影响 CLI 输入形式。
- 建议后续补充选项：`--link-kind symbolic|hard`（默认 `symbolic`）；`platform` 与 core 中 `LayoutProfile` 的 `platformId` 一致。
- 支持的 `platform` 包含：`webui`、`comfy`、`lmstudio`（LM Studio / LLM Studio 权重布局见 `spec/link-design.md`）；链接 LLM 权重时可增加 `--link-publisher`、`--link-model-slug` 等（实现落地后与本段对齐）。
- 当前 CLI 已统一入口与来源解析，但真实链接创建仍返回 not implemented；落地链接文件创建时必须先修正 `FileSystem.linkFile` / `Linker` 抽象中参数语义不一致的问题。
- 默认链接类型若写入用户配置，须在 `spec/config-design.md` 的 `ModomoUserConfig` 中补充字段说明并保持与实现一致。

## Info（模型元信息）

`modomo info <url>` 根据 Hugging Face 或 Civitai 模型地址查询元信息。元信息拉取与归一化由 core 层 `getModelInfo()` 提供；CLI 只负责参数解析与展示格式。

支持输入：

- Hugging Face：`namespace/repo`、`namespace/repo@revision`、`https://huggingface.co/<namespace>/<repo>` 以及 `tree/blob/resolve` 子路径。
- Civitai：`https://civitai.com/models/<id>`、带 `modelVersionId` 的模型页、`https://civitai.com/api/download/models/<versionId>`。

输出约定：

- **默认**：人类可读摘要；**优先展示与权重/模型文件相关的内容**，其次才是元数据与杂项文件。典型顺序为：整仓文件数与已知总大小（tree / repo）、各版本下的 **权重类文件合计大小与数量**、**分片（shard）识别**（如 `…-00001-of-00036.safetensors` 的份数、命名模式 `<n>-of-NNNN`、已存在分片的编号范围与是否凑齐）、**最大 / primary 权重文件列表**（截断列出），再列出 **非权重文件** 的数量、已知合计大小与若干示例；最后为 Hub、URL、标签、下载量、描述等元数据。极大列表仍提示使用 `--json` 查看完整文件表。
- **`--json`**：打印 `getModelInfo()` 返回结构的完整 JSON（字段含 `hub`、`id`、`name`、`url`、`downloads`、`likes`、`totalBytes`、`versions[].files[]` 等；`totalBytes` 仅汇总已知大小的文件；若将来 core 增加 `raw` 等扩展字段，同样包含在 JSON 中）。
