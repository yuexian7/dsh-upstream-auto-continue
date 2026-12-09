/** Prebuilt native DSH client module. No secret or live prompt is sent to the browser. */
window.__ModuleLoader__.load({
  id: 'dsh-upstream-auto-continue',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React
    const API = '/upstream-auto-continue'
    const codes = { disabled:'插件已暂停', 'ir-both-guards-off':'IR 两个保护均关闭', 'no-match':'未命中 IR 匹配项', 'human-stop':'人为停止，不续', 'tool-turn':'工具回合，不续', 'permission-blocked':'权限/认证问题，不续', 'ir-confirmed':'IR 已确认置后并继续', 'defer-not-proven':'未取得准确模型置后确认', 'handshake-failed':'握手失败，不续', 'loop-limit':'已达到连续次数上限', 'normal-completion':'正常完成，不续', 'changed':'会话或操作已更换，不续' }
    async function request(path, body, signal) {
      const response = await fetch(API + path, { method: body ? 'POST' : 'GET', credentials:'same-origin', signal,
        ...(body ? { headers: { 'content-type':'application/json', 'x-dsh-uac-action':'1' }, body:JSON.stringify(body) } : {}) })
      if (!response.ok) throw new Error('本机插件接口不可用')
      const value = await response.json()
      if (!value.ok) throw new Error('操作未被接受')
      return value
    }
    function Panel() {
      const [value, setValue] = useState(null)
      const [workspace, setWorkspace] = useState('D:/WorkSpace/magpie插件/IR')
      const [infoFile, setInfoFile] = useState('')
      const [error, setError] = useState('')
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState(false)
      // 5 秒轮询会覆盖动作刚写下的错误：点「测试」后失败信息活不过一轮轮询，
      // 看上去就像「页面刷新了一下什么都没发生」。轮询期间靠这个标志避让。
      const acting = useRef(false)
      useEffect(() => {
        let stopped = false; const abort = new AbortController()
        const load = async () => { try { const v = await request('/status', null, abort.signal); if (!stopped) { setValue(v); setWorkspace(v.irWorkspace); setInfoFile(v.infoFile ?? ''); if (!acting.current) setError('') } } catch { if (!stopped && !acting.current) setError('本机插件接口不可用') } }
        load(); const timer = setInterval(load, 5000)
        return () => { stopped = true; abort.abort(); clearInterval(timer) }
      }, [])
      async function act(body) {
        acting.current = true; setBusy(true); setError(''); setNote('')
        try {
          const v = await request('/action', body)
          setValue(v); setWorkspace(v.irWorkspace); setInfoFile(v.infoFile ?? '')
          // 动作自己的结论必须显示出来：测试失败时灯可能还留着上一次的绿色。
          if (v.error) setError(String(v.error))
          else if (body.action === 'test') setNote(v.lamps?.dshToIr === 'green' && v.lamps?.irToDsh === 'green' ? '双向连通测试通过' : '测试已完成，但有一侧还没确认')
          else setNote('已保存')
        } catch (e) { setError(e.message) } finally { acting.current = false; setBusy(false) }
      }
      const label = (text, green) => h('span', { style:{ display:'inline-flex',gap:8,alignItems:'center',marginRight:24 } }, h('span', { 'aria-label':green ? '已连通' : '未确认',style:{ width:9,height:9,borderRadius:'50%',background:green ? '#338665' : '#b88b35' } }), text + (green ? ' · 已连通' : ' · 未确认'))
      const buttonStyle = { padding:'6px 12px',marginRight:8,border:'1px solid var(--border-color, #7775)',borderRadius:6,background:'transparent',color:'inherit',cursor:'pointer' }
      const sectionStyle = { padding:'18px 0',borderBottom:'1px solid var(--border-color, #7773)' }
      const card = (title, guard) => h('section', { style:sectionStyle }, h('h3', { style:{ margin:'0 0 8px',fontSize:14 } }, title),
        h('div', null, guard?.enabled ? 'IR 已开启' : 'IR 已关闭'),
        h('p', { style:{ opacity:.75,marginBottom:0 } }, (guard?.keywords ?? []).join('、') || '未配置关键词'),
        guard?.statuses?.length ? h('p', { style:{ opacity:.75 } }, '状态码：' + guard.statuses.join(', ')) : null)
      return h('div', { style:{ maxWidth:800,padding:24,fontSize:13,lineHeight:1.65 } },
        h('h2', { style:{ marginTop:0,fontSize:18 } }, '上游异常自动继续'),
        h('p', { style:{ opacity:.75 } }, '只有本次请求的实际模型获得 IR 置后确认，才向原空闲会话发送“继续”。手停、权限、工具及普通消息不续。'),
        h('div', { style:sectionStyle }, label('DSH → IR', value?.lamps?.dshToIr === 'green'), label('IR → DSH', value?.lamps?.irToDsh === 'green'),
          h('div', { style:{marginTop:12} }, h('button', { disabled:busy,style:buttonStyle,onClick:()=>act({action:'test'}) }, busy ? '测试中…' : '测试双向连通（不发会话消息）'))),
        h('section', { style:sectionStyle }, h('label', null, h('input', { type:'checkbox',checked:value?.enabled === true,disabled:busy,onChange:e=>act({action:'settings',enabled:e.target.checked,irWorkspace:workspace,infoFile}) }), ' 启用上游异常自动继续（会转发本机 Magpie）'),
          h('p', {style:{opacity:.75}}, '默认关闭；不会安装其他插件，也不会自动改动 DSH 模型配置。'),
          h('label', null, 'IR 工作区',h('input', { value:workspace,onChange:e=>setWorkspace(e.target.value),style:{display:'block',width:'100%',boxSizing:'border-box',padding:8,margin:'8px 0',background:'transparent',color:'inherit',border:'1px solid #7775',borderRadius:6} })),
          h('label', null, '手动指定 bridge info 文件（可选，优先于工作区与 home）',h('input', { value:infoFile,onChange:e=>setInfoFile(e.target.value),placeholder:'.ir-bridge-info.json 或 ir-bridge.json 的绝对路径',style:{display:'block',width:'100%',boxSizing:'border-box',padding:8,margin:'8px 0',background:'transparent',color:'inherit',border:'1px solid #7775',borderRadius:6} })),
          h('button', {style:buttonStyle,disabled:busy,onClick:()=>act({action:'settings',enabled:value?.enabled === true,irWorkspace:workspace,infoFile})},'保存发现配置'),
          h('p', null, '在 DSH 模型配置中手动把本机 Magpie 的 baseURL 改为：'),
          h('code', {style:{wordBreak:'break-all'}},value?.proxyURL || 'http://127.0.0.1:34679/v1'),
          h('button', {style:{...buttonStyle,marginLeft:12},onClick:()=>{try{const copy=navigator.clipboard.writeText(value?.proxyURL || 'http://127.0.0.1:34679/v1');if(copy&&copy.catch)copy.catch(()=>setError('请手动复制地址'))}catch{setError('请手动复制地址')}}},'复制地址'),
          h('p', {style:{opacity:.75}}, 'provider/model/API 类型保持原本机 Magpie 配置不变。其他 URL 不会附加任何私有请求头。')),
        card('上游错误消息检测 · 独立开关',value?.config?.upstreamMessage),
        card('上游终止正文检测 · 独立开关',value?.config?.upstreamContent),
        h('p', {style:{opacity:.75}}, '以上开关与匹配项从 IR 只读同步。请到 IR 两张设置卡修改；连通灯不代表本次实际模型已经置后。每次自动续最多连续 3 次，至少间隔 5 秒。'),
        note ? h('p', {role:'status'},note) : null,
        error || value?.error ? h('p', {role:'alert'},error || 'IR 服务未连接或协议不兼容；不会自动继续。') : null,
        h('section', {style:sectionStyle}, h('h3',null,'会话状态（不显示正文）'), ...(value?.sessions ?? []).map(s=>h('div',{key:s.sessionId,style:{padding:'7px 0'}},h('code',null,s.sessionId), ' · ' + s.status + ' · 连续 ' + s.consecutive + ' · ' + (codes[s.lastDecision?.code] || s.lastDecision?.code || '等待')))))
    }
    function apply(ctx) {
      // DSH's native Plugins page renders this on the bundle's own page.
      // No extra tab or sidebar entry: the native page is the only entry point.
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name:'plugins.bundle.config',key:'dsh-upstream-auto-continue' }, props => props.view === 'summary' ? null : h(Panel)))
    }
    return { name:'dsh-upstream-auto-continue',inject:['slots'],apply }
  }
})
