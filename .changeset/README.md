# Changesets

本目录用于保存待发布变更说明。

常用流程：

1. 开发功能或修复后运行 `pnpm changeset`，选择受影响的包和版本级别。
2. 发布前运行 `pnpm version-packages`，由 Changesets 更新包版本与 changelog。
3. 确认构建通过后运行 `pnpm release` 发布公开包。

当前发布包为 `@modomo/core` 与 `@modomo/cli`，`@modomo/frontend` 是 private 包，不参与发布。
