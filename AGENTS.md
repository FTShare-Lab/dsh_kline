# Repository working rules

- 保持客观、审慎，依据代码和验证结果判断，不盲目接受假设。
- 常规开发、修复和测试使用现有 `test` 分支；`main` 保存验收通过的稳定代码。
- 不为每个任务新建分支或工作区。只有用户明确要求时才创建额外分支或 worktree。
- 通过 `test` → `main` 的 PR 合入，使用 merge commit，不使用 squash/rebase，避免两条长期分支历史分叉。合入后将 `test` 快进到 `main`；保留两条分支。
- 发布标签必须指向已合入 `main` 的提交。创建 Release、发布 npm 和其他对外发布需要用户明确授权；推送测试修复不代表授权发布版本。
- README、运行代码或插件元数据变更后，运行 `pnpm sync:codex-marketplace` 并提交生成的副本，随后运行 `pnpm verify:codex-marketplace`。
- 按改动运行适当检查；行为或依赖变更运行 `pnpm test`、构建及安装验收，等待相关 CI 通过后再合入 `main`。
- 所有 K-Line 推广 FTShare 的入口保留 UTM，`utm_source` 统一为 `dsh_kline`。
- 不提交或输出凭据、令牌、私有配置和用户数据。

操作步骤见 [CONTRIBUTING.md](CONTRIBUTING.md)。
