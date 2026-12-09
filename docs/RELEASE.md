# 0.1.1 发布与验收边界

## 要上传的资产

- `dist/dsh-upstream-auto-continue-0.1.1.tgz`：npm 格式原生 DSH bundle（不是仓库源码压缩包）。
- `dist/dsh-upstream-auto-continue-0.1.1.tgz.sha256`：下载完整性校验。

0.1.0 的 `apply()` 返回普通对象，Cordis 会以 `Invalid effect` 拒绝挂载；0.1.1 修复该问题，并移除自定义插件页签，配置只出现在 DSH 原生「插件」详情页。

## 构建者步骤

```text
node scripts/build.mjs
node --test "test/**/*.test.js"
node scripts/verify-package.mjs --release
```

脚本通过当前 Node 旁的 npm-cli.js 执行，不通过 shell 拼接路径。npm pack 不执行 lifecycle scripts；安装使用 --offline、--ignore-scripts、--legacy-peer-deps，仅安装插件 payload。DSH 自己提供 SDK peer；本项目真实 SDK 能力另行核验。

资产不可覆盖是同版本发布原则；新版本使用新的文件名和 tag。发布前确认 `dist/` 里只保留当前版本的 tarball、SHA-256 与验证报告，旧候选目录不应再上传。

## 恢复支持范围：方案 B

当前只支持可证明安全的 named group：affinity 关闭，或缺省且可证明没有额外组选路行为；组内为静态 API provider，具有显式 models，当前调用可见模型目录与配置快照足以构成完整次序。

IR 为该次恢复建立**一次性内存顺序**，将本次实际坏模型置于末位，选择该完整次序中首个不同的明确模型，作为唯一一次「继续」请求的目标。该恢复路由必须验证原组、同会话、有效 ACK、配置快照与一次性 resume-id。

**不支持** auto group、显式 turn、动态插件账户组、复杂组限制、受限/不完整目录或未知组选路语义；这些情况拒绝自动继续，不猜测或降级放行。

不会修改 providers、停用账户或持久化更改原组；不声称该一次性路由等价于运行时整个组的完整 failover，也不保证目标模型本次一定成功。只有精确回执与有效置后 ACK 通过才能发「继续」，连通灯不是授权。

## 已验证与未验证

本地测试包括原生事件/状态机、真实 loopback HTTP BridgeClient、错误/过期/身份错配、人工输入与 ACK 等待取消、并发 scope 隔离、一次性 resume-id、真实 SDK 标记及消息构造能力、客户端模块注册、离线 tarball 安装导入、真实 Cordis 宿主挂载。

Host/Agent 由受控替身驱动；客户端注册通过离线模块加载检查。**不等同于真实 DSH GUI 安装或真实模型恢复验收。** 本子任务禁止向真实会话发消息、安装运行中 DSH、修改 IR、提交或推送；这些工作不在上述证据范围。

## lead 集成检查表

- IR info inline token + origin URL，DSH 唯一 provider baseURL=info.url+/v1。
- health/config/heartbeat/test/receipt/defer 均 Bearer；IR 剥离所有私有 header 与 marker/receipt。
- challenge 回显本次 IR 发出的 challenge；connected 不可覆盖明确 roundtrip=false。
- receipt 内 expiresAt、实际模型、terminal/eligible；defer 五字段与 applied ACK 四身份、revision/until。
- 恢复 proxy 同会话、原 group、有效 ACK until、一次性 resume-id，不能返回已坏模型。
- 真实 GUI 装包、默认关闭和手动配置提示，以及启用/关闭/停止/切换会话运行验收由 lead 安排。
