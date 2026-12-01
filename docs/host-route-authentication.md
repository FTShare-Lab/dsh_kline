# DSH 浏览器入口认证

`/dsh-kline` 的所有 HTTP 路由共享宿主准入校验。认证在读取请求体、图表快照、凭据定位或转发后端之前执行；诊断、静态资源、行情、配置、自选股、图表上下文和工作台接口都受保护。

## 兼容方式

插件注入 DSH 的 `connection` 服务，不创建另一套浏览器令牌或登录状态：

- 新宿主的 `connection.authentication` 通过可选依赖作用域接入，声明调用认证服务所需权限，作用域撤回后恢复为拒绝；旧宿主无需提供该服务。
- 新宿主提供 `connection.admit(request)` 时，使用其 Host／Origin／凭据判断，并仅允许活动的 `owner` 身份。已认证的共享查看者不能访问本机所有者的配置和图表状态。
- 旧宿主提供 `connection.requestRejection(request)` 时，复用其来源检查和浏览器会话 Cookie 验证。只有明确返回 `undefined` 才允许请求。
- 认证服务缺失、抛出异常、返回格式不符或失效时拒绝访问；不会在新版认证失败后降级到旧版路径，更不会退回匿名访问。

认证拒绝保留宿主的 401／403；认证服务不可用或异常返回 503。响应不包含凭据或内部异常细节。`HEAD` 拒绝不发送正文。插件仍保留 Python 后端的独立实例令牌，两层凭据不能相互替代。

DSH 启动 URL 的 `token` 仅用于在宿主根页面交换登录 Cookie，不接受把该参数拼到插件 API URL 来绕过登录。浏览器正常同源请求自动使用宿主 Cookie，无需另填 API Key。FTShare Key 继续只用于金融数据服务鉴权。

## 验证

针对性测试覆盖现代与旧版准入协议、异常与错误类型、共享查看者、失效身份、全部路由的拒绝、后端零转发，以及正常所有者访问。安装验收使用真实 DSH：先确认未登录请求被拒绝，再通过真实启动 URL 取得 Cookie；检查已认证的诊断、资源和数据请求可用，并检查即使带有有效 Cookie 的跨站请求仍被拒绝。

实际验证过的宿主版本及跨平台结果见对应版本的发布验收。未提供上述认证接口的宿主不受支持，插件不会为继续运行而放开入口。此保护适用于 DSH HTTP 入口；Codex 的 MCP App 和 CLI 继续使用各自的宿主传输，未添加 DSH Cookie 依赖。

## 官方参考

- [DSH Connection](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/connection/README.zh.md)
- [新版 admit 与来源校验](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/connection/src/rpc-host.ts)
