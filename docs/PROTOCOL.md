# 本机 DSH ↔ IR 协议 v1（0.1.1）

本文件是本插件与 Magpie IR 伴随服务的唯一约定。任何一侧未按此实现时，本插件一律**不继续**。

## 1. 能力边界（已核实，非设计选择）

| 需求 | 官方 SDK 事实 | 结论 |
| --- | --- | --- |
| 给单次请求加唯一标记 | `llm-pi-ai/request-headers` 同步 waterfall（`dsh-llm-pi-ai/src/index.ts:99-114,242`） | 只能加 **header** |
| 改请求正文 metadata | `llm/stream` 的 `GenerateOptions` 被 `markAgentLoopRequest` 深冻结 | **不可能**，不要尝试 |
| 读响应回执 | 适配器只消费规范 `StreamChunk`，无自定义回执通道 | 必须由 IR 代理剥离回执并另存 |

因此：DSH 侧只负责**发 header**，IR 侧代理负责**把 header 变成可查回执**，DSH 再经本机 HTTP 查询。不存在"DSH 直接读响应 body"的路径。

## 2. 发现与鉴权

- 0.2.2 发现顺序：手动 `infoFile`（绝对文件路径，指定后失败不回退）→ 未指定时直接读取当前用户 `~/.config/magpie/ir-bridge.json`。已安装 IR 将地址与令牌发布到此文件，不需要配置开发工作区或安装目录；旧 irWorkspace 不再参与发现。底层 discoverBridge(workspace) 导出仅为兼容离线集成保留，宿主不传工作区。
- 信息文件：`{ v: 1, url: "http://127.0.0.1:34679", token: "<64 位小写 hex>", pid, version }`
- 只接受 `http://127.0.0.1:<port>`（无路径、无查询、非 https）。
- 所有桥接请求（包括 `GET /v1/health`）携带 `Authorization: Bearer <token>`。
- token 只在 Host 内存中使用，不写日志、不下发浏览器、不写入状态文件。

## 3. 请求方向（DSH → IR）

Provider 的 baseURL 必须**恰好**是 `<info.url>/v1`（协议/主机/端口/路径逐段相等），否则不加任何私有头。
每次推理调用（仅主回合：非 `purpose`、`sessionId` 存在、确为 agent-loop 组装）新增：

| Header | 内容 |
| --- | --- |
| `x-ir-bridge-request-id` | 128 位随机数，32 位小写 hex，**每次尝试唯一** |
| `x-ir-bridge-session-id` | DSH 会话 id |
| `x-ir-bridge-token` | 上述 token（IR 代理必须剥离，绝不转发上游） |

IR loopback 代理读取 header，将身份注入发往本机 Magpie 的 `metadata.__irBridge`。IR 请求钩子在本机捕获并在任何外部上游调用前删除 marker；返回 receipt 由 loopback 代理剥离。普通请求保持原模型选择；仅验证有效 resume-id 的恢复请求可按确认过的原 group 改道。

## 4. 回执方向（IR → DSH）

`GET /v1/receipt?requestId=<32hex>` →

```json
{ "ok": true, "receipt": null }
```
或
```json
{ "ok": true, "receipt": { "requestId": "...", "sessionId": "...", "source": "message|content",
  "eligible": true, "terminal": true, "provider": "magpie-route", "model": "真实模型 id",
  "reason": "status:502", "status": 502, "expiresAt": 1760000000000 } }
```

DSH 校验（全部满足才继续）：
1. `receipt.requestId` === 本次尝试的 requestId，`receipt.sessionId` === 当前会话；
2. `terminal === true` 且 `eligible === true`；
3. `provider`/`model` 非空且长度 ≤ 200；
4. `expiresAt` 为未来时间；`status` 为 100–599；
5. 该尝试在 DSH 日志中确实提交了 `assistant/attempt` 或 `assistant/message`，对应 assistant-stream end.outcome 为 committed（未提交则视为未知）；
6. 普通 `completed` 回合只接受 `source === "content"` 的回执；`source === "message"` 只用于异常回合。

`POST /v1/defer` 请求体：`{ requestId, sessionId, provider, model, source }`。本插件不回传 reason 文本或响应正文。
应答必须回显同一身份：

```json
{ "ok": true, "applied": true, "requestId": "...", "sessionId": "...", "provider": "...",
  "model": "...", "revision": "非空", "until": 1760000000000 }
```

`applied !== true`、身份不一致、`until` 过期、`revision` 为空 → 一律不继续。
`replay: true` 的幂等应答只有在身份与 `until` 均有效时才被接受。

