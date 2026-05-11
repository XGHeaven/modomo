# AGENTS

本文档定义了在本仓库中工作的编码智能体（Agent）应遵循的实践规范。

## 仓库概览

- 本项目是由 `pnpm` workspace 管理的 monorepo。
- 主要包如下：
  - `packages/core`：模型管理核心库（`@modomo/core`）。
  - `packages/cli`：CLI 入口包（`@modomo/cli`，可执行命令为 `modomo`）。
  - `apps/frontend`：前端应用占位包（当前尚未完整配置）。
- 主要开发语言为 TypeScript。

## Workspace 布局

- 根目录 workspace 配置文件为 `pnpm-workspace.yaml`，包含：
  - `packages/*`
  - `apps/*`
- 根目录 `tsconfig.json` 通过 project references 关联：
  - `packages/core`
  - `packages/cli`

## 设计文档位置约定

- 整体设计、架构方案、关键技术决策文档统一放在 `spec/` 目录下。
- 新增全局设计文档时，优先创建在 `spec/`，而不是散落在根目录或各子包目录。
- 如果功能实现涉及整体方案变更，请同步更新 `spec/` 下对应文档。
- 当代码与 `spec/` 描述不一致时，必须在同一次任务中修正文档或代码，确保两者一致。
- 设计文档入口见 `spec/README.md`。

## 工具链与构建

- 包管理器：`pnpm`（优先使用 workspace 感知命令）。
- TypeScript 构建命令：
  - Core：`pnpm --filter @modomo/core run build`
  - CLI：`pnpm --filter @modomo/cli run build`
- 根目录当前没有统一 scripts；请通过 `--filter` 运行包级脚本。
- 仓库已包含 `oxlint` 依赖，但目前没有统一启用的 lint 脚本或配置。
- 目前未配置正式测试框架。

## Agent 编码约定

- 变更应保持最小化，并严格聚焦用户请求。
- 优先保证与 TypeScript 严格模式兼容（仓库启用了严格 TS 配置）。
- 保持现有模块配置不被破坏：
  - `packages/core` 使用 `module: CommonJS`
  - `packages/cli` 使用 `module: NodeNext`
- 除非任务明确需要，不要引入新依赖。
- 如果新增脚本（build/lint/test），命名应遵循常规且便于 workspace 使用。

## 变更安全检查清单

在任务结束前，Agent 应执行以下检查：

1. 对受影响包执行构建：`pnpm --filter ... run build`
2. 确认 TypeScript 输出已按预期生成到各包的 `dist/` 目录
3. 避免对未涉及包进行无关重构
4. 若行为有变化，更新文档（`README.md` 或命令帮助信息）
5. 若涉及功能/架构设计变更，更新 `spec/` 下对应文档

## 当前已知缺口

- 尚未配置 CI workflow
- 尚未配置统一测试框架
- 尚未提供根目录统一 build/lint/test scripts

如果后续引入上述能力，请在 `README.md` 中补充决策背景与使用方式。
