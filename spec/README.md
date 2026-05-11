# 设计文档索引

本目录用于存放项目的整体与功能设计文档。

## 文档列表

- `spec/overall-architecture.md`：整体架构、分层与领域模型说明。
- `spec/core-design.md`：`@modomo/core` 核心设计与职责边界。
- `spec/model-resolve-design.md`：HF/Civitai 地址解析、模型元数据与下载文件规划。
- `spec/downloader-design.md`：下载能力（直连断点续传、进度、aria2 RPC）。
- `spec/config-design.md`：用户配置文件路径、字段、优先级与环境变量。
- `spec/link-design.md`：模型链接（多软件布局、软链/硬链、CLI 约定）。
- `spec/cli-design.md`：`@modomo/cli` 命令设计与交互约定。
- `spec/frontend-design.md`：`@modomo/frontend` 浏览器 UI 职责与一期能力范围。
- `spec/web-server-design.md`：`modomo web` 本地 HTTP 服务（API、事件流、安全与任务模型）。

## 维护约定

- 涉及整体方案或跨包协作的设计变更，必须同步更新对应文档。
- 新增重要模块时，请在本索引补充入口，并创建独立设计文档。
- 任何功能变更后，都要检查 `spec/` 与实际代码是否一致；若不一致，需在同次变更中完成修正。
