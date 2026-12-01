# npm 发布与安装

包名：`@ftshare-lab/dsh-kline@0.6.15`，公共 npm registry，公开访问。

npm 安装包与 DSH GitHub 发行资产使用同一份已验证的 TGZ，避免发布时重新取到不同内容。统一使用仓库中的 `publish:npm` 命令：官方发布成功后自动同步国内镜像并验证下载；不能把 npm 上传成功单独当作发布验收通过。上传需在跨平台 CI、发行资产核对及 npm 登录验证后执行。

## 发布前

`package.json.description` 是独立维护的 npm 简介，使用完整的英文短句且不超过 255 字符；`docs/market-listing.json` 保留市场的中英文完整简介，两者不要求相同。关键词继续由 `package.json.keywords` 维护。`verify:package`、`pack:release` 与 `verify:market-search` 会拒绝过长、空白或多行 npm 简介；不要截取长文的前 255 字符来凑长度。修改简介在下次获准发布的新 npm 版本中生效，不重发或改写已发布版本。

1. 推送候选分支（`test` 或 `codex/*`），等待九组跨平台 CI 全部通过，完成 DSH/Codex 桌面验收，再合并 `main`。
2. 创建 `v0.6.15` 标签，等待现有发行流水线生成草稿资产；下载 TGZ/ZIP，校验版本、SHA-256 和内容。
3. 本机使用 `npm login` 登录有 `@ftshare-lab` scope 发布权限的账号；`npm whoami` 核对账号。GitHub 组织权限不等于 npm 组织权限，发布前分别核对。
4. 对准备上传的 TGZ 执行下面的 dry-run。dry-run 只验证打包与命令，不证明 npm 权限或正式上传会成功。

```sh
pnpm publish:npm ./release/dsh-kline-v0.6.15.tgz --dry-run
```

## 获准发布后

对核对过的同一份 TGZ 执行；如 npm 要求身份验证，由维护者完成。版本和校验值从 TGZ 本身读取，不依赖当前工作目录的版本号。下例使用现有版本说明命令格式，发布新版本时换成对应附件。

```sh
pnpm publish:npm ./release/dsh-kline-v0.6.15.tgz
```

该命令会顺序执行：

1. 检查官方源是否已有该准确版本。仅官方返回 404 才上传到 `registry.npmjs.org`；若已有相同附件，跳过上传并继续同步；已有版本内容不一致则停止。
2. 等待官方准确版本和完整版本目录可读，实际下载官方安装包，验证 SHA-512 与本地 TGZ 一致。
3. 向 `registry.npmmirror.com` 创建该版本的同步任务，不同步无关依赖；等待任务成功，分别确认普通 JSON 和 npm 安装器使用的精简版本目录已更新。发布目标是官方 `latest` 时，也要求镜像 `latest` 与之相同。
4. 再读取镜像准确版本，实际下载镜像安装包，验证其 SHA-512 与官方及本地附件一致。全部通过后才输出验收成功。

网络请求每次最多 30 秒，同步与下载总共最多等待 10 分钟。排队、临时 404／限流／服务故障及元数据滞后会重试；镜像明确失败、超时或校验不一致时返回非零退出码。`--dry-run` 仅预演 npm 发布，不触发同步，也不能当作镜像验收。

通过后仍需在全新 DSH profile 验证按包名安装，并复核插件市场目录中的 npm 关联、版本和下载统计。registry 下载校验不能替代插件启动测试。GitHub 安装路径继续保留。

## 官方已上传，镜像验收失败时

保留已有 npm 版本，不重发、不改写同一版本。重新运行发布命令会先核实已有附件并跳过上传；也可以只补做同步和下载校验，不需要 npm 登录：

```sh
pnpm sync:npm-mirror 0.6.15 ./release/dsh-kline-v0.6.15.tgz
```

没有本地发行附件时可省略第二个参数，仍会下载两侧安装包并比对官方 SHA-512，但不会验证与本地 TGZ 的一致性：

```sh
pnpm sync:npm-mirror 0.6.15
```

国内镜像属于第三方服务，本流程不能保证所有地区 CDN 缓存即时失效。若个别用户仍遇到旧缓存，可重新打开市场重试，或临时切换下载地区为 Global。

## 统计口径

市场显示 npm 下载量需市场目录关联本包，发布 npm 本身不会自动改目录。下载包含更新、重复下载和自动构建，不能称为安装人数；本候选未添加用户追踪或安装遥测。

参考：[npm 公开 scope 包](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/)、[npm publish](https://docs.npmjs.com/cli/commands/npm-publish/)、[cnpmcore 同步 API](https://github.com/cnpm/cnpmcore/blob/master/docs/internal-api.md)。
