# 上游异常自动继续 · 0.2.0

原生 DSH 插件，包名 `dsh-upstream-auto-continue`。只在本机 IR 确认**本次请求的实际具体模型已置后**后，向原空闲会话发送一条「继续」。

- 默认关闭；不修改 DSH 模型配置，不安装 IR 或其他插件。
- 人为停止、权限/认证、工具回合、普通正常消息不续。
- 每会话连续最多 3 次，间隔至少 5 秒，每分钟最多 6 次；同一回合最多一次。
- 请求/回执/ACK 必须精确关联；连通灯绿不等于模型已置后。
- 不发送会话上下文，恢复消息正文固定为「继续」。

## 0.2.0 的改动

- 版本号只写一处：`lib/bridge.js` 的 `VERSION`。以前心跳和测试各写死一次，会漂移。
- 配置页「测试双向连通」以前点了像没反应：5 秒轮询会无条件把动作刚写下的错误清掉。
  现在轮询在有动作在进行时避让，动作结束后直接显示「测试通过」或具体原因。
- 连通灯以前只认 15 秒内的往返回显，DSH 心跳一慢就闪一下。现在读 IR 健康接口的
  `proofAt`（最后一次真实回显时间）：**任一侧测试成功，两端都记 2 分钟**。
  灯只用于展示，不构成续发授权；续发仍然要请求/回执/ACK 精确关联。

## 安装 GitHub Release 资产

需要 DSH **0.2.2-rc.5** 与 Node **24.9.0 或以上**，以及支持本协议的本机 Magpie IR 对端。更高 DSH 版本尚未实机验收。

1. 从发布方 GitHub Release 的 **Assets** 下载 `dsh-upstream-auto-continue-0.2.0.tgz`，不是自动生成的 Source code 压缩包。
2. 可下载同名 `.tgz.sha256` 核对 SHA-256。Windows PowerShell 示例：

   ```powershell
   Get-FileHash -Algorithm SHA256 "C:\Downloads\dsh-upstream-auto-continue-0.2.0.tgz"
   ```

3. 在 DSH「插件」安装入口填入下载文件的**绝对路径**；也可填发布资产的完整 HTTPS 下载 URL（以 `.tgz` 结尾）。该安装是用户手动操作，插件不会自行安装。
4. bundle 加载后，在 DSH 的「插件」页打开本插件，配置区就在该插件的原生详情页内；确认发现配置，先测试双向连通，再明确勾选启用。

本地/HTTPS tarball 的安装规格已对照当前 DSH 官方 `dsh-plugin-manager/src/install-spec.ts` 核实；此次开发没有安装到正在运行的 DSH。

## 本机连接配置

- 可选手填 bridge info 文件的绝对路径。指定后读取失败不会回退。
- 未指定文件时先读 IR 工作区 `.ir-bridge-info.json`；仅文件不存在时回退 `~/.config/magpie/ir-bridge.json`。无效内容/权限错误保持断连。
- 默认 IR 工作区：`D:/WorkSpace/magpie插件/IR`。
- info：`{v:1,url:"http://127.0.0.1:34679",token:"64位小写hex",pid,version}`。URL 必须是纯 loopback origin，不能把 `/v1` 写进 info.url。

在 DSH 中**手动**把本机 Magpie provider 的 baseURL 改为 **info.url + `/v1`**：

```text
http://127.0.0.1:34679/v1
```

provider/model/API 类型保持原本机 Magpie 配置不变。其他 baseURL 不附加本插件私有头。本插件不配置其他路由地址。

IR「上游错误消息检测」「上游终止正文检测」是两个独立开关，分别使用自己的匹配项；本插件只读同步，不另建一套。只开启其中一个即可使用对应检测；两者均关闭时不续。

## 恢复支持范围：方案 B

当前只支持可证明安全的 named group：affinity 关闭，或缺省且可证明没有额外组选路行为；组内为静态 API provider，具有显式 models，当前调用可见模型目录与配置快照足以构成完整次序。

IR 为该次恢复建立**一次性内存顺序**，将本次实际坏模型置于末位，选择该完整次序中首个不同的明确模型，作为唯一一次「继续」请求的目标。该恢复路由必须验证原组、同会话、有效 ACK、配置快照与一次性 resume-id。

**不支持** auto group、显式 turn、动态插件账户组、复杂组限制、受限/不完整目录或未知组选路语义；这些情况拒绝自动继续，不猜测或降级放行。

不会修改 providers、停用账户或持久化更改原组；不声称该一次性路由等价于运行时整个组的完整 failover，也不保证目标模型本次一定成功。只有精确回执与有效置后 ACK 通过才能发「继续」，连通灯不是授权。

## 如何判断恢复被允许

1. 主 agent-loop 单次尝试携带唯一随机 requestId；辅助请求不参与。
2. 尝试在 DSH 持久事件中提交，回合结束且原 Agent 空闲，无待处理人工输入。
3. IR receipt 命中同一 requestId/sessionId，terminal/eligible 均为 true。
4. IR defer ACK 回显同一请求、会话和实际 provider/model，applied 为 true，revision 非空且 until 未过期。
5. 维护锁内再确认未取消、未更换模型/会话，才 followup「继续」；该消息首个推理请求携带一次性 resume-id。

普通 completed 只在对应**终止正文**命中且 IR 回执为 content 时作为异常候选；正常回复不续。手停、权限和工具回合即使含关键词也不续。

## 验证与打包

```text
node scripts/build.mjs
node --test "test/**/*.test.js"
node scripts/verify-package.mjs
node scripts/verify-package.mjs --release
```

最后一条在离线 tarball 安装、导入、Host 路由及真实 SDK 能力检查通过后，将已验证资产与 SHA-256 留在 `dist/`，拒绝覆盖旧版本资产。Host 路由检查使用真实 Cordis 宿主挂载，会校验 `apply()` 的返回值是否为合法 effect，而不是只调用函数的假 ctx。测试不使用真实会话，安装检查仅在独立临时目录；发布/提交/推送由 lead 统一负责。

更多协议与跨项目测试 API 见 [协议](docs/PROTOCOL.md)，发布及验收边界见 [发布说明](docs/RELEASE.md)。
