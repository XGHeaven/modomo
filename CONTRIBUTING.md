# Contributing

本文档面向参与 Modomo 开发的贡献者，说明仓库结构、开发命令、发版流程和文档维护约定。

## 仓库结构

本仓库是 pnpm workspace monorepo：

| 路径 | 包名 | 说明 |
|------|------|------|
| `packages/core` | `@modomo/core` | 核心库，包含模型来源抽象、配置、下载、存储、链接等领域能力 |
| `packages/cli` | `@modomo/cli` | 命令行入口，提供 `modomo` 命令 |
| `apps/frontend` | `@modomo/frontend` | 本地 Web UI 静态前端，目前为 private 包 |
| `spec` | - | 架构与功能设计文档 |

## 环境准备

安装依赖：

```bash
pnpm install
```

本仓库使用 TypeScript，根目录 `tsconfig.json` 通过 project references 关联 core 与 cli。

## 构建

构建核心包：

```bash
pnpm --filter @modomo/core run build
```

构建 CLI：

```bash
pnpm --filter @modomo/cli run build
```

构建前端静态资源：

```bash
pnpm --filter @modomo/frontend run build
```

前端 `build` 只负责生成 Vite 静态产物，不执行 TypeScript 类型检查。类型检查使用单独命令：

```bash
pnpm --filter @modomo/frontend run typecheck
```

本地调试 Web UI：

```bash
pnpm --filter @modomo/cli run build
node packages/cli/dist/index.js web
pnpm --filter @modomo/frontend run dev
```

开发服务器默认监听 `0.0.0.0:5173`，并把 `/api/*` 代理到 `http://127.0.0.1:7862`。如果 `modomo web` 使用了其他端口，可通过环境变量指定后端地址：

```bash
MODOMO_WEB_BACKEND=http://127.0.0.1:9000 pnpm --filter @modomo/frontend run dev
```

发布构建时方向相反：根目录 `pnpm run build` 会先构建 `apps/frontend/dist`，再执行 `@modomo/cli` 的 `build:frontend-assets` 脚本复制到 `packages/cli/assets/frontend`。安装后的 `modomo web` 会从 CLI 包内读取这份静态资源。

构建整个 workspace：

```bash
pnpm run build
```

类型检查：

```bash
pnpm run typecheck
```

## 测试

测试统一由 Vitest projects 编排：`packages/core` 在 Node 环境运行，`apps/frontend` 使用 Playwright 驱动 Vitest Browser Mode。首次运行浏览器测试需要安装 Chromium：

```bash
pnpm exec playwright install chromium
```

运行全部或单个项目：

```bash
pnpm run test
pnpm run test:core
pnpm run test:frontend
pnpm run test:watch
```

当前前端请求面较小，浏览器测试使用测试内 fetch 与 EventSource 驱动器，没有引入 MSW；当接口场景显著增多或需要在多个测试层复用网络契约时再评估引入。

CI 会在 PR 与 release workflow 中分别执行 `test`、`typecheck`、`lint` 和 `build`。发布构建仍由根目录 `pnpm run build` 负责生成前端产物并复制到 CLI 包。

Lint：

```bash
pnpm run lint
```

## 发版

项目使用 Changesets 管理版本与发布。

开发变更后添加 changeset：

```bash
pnpm changeset
```

发布前应用版本变更：

```bash
pnpm version-packages
```

构建并发布公开包：

```bash
pnpm release
```

当前参与发布的包是 `@modomo/core` 和 `@modomo/cli`。`@modomo/frontend` 是 private 包，不会发布到 npm。

主分支已配置 GitHub Actions release workflow：

- push 到 `main` 后运行构建，并由 Changesets 创建 Version PR。
- Version PR 合并后执行 `pnpm release` 发布到 npm。
- 仓库需要配置 `NPM_TOKEN` secret；`GITHUB_TOKEN` 使用 GitHub Actions 默认 token。

## 设计文档

设计文档统一放在 `spec/` 目录，入口见 `spec/README.md`。当前主要文档包括：

- `spec/overall-architecture.md`：整体架构与分层
- `spec/core-design.md`：核心库职责
- `spec/model-resolve-design.md`：模型地址解析与文件规划
- `spec/downloader-design.md`：下载后端与进度
- `spec/config-design.md`：用户配置
- `spec/link-design.md`：模型链接
- `spec/cli-design.md`：CLI 命令设计
- `spec/web-server-design.md`：本地 Web 服务
- `spec/frontend-design.md`：浏览器 UI

涉及整体方案或跨包协作的变更时，请同步更新对应设计文档。代码与 `spec/` 描述不一致时，应在同一次变更中修正文档或代码。

## 变更检查

提交前建议至少完成：

1. 对受影响包执行构建。
2. 确认 TypeScript 输出已生成到对应 `dist/` 目录。
3. 若用户可见行为变化，更新 `README.md` 或命令帮助信息。
4. 若涉及功能或架构设计变更，更新 `spec/` 下对应文档。
5. 若变更影响发布包，添加 changeset。