## 5. 继续与恢复

确认后，向**同一会话**投递一条 `user` 消息，正文固定为「继续」，source 为 `upstream-auto-continue`（不携带任何上下文）。
该消息引发的**唯一一次**推理调用额外带 `x-ir-bridge-resume-id: <原异常 requestId>`；下一次调用不再携带。
IR 只有验证该 resume-id 对应的原 ACK（until 有效）、会话、原 group 和当前配置快照后，才可将该次恢复请求改道到方案 B 的唯一明确目标。

### 恢复支持范围：方案 B

当前只支持可证明安全的 named group：affinity 关闭，或缺省且可证明没有额外组选路行为；组内为静态 API provider，具有显式 models，当前调用可见模型目录与配置快照足以构成完整次序。

IR 为该次恢复建立**一次性内存顺序**，将本次实际坏模型置于末位，选择该完整次序中首个不同的明确模型，作为唯一一次「继续」请求的目标。该恢复路由必须验证原组、同会话、有效 ACK、配置快照与一次性 resume-id。

**不支持** auto group、显式 turn、动态插件账户组、复杂组限制、受限/不完整目录或未知组选路语义；这些情况拒绝自动继续，不猜测或降级放行。

不会修改 providers、停用账户或持久化更改原组；不声称该一次性路由等价于运行时整个组的完整 failover，也不保证目标模型本次一定成功。只有精确回执与有效置后 ACK 通过才能发「继续」，连通灯不是授权。

## 6. 健康、心跳与连通灯

- `POST /v1/heartbeat` / `POST /v1/test`：`{ peer: "dsh-upstream-auto-continue", version: "0.2.1", echo?: <上次 challenge> }`，≤5 秒一次（15 秒内有效）；返回 `{ ok, protocol: 1, at, config, challenge? }`。
- `GET /v1/health`：`{ ok, name: "magpie-ir-bridge", protocol: 1, version, connected, peer, lastSeen }`。
- `GET /v1/config`：`{ ok, config: { protocol: 1, upstreamMessage: { enabled, statuses, keywords }, upstreamContent: { enabled, limit, keywords }, terminalKeywords: [] } }`。
- 灯：DSH→IR 看最近 15 秒握手；IR→DSH 看最多 120 秒前的真实 `proofAt`（旧 health 可用 `verifiedAt` 或新鲜的显式 `roundtrip: true`）。`connected` 本身不是回显凭据；**灯绿不代表本次模型已置后**，只有第 4、5 节的回执与 ACK 才构成授权。
- DSH 显式测试：保留测试前的健康快照，回显 `/v1/test` 响应的全新 challenge，随后再读 health，仅其 `verifiedChallenges` 或 `acknowledgedChallenge` 包含该 challenge 才算本次成功。不会把旧 proofAt 当成本次成功。
- 新版 health 可提供 `linkTest: {from,phase,at,verifiedAt}`，仅显式测试更新。DSH 只采纳允许的发起方、阶段和时间戳；旧 IR 不提供时显示本机测试记录，不虚构远端结果。质询值和原始 health 不送到浏览器。

## 7. 跨项目客户端接口

包 exports 提供 `dsh-upstream-auto-continue/bridge`、`/engine`、`/protocol`。未安装时可按绝对路径 file URL 导入对应 lib 文件。

```js
import { BridgeClient, discoverBridge, validateReceipt, validateAck } from 'dsh-upstream-auto-continue/bridge'
const connection = await discoverBridge(workspace, { infoFile, homeDir })
const client = new BridgeClient(connection, { timeoutMs: 4000, signal })
await client.heartbeat()
await client.test()
await client.heartbeat() // 自动 echo 上次 challenge
const health = await client.health()
const config = await client.config()
const envelope = await client.receipt(requestId, signal)
const proof = validateReceipt(envelope, { requestId, sessionId }, Date.now())
if (proof.ok) {
  const ack = await client.defer(proof.receipt, signal)
  const accepted = validateAck(ack, proof.receipt, Date.now())
}
```

BridgeClient 可注入 fetch；应答上限 64KiB，超时/非成功 HTTP/坏 JSON/ok!=true 均拒绝，禁止重定向。defer 不回传 reason 或正文；ACK 验证不是自动发送接口。ContinueEngine 的 ctx/SDK 必须提供真实事件契约或受控替身；只有其完整门禁负责 followup。

## 8. 安全默认

默认关闭；不修改 DSH/IR 任何配置，只提供复制地址与手动步骤；不发送提示词、密钥、响应正文；日志只含 id/模型/状态/耗时。
