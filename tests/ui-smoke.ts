// Minimal CDP smoke test: load the app, run an analysis on the sight page, verify relay UI.
const base = 'http://localhost:18999'

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const { spawn } = await import('node:child_process')
const browser = spawn('chromium', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--remote-debugging-port=19222', '--user-data-dir=/tmp/chrome-relay-smoke', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] })

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch('http://127.0.0.1:19222/json/version')
      const data = await res.json() as { webSocketDebuggerUrl: string }
      return data.webSocketDebuggerUrl
    } catch { await sleep(250) }
  }
  throw new Error('devtools not reachable')
}

const wsUrl = await getWsUrl()
const ws = new WebSocket(wsUrl)
await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = reject })

let id = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
let sessionId = ''
ws.onmessage = event => {
  const msg = JSON.parse(event.data as string)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)!
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  }
}
function send(method: string, params: Record<string, unknown> = {}, flatten = false) {
  const mid = ++id
  ws.send(JSON.stringify({ id: mid, method, params, ...(flatten ? { sessionId } : {}) }))
  return new Promise((resolve, reject) => pending.set(mid, { resolve, reject }))
}

const { targetId } = await send('Target.createTarget', { url: base + '/workbench' }) as { targetId: string }
const attached = await send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string }
sessionId = attached.sessionId
function cdp(method: string, params: Record<string, unknown> = {}) {
  return send(method, params, true)
}
await cdp('Page.enable')
await cdp('Runtime.enable')
await sleep(1500)

async function evalJs(expression: string) {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }) as {
    result?: { value?: unknown; exceptionDetails?: unknown }
  }
  return r.result?.value
}

// 1. 页面初始没有演算，先点击“计算琴架视线”
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('计算琴架视线'))?.click()`)
await sleep(600)

const state1 = await evalJs(`(() => {
  const relay = document.querySelector('[data-testid=relay]')
  const mainRows = relay?.querySelectorAll('.relay-main-table tbody tr').length
  return {
    hasRelay: !!relay,
    heading: relay?.querySelector('h2')?.textContent,
    pill: relay?.querySelector('.actions .pill')?.textContent,
    rows: mainRows,
    rule: relay?.querySelector('.relay-rule')?.textContent,
    backups: relay?.querySelectorAll('.backup-card').length,
  }
})()`)
console.log('主排面板:', JSON.stringify(state1))

// 2. 切换到低位手势（预置 1）后重算，应有 2 个被挡座位与 2 个备用排法
await evalJs(`document.querySelector('[data-testid=preset-1]')?.click()`)
await sleep(200)
await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('计算琴架视线'))?.click()`)
await sleep(600)

const state2 = await evalJs(`(() => {
  const relay = document.querySelector('[data-testid=relay]')
  const rows = [...relay.querySelectorAll('table tbody tr')].map(tr => [...tr.querySelectorAll('th,td')].map(td => td.textContent.trim()))
  return {
    pill: relay.querySelector('.actions .pill')?.textContent,
    rule: relay.querySelector('.relay-rule')?.textContent,
    mainRows: rows,
    backupCards: [...relay.querySelectorAll('.backup-card')].map(card => ({
      title: card.querySelector('strong')?.textContent,
      pill: card.querySelector('.pill')?.textContent,
      note: card.querySelector('p')?.textContent,
      lost: [...card.querySelectorAll('.backup-lost li')].map(li => li.textContent),
    })),
    trialSelect: !!relay.querySelector('.relay-trial select'),
  }
})()`)
console.log('低位手势结果:', JSON.stringify(state2, null, 1))

// 3. 换人试排：选 S1 缺席 → 应提示 S2 收不到且保留旧版按钮
await evalJs(`(() => {
  const select = document.querySelector('.relay-trial select')
  select.value = 'S1'
  select.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
await evalJs(`[...document.querySelectorAll('.relay-trial button')].find(b => b.textContent.trim() === '试排')?.click()`)
await sleep(500)
const trialState = await evalJs(`(() => {
  const box = document.querySelector('.trial-result')
  return {
    shown: !!box,
    pill: box?.querySelector('.pill')?.textContent,
    lost: [...box.querySelectorAll('.trial-lost li')].map(li => li.textContent),
    hasRestore: [...document.querySelectorAll('.relay-trial button')].some(b => b.textContent.includes('恢复主排')),
  }
})()`)
console.log('试排 S1 缺席:', JSON.stringify(trialState))

// 4. 恢复主排后试排区收起，主排面板仍在
await evalJs(`[...document.querySelectorAll('.relay-trial button')].find(b => b.textContent.includes('恢复主排'))?.click()`)
await sleep(300)
const restored = await evalJs(`!!document.querySelector('.trial-result')`)
console.log('恢复主排后试排区是否消失:', restored === false ? '是' : '否')

// 5. 交接页只读：不含试排表单
await evalJs(`location.hash = ''`)
await cdp('Page.navigate', { url: base + '/handoff' })
await sleep(800)
const handoff = await evalJs(`(() => ({
  relay: !!document.querySelector('[data-testid=relay]'),
  trialForm: !!document.querySelector('.relay-trial'),
  backups: document.querySelectorAll('.backup-card').length,
}))()`)
console.log('交接页:', JSON.stringify(handoff))

const failures: string[] = []
function assert(cond: boolean, msg: string) { if (!cond) failures.push(msg) }
assert(state1.hasRelay === true, '演算后出现接力面板')
assert(state2.backupCards.length === 2, '低位手势应有 2 个中转缺席备用排法')
assert(state2.backupCards.every((c: { pill: string }) => c.pill.includes('收不到')), '两个备用排法都应标出收不到')
assert(trialState.shown === true && trialState.lost.some(t => t.includes('第二小提琴')), '试排应指出第二小提琴收不到')
assert(trialState.hasRestore === true, '失败时提供恢复主排（保留旧版）')
assert(restored === false, '恢复后试排区收起')
assert(handoff.relay === true && handoff.trialForm === false, '交接页只读展示且无试排控件')

if (failures.length) { console.error('失败:', failures); process.exitCode = 1 } else console.log('\\nUI 冒烟全部通过')

ws.close()
browser.kill()
process.exit(process.exitCode ?? 0)
