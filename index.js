/** Native DSH/Cordis plugin entry; never installs or edits DSH/IR configuration. */
import { join } from 'node:path'
import { homedir } from 'node:os'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { ContinueEngine } from './lib/engine.js'

export const name = 'upstream-auto-continue'
export const inject = ['agents', 'llm', 'webServer']
const API = '/upstream-auto-continue'
const stateDir = () => join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'upstream-auto-continue')
const defaults = () => ({ enabled: false, irWorkspace: 'D:/WorkSpace/magpie插件/IR', infoFile: '' })

/** Dependency can be injected by offline tests; real mounts use the actual SDK. */
export async function apply(ctx, config = {}) {
  const sdk = config.sdk ?? await import('@deepseek-ai/dsh-llm')
  if (typeof sdk.isAgentLoopRequest !== 'function' || typeof sdk.createUserMessage !== 'function') throw new Error('DSH 0.2.2-rc.5 SDK required')
  let settings = defaults()
  if (!config.ephemeral) {
    try { const stored = JSON.parse(await readFile(join(stateDir(), 'settings.json'), 'utf8')); settings = { ...settings, enabled: stored.enabled === true, ...(typeof stored.irWorkspace === 'string' ? { irWorkspace: stored.irWorkspace } : {}), ...(typeof stored.infoFile === 'string' ? { infoFile: stored.infoFile } : {}) } } catch {}
  }
  const engine = new ContinueEngine(ctx, { ...config, sdk, settings: { ...settings, ...config.settings } })
  const owned = []
  ctx.effect(() => () => engine.dispose(), 'upstream-auto-continue:lifecycle')
  engine.start()
  const send = (res, status, value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    res.end(JSON.stringify(value))
  }
  const safe = (req, mutate) => {
    const remote = req.socket?.remoteAddress
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) return false
    const expected = ctx.webServer.origin
    if (req.headers.host !== new URL(expected).host) return false
    if (req.headers.origin !== undefined && req.headers.origin !== expected) return false
    if (['cross-site','none'].includes(req.headers['sec-fetch-site'])) return false
    if (mutate && (req.headers.origin !== expected || req.headers['x-dsh-uac-action'] !== '1' || !String(req.headers['content-type'] ?? '').startsWith('application/json'))) return false
    return true
  }
  const register = (path, handler) => owned.push(ctx.webServer.register({ kind: 'exact', path: API + path, handler }))
  register('/status', (req, res) => {
    if (!safe(req, false)) return send(res, 403, { ok: false, error: 'untrusted-origin' })
    if (req.method !== 'GET') return send(res, 405, { ok: false })
    return send(res, 200, { ok: true, ...engine.status() })
  })
  register('/action', async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { ok: false })
    if (!safe(req, true)) return send(res, 403, { ok: false, error: 'untrusted-origin' })
    try {
      let size = 0; const chunks = []
      for await (const chunk of req) { size += chunk.length; if (size > 4096) throw new Error('body-limit'); chunks.push(chunk) }
      const body = JSON.parse(Buffer.concat(chunks).toString())
      if (body.action === 'test') { await engine.connect(true); return send(res, 200, { ok: true, ...engine.status() }) }
      if (body.action !== 'settings' || typeof body.enabled !== 'boolean' || typeof body.irWorkspace !== 'string' || !body.irWorkspace.trim() || body.irWorkspace.length > 1500) throw new Error('invalid-settings')
      // Changes invalidate every pending handshake before persistence is attempted.
      for (const slot of engine.sessions.values()) { slot.state.revision++; slot.resume = null }
      if (body.infoFile !== undefined && (typeof body.infoFile !== 'string' || body.infoFile.length > 1500)) throw new Error('invalid-settings')
      const next = { enabled: body.enabled, irWorkspace: body.irWorkspace.trim(), infoFile: (body.infoFile ?? engine.settings.infoFile ?? '').trim() }
      if (!config.ephemeral) {
        await mkdir(stateDir(), { recursive: true })
        const path = join(stateDir(), 'settings.json'); const temp = path + '.' + process.pid + '.tmp'
        await writeFile(temp, JSON.stringify(next), { mode: 0o600 }); await rename(temp, path)
      }
      engine.settings = next
      await engine.connect()
      return send(res, 200, { ok: true, ...engine.status() })
    } catch { return send(res, 400, { ok: false, error: 'operation-rejected' }) }
  })
  ctx.effect(() => () => { for (const off of owned) off() }, 'upstream-auto-continue:routes')
  // Cordis validates the resolved value of apply() as an effect. A plain object
  // is not a valid effect, so real mounts must resolve to undefined; only the
  // ephemeral test harness asks for the engine handle.
  if (config.ephemeral) return engine
}
