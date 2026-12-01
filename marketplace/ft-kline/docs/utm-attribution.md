# 官网入口与渠道统计

图表顶部「FtShare」打开官网；欢迎页和「设置 → FTShare 配置」提供注册／登录。登录后在账号中心获取 API Key，再粘贴到插件并测试连接。官网登录不会自动授权图表取数，本版不接入 OAuth。

## 前往 FtShare

官网与登录链接使用 `utm_source=dsh_kline`、`utm_medium=AI`；`utm_campaign` 按宿主使用 `dsh` 或 `codex`，`utm_content` 区分 `header`、`welcome`、`settings`、`help`、`market_footer`。中英文 README 使用 `readme-zh`、`readme-en`。

这些标签随链接交给官网。插件不上传 Key、行情、对话或安装记录。我们验证链接携带字段，无法从插件端独立确认 FtShare 内部是否完成注册、付费归因；本轮未登录用户账号或修改官方统计后台。

## 插件推广入口

[公开推广页](https://ft-kline-links.zippymarshmallow.chatgpt.site/)与[统计后台](https://ft-kline-links.zippymarshmallow.chatgpt.site/admin)由独立网站承载。后台需要管理员登录；产品字段为 `dsh_kline`，同时保留 `a-share-etf-board` 与 `a-share-vix-board` 的独立统计。历史 `kline` 记录在报表中合并到 `dsh_kline`，不删除旧记录。

当前产品的全部新链接统一使用 `utm_source=dsh_kline`，后台产品字段也为 `dsh_kline`。GitHub README 使用 `utm_medium=github`、`utm_campaign=evergreen`；`utm_content` 以 `readme-` 开头，区分安装入口、徽章和语言。微信、X、插件市场等渠道由 `utm_medium` 区分；官网直达链接保留前述 `AI` medium 与宿主 campaign。

推广后台生成器固定 K-Line 的产品来源，不能改成 GitHub 等渠道名。旧 `utm_source=github`、`wechat` 等链接继续可用，收到请求和读取报表时统一归为 `source=dsh_kline`、`medium=原渠道`；旧数据库计数不重写、不删除。后台按渠道显示，CSV 的 source 字段使用产品标识。ETF、VIX 的独立产品标识与既有归因保持不变。

- 页面访问、点击、复制和直接入口跳转分别记录，不能合计为独立用户或安装量。
- 页面上的一次出站点击使用一个短期操作编号；相同编号的并发请求、重试只计一次，另一次点击可以再次计数。
- HEAD、预加载、过期或无效操作编号不计点击；未带操作编号的 K-Line 直接跳转单独计为入口。
- 测试使用 `qa-` 渠道活动标签，默认报表排除，不混入真实推广数据。
- 统计网站出现故障时仍保留跳转；npm 月下载徽章来自 npm，不等于该后台的点击数。

独立推广站通过 Sites 单独部署，运行版本与 npm 插件版本分别管理；旧安装包内的旧链接仍按上述兼容规则处理。

## 全入口校验

K-Line 的官网、注册／登录、申请 Key、API 文档、SDK／MCP 来源说明，以及中英文 README、指南和推广跳转统一携带 `utm_source=dsh_kline`、medium、campaign、content；登录回跳地址也保留这些标签。`verify:ftshare-links` 在构建与打包时检查当前可点击的文档和静态页面链接，测试覆盖 DSH／Codex 动态入口与来源说明。旧版本发行记录保持原样。

UTM 只附加到供人点击的官网和文档链接。行情 API 请求、API 基地址、SDK 下载地址、身份凭据和其他数据商链接保持其原有协议，不把推广参数混入取数请求。官网对注册与付费的实际归因仍须在官方后台核实。
