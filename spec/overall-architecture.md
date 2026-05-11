# 整体架构设计

## 目标

`modomo` 目标是统一管理多来源模型（如 Civitai、HuggingFace），并将模型文件按不同平台（如 SD WebUI、ComfyUI）进行组织和链接。

## 分层

当前项目采用以下逻辑分层：

- 应用入口：`cli` / `frontend` / `web`（本地 HTTP 服务，见 `spec/web-server-design.md`）
- `hub` / `linker`
- `storage` / `downloader`
- `fs`

可理解为：

- 应用入口：`modomo` CLI 与 `modomo web`（本地服务 + 浏览器 UI），负责把用户交互映射到 core 能力；本地服务见 `spec/web-server-design.md`，浏览器端见 `spec/frontend-design.md`。
- `hub`：对不同模型来源平台的抽象与接入；解析 URL/ID、生成下载计划等见 `spec/model-resolve-design.md`。
- `linker`：将模型落地到目标平台目录的链接策略（详见 `spec/link-design.md`）。
- `storage` / `downloader`：模型元信息与文件下载、缓存、版本管理（下载细节见 `spec/downloader-design.md`）。
- `fs`：底层文件系统结构与读写封装。

## 领域模型

当前文档中涉及的核心概念：

- `FSFile`
- `HubFile`
- `ModelFile`（抽象结构）

关系约定（来自现有说明）：

- `ModelFile` 可包含 `HubFile` 作为子节点。

## Provider 与目标平台

已提及的 provider/hub：

- `civitai`
- `huggingface`（CLI 可接受 `hf` 作为输入别名；存储目录使用完整名称 `huggingface`）

已提及的应用入口：

- CLI：`modomo download`、`modomo link`、`modomo list`、`modomo web`
- Web：本地 HTTP 服务（`modomo web`），提供 API/事件流并托管前端静态资源（`spec/web-server-design.md`）
- Frontend：浏览器 UI，调用上述本地 API（`spec/frontend-design.md`）

已提及的链接目标：

- `sdwebui`（CLI / prelude 中常与 `webui` 对应）
- `comfyui`（常与 `comfy` 对应）
- **LM Studio**（桌面本地 LLM；CLI / prelude 平台标识为 `lmstudio`，口语中常称 LLM Studio）
- 其他后续平台

## 数据目录结构约定

来自现有 README 的结构约定：

- `(hub)/`
  - `.modomo/`
    - `info.json`
    - `[cache.json]`
  - `(version)/`
    - `.modomo/`
      - `images/`
      - `info.json`
      - `[cache.json]`
      - `extra/`
    - `(...files)`
- `prelude/`
  - `(platform)/`
    - `(...files)`

说明：

- `info.json` 用于保存模型/版本相关元信息。
- `cache.json` 为可选缓存文件，用于减少重复请求。
- `extra/` 下可保存文件级附加配置（例如模型类型、关联文件等）。
