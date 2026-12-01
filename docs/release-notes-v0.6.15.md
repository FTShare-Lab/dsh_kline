# v0.6.15 · DSH 宿主认证与旧版兼容

- 为全部 `/dsh-kline` HTTP 路由接入 DSH 的宿主认证；未登录和跨站请求在读取数据或执行操作前被拒绝，诊断、静态资源、配置、自选股和绘图接口使用同一入口保护。
- 兼容旧宿主的 `connection.requestRejection`，同时支持新宿主的 `connection.admit`；新版只允许活动的所有者身份。认证服务不可用或异常时拒绝访问，认证失败不会降级为匿名通道。
- 浏览器继续使用 DSH 自己的登录 Cookie，无需新增插件令牌或重新配置 FTShare Key；保留独立的 Python 后端实例鉴权。Codex App／CLI 不引入 DSH 登录依赖。
- 透传已有 `DSH_KLINE_STATE_DIR` 状态目录配置，使宿主自定义状态目录生效，并保证自选股写入验收使用隔离目录。
- 完善全新安装验收：真实宿主登录交换、正常资源与数据访问、无认证及跨站请求拒绝。包含普通安装和嵌套 bundle 安装。
- 包含已合并的市场检索文案、npm 关键词和原 FTShare 品牌图标整理；npm 与 GitHub 使用同一份已校验安装包，并同步验证国内镜像。现有 UTM 入口保持不变。

宿主兼容范围与具体结果见[发布验收](release-acceptance-v0.6.15.md)，认证机制见[说明](host-route-authentication.md)。FTShare 新闻接口的上游故障与本次宿主访问控制修复分别处理。
