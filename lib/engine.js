/** Native event adapter. Only an exact live Agent + IR ACK can wake a follow-up. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { newRequestId, bridgeHeaders, normalizeBaseUrl, HEADERS } from './protocol.js'
import { BridgeClient, discoverBridge, validateReceipt, validateAck } from './bridge.js'
import { compilePatterns } from './match.js'
import { createSessionState, observeEvent, observeRequest, observeRequestError, evaluateContinue, markContinued, markDecision, describeState, pruneRequests, DEFAULT_LIMITS } from './state.js'

export class ContinueEngine {
  constructor(ctx, options = {}) {
    this.ctx = ctx
    this.now = options.now ?? Date.now
    this.sdk = options.sdk
    this.discover = options.discover ?? discoverBridge
    this.clientFactory = options.clientFactory ?? ((info) => new BridgeClient(info, { signal: this.abort.signal }))
    this.abort = new AbortController()
    this.calls = new AsyncLocalStorage()
    this.sessions = new Map()
    this.settings = { enabled: false, irWorkspace: 'D:/WorkSpace/magpie插件/IR', infoFile: '', ...options.settings }
    this.config = null
    this.connection = null
    this.client = null
    this.health = null
    this.lastSeen = 0
    this.lastFailure = 'not-tested'
    this.roundtrip = false
    this.pending = new Set()
    this.closed = false
  }
  state(agent) {
    let slot = this.sessions.get(agent.id)
    if (slot && slot.agent !== agent) { slot.state.alive = false; this.sessions.delete(agent.id); slot = null }
    if (!slot) {
      if (this.sessions.size >= DEFAULT_LIMITS.maxSessions) {
        for (const [id, old] of this.sessions) if (!old.state.inFlight && old.state.status === 'idle') { old.state.alive = false; this.sessions.delete(id); break }
        if (this.sessions.size >= DEFAULT_LIMITS.maxSessions) return undefined
      }
      slot = { agent, state: createSessionState(agent.id, this.now()), resume: null, claimed: null }
      slot.state.status = agent.status
      this.sessions.set(agent.id, slot)
    }
    return slot
  }
  current(slot) {
    return !this.closed && !this.abort.signal.aborted && slot.state.alive && this.sessions.get(slot.agent.id) === slot
      && this.ctx.agents.get(slot.agent.id) === slot.agent && slot.agent.session.id === slot.state.sessionId
  }
  launch(job) {
    this.pending.add(job)
    job.catch(() => {}).finally(() => this.pending.delete(job))
    return job
  }
  async connect(test = false) {
    if (this.checking) return this.checking
    this.checking = (async () => {
      try {
        const connection = await this.discover(this.settings.irWorkspace, { infoFile: this.settings.infoFile })
        if (this.closed) return false
        const same = this.connection?.url === connection.url && this.connection?.token === connection.token
        if (!same) {
          this.connection = connection; this.client = this.clientFactory(connection)
          for (const slot of this.sessions.values()) { slot.state.revision++; slot.resume = null }
        }
        const heartbeat = await this.client.heartbeat()
        if (heartbeat.protocol !== 1) throw new Error('protocol-mismatch')
        const config = await this.client.config()
        if (config.config?.protocol !== 1) throw new Error('protocol-mismatch')
        const health = await this.client.health()
        if (health.protocol !== 1 || health.name !== 'magpie-ir-bridge') throw new Error('bridge-identity-mismatch')
        if (test) {
          await this.client.test()
          const echo = await this.client.heartbeat()
          if (echo.protocol !== 1) throw new Error('protocol-mismatch')
        }
        if (this.closed) return false
        this.config = config.config; this.health = health; this.lastSeen = this.now(); this.lastFailure = ''
        this.roundtrip = health.roundtrip === true || (health.roundtrip === undefined && health.connected === true)
        // IR 记下「最后一次真的拿到回显」的时间。任何一侧点测试成功都会刷新它，
        // 所以灯不该只认 15 秒内的 roundtrip，否则每几秒闪一次。
        this.proofAt = Number(health.proofAt ?? health.testVerifiedAt ?? health.verifiedAt ?? 0) || 0
        if (test) this.lastTestAt = this.now()
        return true
      } catch {
        this.health = null; this.config = null; this.lastSeen = 0; this.roundtrip = false; this.proofAt = 0; this.lastFailure = 'bridge-unreachable-or-invalid'
        return false
      }
    })()
    try { return await this.checking } finally { this.checking = null }
  }
  wire() {
    const on = (name, fn) => this.ctx.on(name, fn)
    on('agent/created', ({ agent }) => { this.state(agent) })
    on('agent/disposed', ({ agent }) => {
      const slot = this.sessions.get(agent.id)
      if (slot?.agent === agent) { slot.state.alive = false; slot.state.revision++; this.sessions.delete(agent.id) }
    })
    on('agent/status', ({ agent, status }) => {
      const slot = this.state(agent); if (!slot) return
      slot.state.status = status
      if (status === 'idle') this.launch(this.tryContinue(slot))
    })
    on('session/event', (session, event) => {
      const agent = this.ctx.agents.get(session.id)
      if (!agent || agent.session !== session) return
      const slot = this.state(agent); if (!slot) return
      observeEvent(slot.state, event, this.now())
      if (event.type === 'turn/start') {
        slot.claimed = null
        if (slot.resume && event.data.turn !== slot.resume.turn) slot.resume = null
        const cut = event.data.turn - 64
        for (const set of [slot.state.toolTurns, slot.state.toolErrorTurns, slot.state.continuedTurns]) for (const turn of set) if (turn < cut) set.delete(turn)
      }
      if (event.type === 'user/message' && !slot.state.ownMessageIds.has(event.data.id) && event.data.source?.kind === 'user') {
        slot.state.consecutive = 0; slot.resume = null
      }
      if (event.type === 'model/selection') slot.resume = null
    })
    on('agent/inbox/inserted', ({ agent, message }) => {
      const slot = this.state(agent); if (!slot) return
      if (!slot.state.ownMessageIds.has(message.id)) { slot.state.revision++; slot.resume = null }
    })
    on('agent/inbox/claimed', ({ agent, message, turn }) => {
      const slot = this.state(agent); if (!slot) return
      slot.claimed = message.id
      if (slot.resume && (slot.resume.messageId !== message.id || slot.resume.turn !== turn)) slot.resume = null
    })
    on('agent/assistant-stream', ({ agent, frame }) => {
      const slot = this.state(agent); if (!slot) return
      if (frame.type === 'start') slot.state.activeAttempt = { id: frame.attemptId, turn: frame.turn, step: frame.step, revision: frame.revision }
      if (frame.type === 'end' && frame.attemptId === slot.state.activeAttempt?.id) {
        const id = frame.attemptId
        const request = [...slot.state.requests].reverse().find(r => r.attemptId === id)
        if (request) request.settlement = frame.outcome.kind
        slot.state.activeAttempt = null
      }
    })
    on('agent/request-error', (payload, next) => {
      const slot = this.state(payload.agent)
      if (slot) observeRequestError(slot.state, { ...payload, at: this.now() })
      return next()
    })
    on('llm/stream', (options, next) => {
      // WeakSet identity is the SDK's real loop marker; sessionId alone is not enough.
      if (!this.sdk.isAgentLoopRequest(options) || options.purpose !== undefined || !options.sessionId) return next()
      const agent = this.ctx.agents.get(options.sessionId)
      const slot = agent && this.state(agent)
      if (!slot || !this.current(slot)) return next()
      const scope = { slot, provider: options.provider, model: options.model, signal: options.signal }
      const local = this.calls
      // Async iterators are lazy. Bind creation AND every next/return/throw,
      // not just next() creation, so concurrent credential awaits cannot cross.
      return { [Symbol.asyncIterator]: () => {
        const iterator = local.run(scope, () => next()[Symbol.asyncIterator]())
        return {
          next: (...args) => local.run(scope, () => iterator.next(...args)),
          return: (...args) => local.run(scope, () => iterator.return ? iterator.return(...args) : Promise.resolve({ done: true })),
          throw: (...args) => local.run(scope, () => iterator.throw ? iterator.throw(...args) : Promise.reject(args[0])),
        }
      } }
    })
    on('llm-pi-ai/request-headers', (request, headers, next) => {
      const scope = this.calls.getStore()
      const slot = scope?.slot
      const attempt = slot?.state.activeAttempt
      if (this.settings.enabled === true && this.connection && this.config && this.now() - this.lastSeen < 15000
        && slot && this.current(slot) && !scope.signal?.aborted && request.purpose === undefined
        && request.sessionId === slot.agent.id && request.provider === scope.provider && request.model === scope.model
        && attempt && attempt.turn === slot.state.openTurn
        && normalizeBaseUrl(request.baseURL) === normalizeBaseUrl(this.connection.providerBaseURL)) {
        const requestId = newRequestId()
        const privateHeaders = bridgeHeaders({ requestId, sessionId: slot.agent.id, token: this.connection.token })
        for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value)
        observeRequest(slot.state, { requestId, turn: attempt.turn, step: attempt.step, provider: request.provider, model: request.model, baseURL: request.baseURL, at: this.now() })
        const issued = slot.state.requests.at(-1); issued.attemptId = attempt.id; issued.settlement = null
        const resume = slot.resume
        if (resume && slot.claimed === resume.messageId && attempt.turn === resume.turn && resume.provider === request.provider && resume.model === request.model) {
          headers.set(HEADERS.resumeId, resume.requestId)
          slot.resume = null // one inference call only, never a future normal message
        }
      }
      return next()
    })
  }
  facts(slot) {
    const config = this.config
    const messagePatterns = compilePatterns(config?.upstreamMessage?.keywords).patterns
    const contentPatterns = compilePatterns(config?.upstreamContent?.keywords).patterns
    return {
      now: this.now(), enabled: this.settings.enabled === true, limits: this.settings.limits,
      ir: { healthy: Boolean(config) && this.now() - this.lastSeen < 15000, ...config },
      messagePatterns, contentPatterns, agentIdle: slot.agent.status === 'idle' && slot.state.status === 'idle',
      sessionAlive: this.current(slot),
    }
  }
  async tryContinue(slot) {
    const state = slot.state
    pruneRequests(state, this.now())
    const decision = evaluateContinue(state, this.facts(slot))
    markDecision(state, { ...decision, at: this.now() })
    if (decision.action !== 'continue') return false
    const issued = state.requests.find(r => r.requestId === decision.requestId)
    if (!issued || issued.settlement !== 'committed') { state.lastDecision.code = 'attempt-uncommitted'; return false }
    if (slot.agent.inbox.nextTurn.length || slot.agent.inbox.nextStep.length) { state.lastDecision.code = 'pending-input'; return false }
    const revision = state.revision
    const client = this.client
    const unchanged = (signal) => this.current(slot) && !signal?.aborted && this.client === client && state.revision === revision
      && this.settings.enabled === true && slot.agent.status === 'idle'
      && slot.agent.inbox.nextTurn.length === 0 && slot.agent.inbox.nextStep.length === 0
    state.inFlight = true
    try {
      await slot.agent.runMaintenance(async (signal) => {
        if (!unchanged(signal)) throw new Error('changed')
        const envelope = await client.receipt(decision.requestId, signal)
        const proof = validateReceipt(envelope, { requestId: decision.requestId, sessionId: slot.agent.id }, this.now())
        if (!proof.ok) throw new Error(proof.code)
        const receipt = proof.receipt
        // Completed ordinary text may never use an error-message receipt.
        if (state.lastTurnEnd.reason.kind === 'completed' && receipt.source !== 'content') throw new Error('normal-completion')
        if (receipt.source !== decision.source) throw new Error('receipt-source-mismatch')
        const currentConfig = await client.config()
        if (!unchanged(signal) || currentConfig.config?.protocol !== 1) throw new Error('changed')
        const guard = receipt.source === 'content' ? currentConfig.config.upstreamContent : currentConfig.config.upstreamMessage
        if (guard?.enabled !== true) throw new Error('guard-disabled')
        const ack = await client.defer(receipt, signal)
        const applied = validateAck(ack, receipt, this.now())
        if (!applied.ok) throw new Error(applied.code)
        if (!unchanged(signal)) throw new Error('changed')
        // Exact current route must still be the request's original alias/group.
        const choice = slot.agent.model.current()
        if (!choice || choice.provider !== issued.provider || choice.model !== issued.model) throw new Error('model-changed')
        const message = this.sdk.createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'upstream-auto-continue' } })
        state.ownMessageIds.add(message.id)
        while (state.ownMessageIds.size > 64) state.ownMessageIds.delete(state.ownMessageIds.values().next().value)
        slot.resume = { messageId: message.id, requestId: receipt.requestId, turn: decision.turn + 1, provider: issued.provider, model: issued.model }
        // Consume before any reentrant observer can dispatch a second continuation.
        markContinued(state, { turn: decision.turn, messageId: message.id, at: this.now() })
        state.lastDecision = { action: 'continue', code: 'ir-confirmed', at: this.now(), requestId: decision.requestId }
        slot.agent.followup(message)
      })
      return true
    } catch (error) {
      slot.resume = null
      const known = ['receipt-identity-mismatch','receipt-not-eligible','receipt-target-missing','receipt-expired','receipt-invalid','defer-not-proven','defer-expired','receipt-source-mismatch','normal-completion','changed','guard-disabled','model-changed']
      state.lastDecision = { action: 'skip', code: known.includes(error?.message) ? error.message : 'handshake-failed', at: this.now(), requestId: decision.requestId }
      return false
    } finally { state.inFlight = false }
  }
  status() {
    return {
      enabled: this.settings.enabled === true, irWorkspace: this.settings.irWorkspace, infoFile: this.settings.infoFile ?? '',
      proxyURL: this.connection?.providerBaseURL ?? '',
      lamps: { dshToIr: this.config && this.now() - this.lastSeen < 15000 ? 'green' : 'red',
        // 任一侧测试成功（IR 记的 proofAt 还在 2 分钟内）就算 IR → DSH 已连通。
        irToDsh: this.config && (this.roundtrip || (this.proofAt > 0 && this.now() - this.proofAt < 120000)) ? 'green' : 'amber' },
      lastTestAt: this.lastTestAt ?? 0,
      warning: '只会转发本机 Magpie；不会自动修改 DSH 模型配置。连通灯不等于本次模型已置后。',
      config: this.config, error: this.lastFailure,
      sessions: [...this.sessions.values()].map(s => describeState(s.state)),
    }
  }
  async dispose() {
    this.closed = true; this.abort.abort('plugin-disposed')
    for (const slot of this.sessions.values()) { slot.state.alive = false; slot.state.revision++; slot.resume = null }
    clearInterval(this.timer)
    await Promise.allSettled([...this.pending, this.checking].filter(Boolean))
    this.calls.disable()
  }
  start() {
    this.wire()
    this.launch(this.connect())
    this.timer = setInterval(() => this.launch(this.connect()), 4000)
    this.timer.unref?.()
  }
}
