# Modomo

Modomo 是一个本地 AI 模型管理工具，用来统一管理 Hugging Face、Civitai 等来源的模型文件，并把同一份模型链接到 SD WebUI、ComfyUI、LM Studio 等本地应用中使用。

项目当前处于早期测试阶段，CLI 能力优先提供，Web UI 已提供本地模型管理台的基础操作界面。

## 能做什么

- **查看模型信息**：输入 Hugging Face repo / URL 或 Civitai 模型链接，查看模型名称、版本、文件列表、大小和下载地址。
- **下载模型文件**：将模型文件下载到统一的存储根目录，便于集中管理和复用。
- **列出本地模型**：扫描统一存储根目录，查看已下载的模型、版本、文件数和大小；支持删除已安装版本。
- **管理本地模型目录**：按来源、模型和版本组织文件，并保存 Modomo 元信息。
- **链接到常用应用**：将已下载模型链接到 SD WebUI、ComfyUI、LM Studio 等目标目录，减少重复拷贝。
- **启动本地 Web UI**：通过 `modomo web` 访问统一模型管理台；模型列表原位展示状态、存储位置、绑定与删除入口，详情中完成缺失文件选择、逐文件状态与下载管理。
- **使用统一配置**：通过配置文件或环境变量指定存储根目录、下载引擎、Web UI 端口等，并可用 `--config` 选择配置文件。

## 安装

当前推荐直接安装 CLI 包：

```bash
npm install -g @modomo/cli
```

如果使用 pnpm：

```bash
pnpm add -g @modomo/cli
```

安装后可使用 `modomo` 命令。

CLI 会根据系统语言显示中文或英文；可用 `MODOMO_LANG=zh` 或 `MODOMO_LANG=en` 临时覆盖。

## 快速开始

查看 Hugging Face 模型信息：

```bash
modomo info stabilityai/stable-diffusion-xl-base-1.0
```

查看 Civitai 模型信息：

```bash
modomo info https://civitai.com/models/12345
```

输出完整 JSON：

```bash
modomo info https://civitai.com/models/12345 --json
```

下载模型文件：

```bash
modomo download Qwen/Qwen3.5-0.8B
modomo download hf Qwen/Qwen3.5-0.8B
modomo download huggingface https://huggingface.co/Qwen/Qwen3.5-0.8B
modomo download https://civitai.com/models/12345
modomo download Qwen/Qwen3.5-0.8B --proxy http://127.0.0.1:7890
```

列出本地已安装模型：

```bash
modomo list
modomo list --hub huggingface
modomo list --hub hf --query Qwen
modomo list --hub civitai --version-id 12345
modomo list --json
```

删除已安装模型版本：

```bash
modomo remove --hub huggingface --model Qwen/Qwen3.5-0.8B --version main
modomo remove --hub civitai --model 12345 --version 67890 --yes
```

启动本地 Web UI：

```bash
modomo web
```

默认监听 `0.0.0.0:7862`。如果端口被占用，Modomo 会尝试使用后续端口。

## 常用命令

```bash
modomo setup
modomo info <url>
modomo info <url> --json
modomo config show
modomo config show --json
modomo download <source>
modomo download hf <source>
modomo download huggingface <source>
modomo list
modomo list --hub hf --query <keyword>
modomo remove --hub huggingface --model <modelId> --version <versionId>
modomo link <platform> <source>
modomo link <platform> hf <source>
modomo link <platform> huggingface <source>
modomo web
```

`modomo web` 支持常用启动参数：

```bash
modomo web --readonly
modomo web --folder-proxy /path/to/model-files
modomo web --folder-proxy /path/to/model-files --folder-proxy-speed 10mb/s
modomo web --proxy http://127.0.0.1:7890
modomo --config /path/to/config.json web
```

`--readonly` 会禁用下载、链接、写配置等写操作，适合只查看模型信息或检查本地状态。

`--folder-proxy` 使用本地文件夹代替远端服务器作为文件来源，下载结果仍写入正常配置的 Modomo 存储目录。它自动兼容单模型目录、Hub 集合目录和其上级存储目录。例如 HF 的 `org/model/weights/model.bin` 可从 `<folder-proxy>/weights/model.bin`、`<folder-proxy>/org/model/weights/model.bin` 或 `<folder-proxy>/hf/org/model/weights/model.bin` 读取。`--folder-proxy-speed` 支持 `10mb/s`、`512kb/s`、`0` 或 `unlimited`，默认复制速度为 `8mb/s`。来源文件缺失时直接失败，不回退到外网。

内置下载代理可通过命令行 `--proxy`、配置项 `download.proxy` 或环境变量 `MODOMO_DOWNLOAD_PROXY` 设置，优先级为命令行、环境变量、配置文件。当前支持 HTTP(S) 代理 URL。

项目使用 Vitest 统一运行测试：Core 与 CLI 用例在 Node 环境执行，前端用例通过 Browser Mode 在真实 Chromium 中执行。首次运行前安装浏览器运行时：

```bash
pnpm exec playwright install chromium
pnpm run test
```

也可以分别运行 `pnpm run test:core`、`pnpm run test:cli`、`pnpm run test:frontend`，或使用 `pnpm run test:watch` 进入监听模式。

## 配置

Modomo 会从系统用户配置目录读取 `config.json`。配置文件不存在时使用默认值。

未设置 `storage.root` 时，模型数据会放在系统用户数据目录中，例如 Linux 下通常是 `~/.local/share/modomo`。可以用 `modomo config show` 查看当前实际路径。

首次配置可运行交互式向导：

```bash
modomo setup
```

如果所有选项都使用默认行为，配置文件会写成空对象：

```json
{}
```

只有需要覆盖默认行为时才写入对应字段，例如自定义存储目录：

```json
{
  "storage": {
    "root": "/path/to/modomo-data"
  }
}
```

使用 aria2 下载引擎：

```json
{
  "download": {
    "engine": "aria2"
  }
}
```

自定义 Web 监听端口：

```json
{
  "web": {
    "port": 9000
  }
}
```

常用环境变量：

- `MODOMO_STORAGE_ROOT`
- `MODOMO_DOWNLOAD_ENGINE`
- `MODOMO_ARIA2_HOST`
- `MODOMO_ARIA2_PORT`
- `MODOMO_ARIA2_SECRET`
- `MODOMO_WEB_HOST`
- `MODOMO_WEB_PORT`
- `MODOMO_LANG`

也可以用全局 `--config` 指定配置文件或配置目录：

```bash
modomo --config /path/to/config.json config show
modomo --config /path/to/config-dir web
```

配置优先级为：内置默认值 < 用户配置文件 < 环境变量。CLI 全局 `--config` 只用于选择配置文件或配置目录，不覆盖单个配置项。

查看当前配置文件路径、是否存在以及解析后的配置：

```bash
modomo config show
```

输出 JSON：

```bash
modomo config show --json
```

## 当前状态

- `@modomo/cli` 和 `@modomo/core` 处于 `0.1.x` 测试版本阶段。
- `modomo info`、`modomo web`、模型解析和 builtin 下载能力已可用。
- 下载队列、完整链接管理、Web UI 本地模型库浏览等能力仍在迭代中。

## 参与开发

开发、构建、发版和设计文档维护说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
