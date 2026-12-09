/** Proves the shipped package installs and loads from a tarball, offline, with the real SDK present. */
import { mkdtemp, mkdir, writeFile, readFile, copyFile, constants } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
// Run npm through this Node binary: no shell, so arguments stay data on Windows.
const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
if (!existsSync(npmCli)) throw new Error('npm-cli.js not found beside the running node: ' + npmCli)
const run = (command, args, cwd) => {
  const result = command === 'npm'
    ? spawnSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8' })
    : spawnSync(command, args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(command + ' ' + args.join(' ') + ' failed: ' + (result.stderr || result.stdout || result.error?.message))
  return result.stdout
}

const root = resolve('.')
const staging = await mkdtemp(join(tmpdir(), 'uac-pack-'))
const packed = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', staging], root))
const files = packed[0].files.map((entry) => entry.path)
for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'lib/engine.js', 'lib/bridge.js', 'docs/PROTOCOL.md', 'README.md', 'locale/zh.json']) {
  if (!files.includes(required)) throw new Error('tarball is missing ' + required)
}
if (files.some(path => path.endsWith('.test.js') || path.startsWith('node_modules/') || path.startsWith('dist/') || path.includes('.ir-bridge'))) throw new Error('tarball contains development/private artifacts')
const tarball = join(staging, packed[0].filename)

const project = await mkdtemp(join(tmpdir(), 'uac-install-'))
await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'uac-install-check', private: true, type: 'module' }))
run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', '--legacy-peer-deps', tarball], project)

const installed = join(project, 'node_modules', 'dsh-upstream-auto-continue')
const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
const source = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (manifest.version !== source.version || manifest.dsh.bundle.patch !== './cordis.patch.yml') throw new Error('installed manifest is wrong')

for (const path of files) {
  if (!(await readFile(join(installed,path))).equals(await readFile(join(root,path)))) throw new Error('installed payload differs: '+path)
}
const bridge = await import(pathToFileURL(join(installed,'lib','bridge.js')).href)
const engineModule = await import(pathToFileURL(join(installed,'lib','engine.js')).href)
if (typeof bridge.BridgeClient !== 'function' || typeof bridge.discoverBridge !== 'function' || typeof engineModule.ContinueEngine !== 'function') throw new Error('installed integration exports missing')
let clientDefinition
runInNewContext(await readFile(join(installed,'client.js'),'utf8'),{window:{__ModuleLoader__:{load:value=>{clientDefinition=value}}}})
if (clientDefinition?.id !== 'dsh-upstream-auto-continue' || typeof clientDefinition.factory !== 'function') throw new Error('installed client module invalid')
const module = await import(pathToFileURL(join(installed, 'index.js')).href)
if (module.name !== 'upstream-auto-continue' || typeof module.apply !== 'function') throw new Error('installed entry does not export the Cordis plugin')

const { Context } = await import('@deepseek-ai/cordis')
const routes = new Map()
const contextRoot = new Context()
contextRoot.provide('agents', { get: () => undefined })
contextRoot.provide('llm', {})
contextRoot.provide('webServer', { origin: 'http://127.0.0.1:58875', register: (route) => { routes.set(route.path, route.handler); return () => routes.delete(route.path) } })
const sdk = { isAgentLoopRequest: () => false, createUserMessage: () => ({ id: 'm', role: 'user', content: [], source: { kind: 'user' } }) }
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'uac-verify-home-'))
let fiber
let registeredRoutes = []
try {
  // Mount through the real Cordis host: this rejects an apply() result that is not a valid effect.
  fiber = contextRoot.plugin(module, { sdk, discover: async () => { throw new Error('offline-check') }, settings: { enabled: false } })
  await fiber
  if (fiber.state !== 2) throw new Error('installed plugin is not ACTIVE') // FiberState.ACTIVE
  if (!routes.has('/upstream-auto-continue/status') || !routes.has('/upstream-auto-continue/action')) throw new Error('routes were not registered by the installed copy')
  const res = { status: 0, body: '', writeHead(status) { this.status = status }, end(text) { this.body = text } }
  await routes.get('/upstream-auto-continue/status')({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58875' } }, res)
  if (res.status !== 200 || JSON.parse(res.body).enabled !== false) throw new Error('installed status route did not answer')
  registeredRoutes = [...routes.keys()].sort()
} finally {
  if (fiber) await fiber.dispose()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
}

const sdkCheck = spawnSync(process.execPath, ['-e', "import('@deepseek-ai/dsh-llm').then(m=>{if(typeof m.isAgentLoopRequest!=='function'||typeof m.createUserMessage!=='function')process.exit(2)})"], { cwd: root, encoding: 'utf8' })
if (sdkCheck.status !== 0) throw new Error('the real @deepseek-ai/dsh-llm SDK surface is not available: ' + (sdkCheck.stderr || ''))
const sha256 = createHash('sha256').update(await readFile(tarball)).digest('hex')
const report = { ok: true, tarball: packed[0].filename, sha256, bytes: packed[0].size, files: files.length, installed: true, offlineInstall: true, payloadMatchesSource: true, clientModule: true, integrationExports: true, routes: registeredRoutes, realSdk: true, realCordis: true }
if (process.argv.includes('--release')) {
  const selected = process.argv.find(arg => arg.startsWith('--release-dir='))?.slice('--release-dir='.length) ?? 'dist'
  const output = resolve(root,selected)
  if (output !== join(root,'dist') && !output.startsWith(join(root,'dist') + (process.platform === 'win32' ? '\\' : '/'))) throw new Error('release output must stay inside project dist')
  await mkdir(output,{recursive:true})
  const asset = join(output,packed[0].filename)
  // A release asset is immutable: never silently overwrite a prior build.
  await copyFile(tarball,asset,constants.COPYFILE_EXCL)
  await writeFile(asset+'.sha256',sha256+'  '+packed[0].filename+'\n',{flag:'wx'})
  await writeFile(join(output,'verification.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  report.asset = asset
}
console.log(JSON.stringify(report, null, 2))
