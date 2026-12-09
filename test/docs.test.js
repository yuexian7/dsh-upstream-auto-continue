import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('all release documents constrain recovery to the confirmed B scope',async()=>{
  for(const path of ['README.md','docs/PROTOCOL.md','docs/RELEASE.md']) {
    const text=await readFile(path,'utf8')
    for(const term of ['方案 B','named group','affinity','静态 API provider','显式 models','一次性内存顺序','auto group','显式 turn','动态插件账户组','不完整目录','不会修改 providers','failover']) assert.ok(text.includes(term),path+': '+term)
    assert.equal(text.includes('�'),false,path)
  }
})
