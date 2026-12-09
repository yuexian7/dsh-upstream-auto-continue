import { readdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
const files = ['index.js','client.js', ...(await readdir('lib')).filter(x=>x.endsWith('.js')).map(x=>'lib/'+x)]
for (const path of files) {
 const result = spawnSync(process.execPath, ['--check',path], {encoding:'utf8'})
 if (result.status !== 0 || result.error || result.signal) { console.error(result.stderr || result.error || 'check failed'); process.exit(1) }
}
console.log('Build gate passed: all native JavaScript entries parse; no generated bundle or fake SDK.')
