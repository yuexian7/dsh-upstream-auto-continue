# 0.1.0 发布与验收边界

## 要上传的资产

- `dist/dsh-upstream-auto-continue-0.1.0.tgz`：npm 格式原生 DSH bundle（不是仓库源码压缩包）。
- `dist/dsh-upstream-auto-continue-0.1.0.tgz.sha256`：下载完整性校验。
- 可选 `dist/verification.json`：包大小、SHA-256、离线安装结果；不含 token 或会话正文。

Release 标记由 lead 确定；不要猜测仓库 owner 或尚不存在的资产 URL。安装 URL 应指向发布资产并以 .tgz 结尾。

## 构建者步骤

```text
node scripts/build.mjs
node --test "test/**/*.test.js"
node scripts/verify-package.mjs --release
```

脚本通过当前 Node 旁的 npm-cli.js 执行，不通过 shell 拼接路径。npm pack 不执行 lifecycle scripts；安装使用 --offline、--ignore-scripts、--legacy-peer-deps，仅安装插件 payload。DSH 自己提供 SDK peer；本项目真实 SDK 能力另行核验。

资产不可覆盖。已有 dist 同版本资产时先停下来确认版本/来源，不自动删除或重建覆盖。最终方案 B 候选保存在 `dist/release-b/`，其同名资产取代旧包作为本次上传候选；旧 dist 资产留作恢复记录。

```text
node scripts/verify-package.mjs --release --release-dir=dist/release-b
```

## 恢复支持范围：方案 B

当前只支持可证明安全的 named group：affinity 关闭，或缺省且可证明没有额外组选路行为；组内为静态 API provider，具有显式 models，当前调用可见模型目录与配置快照足以构成完整次序。

IR 为该次恢复建立**一次性内存顺序**，将本次实际坏模型置于末位，选择该完整次序中首个不同的明确模型，作为唯一一次「继续」请求的目标。该恢复路由必须验证原组、同会话、有效 ACK、配置快照与一次性 resume-id。

**不支持** auto group、显式 turn、动态插件账户组、复杂组限制、受限/不完整目录或未知组选路语义；这些情况拒绝自动继续，不猜测或降级放行。

不会修改 providers、停用账户或持久化更改原组；不声称该一次性路由等价于运行时整个组的完整 failover，也不保证目标模型本次一定成功。只有精确回执与有效置后 ACK 通过才能发「继续」，连通灯不是授权。

## 已验证与未验证

本地测试包括原生事件/状态机、真实 loopback HTTP BridgeClient、错误/过期/身份错配、人工输入与 ACK 等待取消、并发 scope 隔离、一次性 resume-id、真实 SDK 标记及消息构造能力、客户端模块注册、离线 tarball 安装导入。

lead 已报告跨插件 `test-bridge-cross` 使用真实 BridgeClient/ContinueEngine 模块与 HTTP 对端通过：discovery、双向精确 challenge、receipt/defer、同会话续一次、一次性目标路由、providers 字节不变与配置变更拒绝。该证据由 lead 执行与维护，本项目本地测试未替代或重复其跨项目测试。

Host/Agent 由受控替身驱动；客户端注册通过离线模块加载检查。**不等同于真实 DSH GUI 安装或真实模型恢复验收。** 本子任务禁止向真实会话发消息、安装运行中 DSH、修改 IR、提交或推送；这些工作不在上述证据范围。

## lead 集成检查表

- IR info inline token + origin URL，DSH 唯一 provider baseURL=info.url+/v1。
- health/config/heartbeat/test/receipt/defer 均 Bearer；IR 剥离所有私有 header 与 marker/receipt。
- challenge 回显本次 IR 发出的 challenge；connected 不可覆盖明确 roundtrip=false。
- receipt 内 expiresAt、实际模型、terminal/eligible；defer 五字段与 applied ACK 四身份、revision/until。
- 恢复 proxy 同会话、原 group、有效 ACK until、一次性 resume-id，不能返回已坏模型。
- 真实 GUI 装包、默认关闭和手动配置提示，以及启用/关闭/停止/切换会话运行验收由 lead 安排。
