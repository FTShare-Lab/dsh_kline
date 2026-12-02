# 开发与验收

仓库固定使用两条长期分支：`test` 用于开发和验收，`main` 用于稳定代码和正式版本。常规任务复用现有目录与 `test`，无需新建任务分支或工作区。

1. 开始前检查工作目录，获取远端更新，并在 `test` 上使用快进更新；保留尚未提交的工作，不自动重置。
2. 在 `test` 完成改动。README 和插件文件修改后运行 `pnpm sync:codex-marketplace`，提交对应公开副本。
3. 运行适当检查。行为或依赖变更须通过 `pnpm test`、`pnpm build:sidebar`、发行包和真实宿主安装验收。推送 `test` 后等待 GitHub Actions 验收。
4. 创建或更新同一个 `test` → `main` PR。检查通过后使用 **Create a merge commit** 合入；不要 squash/rebase，也不要删除 `test`。
5. 获取合并后的 `main`，将本地及远端 `test` 快进到它，让两条分支回到同一基线。若出现非快进更新，先核对并发修改，不强推覆盖。

正式版本仅在用户要求发布时创建，标签对应的代码必须已合入 `main`。发布 npm 使用 `pnpm publish:npm`，继续验证官方源及国内镜像；具体步骤见 [npm 发布说明](docs/npm-release.md)。合并修复本身不会创建新版本。

外部贡献者可通过 fork 提交 PR，不受维护仓库的两分支约定限制。
