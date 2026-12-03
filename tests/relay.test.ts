import assert from 'node:assert/strict'
import { seedRecords } from '../src/domain/records'
import { scenarios } from '../src/domain/controls'
import { evaluate } from '../src/domain/analysis'
import { buildRelayReport, planRelay, trialRelay, MAX_IN, MAX_OUT, CUE_ID } from '../src/domain/relay'
import type { Item, Parameters } from '../src/core/types'

let passed = 0
function check(name: string, fn: () => void) {
  fn()
  passed++
  console.log('✓', name)
}

const low = scenarios.find(s => s.name === '低位手势')!.values as Parameters
const regular = scenarios[0].values as Parameters

// 1. 低位手势下原有遮挡判定保持不变（两个被挡座位）
check('低位手势仍判定 2 个座位需调整', () => {
  const result = evaluate(seedRecords, low)
  assert.equal(result.headline, '2 个座位需调整')
  const blocked = result.findings.filter(f => f.tone === 'warn').map(f => f.title)
  assert.deepEqual(blocked.sort(), ['中提琴', '第二小提琴'])
})

// 2. 主排：被挡座位都能收到，且容量约束满足
const report = buildRelayReport(seedRecords, low, [])
check('低位手势主排可行，被挡座位全部接上', () => {
  assert.equal(report.blockedIds.sort().join(','), 'S2,S3')
  assert.equal(report.main.feasible, true)
  assert.equal(report.main.uncovered.length, 0)
  const routeOf = Object.fromEntries(report.main.routes.map(r => [r.seatId, r]))
  assert.equal(routeOf.S2.watchId, 'S1')
  assert.equal(routeOf.S3.watchId, 'S4')
  // 直达座位看领奏
  for (const id of report.directIds) assert.equal(routeOf[id].watchId, CUE_ID)
})

check('容量约束：每个演员最多带 ' + MAX_OUT + ' 路，每个座位最多收 ' + MAX_IN + ' 路', () => {
  const out: Record<string, number> = {}
  const inc: Record<string, number> = {}
  for (const e of report.main.assignedEdges) {
    out[e.fromId] = (out[e.fromId] ?? 0) + 1
    inc[e.toId] = (inc[e.toId] ?? 0) + 1
  }
  for (const v of Object.values(out)) assert.ok(v <= MAX_OUT)
  for (const v of Object.values(inc)) assert.ok(v <= MAX_IN)
})

check('路线标明先看谁、再往哪传（passTo 与 watch 互相对应）', () => {
  for (const route of report.main.routes) {
    for (const target of route.passTo) {
      const downstream = report.main.routes.find(r => r.seatId === target.id)!
      assert.equal(downstream.watchId, route.seatId)
    }
  }
})

// 3. 备用排法：每个中转缺席都有一份；直达座位照旧；失败时指出哪些座位收不到
check('备用排法覆盖每个中转演员，且仍在场的直达座位照旧', () => {
  const actorIds = new Set(report.main.assignedEdges.map(e => e.fromId))
  assert.deepEqual(report.backups.map(b => b.absentId).sort(), [...actorIds].sort())
  for (const backup of report.backups) {
    const remainingDirect = report.directIds.filter(id => id !== backup.absentId).length
    assert.equal(backup.keptDirectCount, remainingDirect)
    for (const route of backup.routes) {
      if (report.directIds.includes(route.seatId)) assert.equal(route.watchId, CUE_ID)
    }
  }
})

check('S1 / S4 缺席时备用排法不可行，并指出收不到的座位与原因', () => {
  const s1 = report.backups.find(b => b.absentId === 'S1')!
  const s4 = report.backups.find(b => b.absentId === 'S4')!
  assert.equal(s1.feasible, false)
  assert.equal(s1.uncovered.map(u => u.id).join(','), 'S2')
  assert.match(s1.uncovered[0].reason, /偏角|净空|带满/)
  assert.equal(s4.feasible, false)
  assert.equal(s4.uncovered.map(u => u.id).join(','), 'S3')
})

// 4. 主排尽量沿用旧搭档
check('再次演算时主排沿用旧搭档', () => {
  const again = buildRelayReport(seedRecords, low, report.main.assignedEdges)
  assert.equal(again.main.reusedPairs, report.main.assignedEdges.length)
  assert.ok(again.main.routes.some(r => r.reused))
})

// 5. 换人试排：失败保留旧版（试排结果独立，不修改传入的旧排法）
check('试排失败时给出收不到座位，且旧主排不受影响', () => {
  const before = JSON.stringify(report.main)
  const outcome = trialRelay(seedRecords, low, report.main.assignedEdges, 'S1')
  assert.equal(outcome.plan.feasible, false)
  assert.equal(outcome.plan.uncovered[0].id, 'S2')
  assert.equal(JSON.stringify(report.main), before)
})

// 6. 容量上限的构造场景：一个好报信人最多只能带一人
function seat(id: string, name: string, x: number, depth: number, h = 1.2): Item {
  return { id, name, group: '后排', values: { kind: '演员', x, depth, height: h, width: 0 }, note: '' }
}
function stand(id: string, name: string, x: number, depth: number, h: number, w: number): Item {
  return { id, name, group: '障碍', values: { kind: '琴架', x, depth, height: h, width: w }, note: '' }
}

check('中转最多带一人：两个被挡座位争同一报信人时只能接上一个', () => {
  // A 在前排居中可直达且眼高足以越过琴架；B、C 在后排两侧都只能看见 A；琴架挡住它们对领奏的视线。
  const items = [
    seat('A', '前排甲', 0, 2.0, 1.5),
    seat('B', '后排乙', -0.4, 4.2, 1.2),
    seat('C', '后排丙', 0.4, 4.4, 1.18),
    stand('M', '中谱架', 0, 3.0, 1.3, 1.2),
  ]
  const params: Parameters = { cueHeight: 1.6, cueX: 0, angle: 60, clearance: 4 }
  const r = buildRelayReport(items, params, [])
  assert.equal(r.directIds.includes('A'), true)
  assert.equal(r.blockedIds.sort().join(','), 'B,C')
  // A 最多带 1 路，所以 B、C 中必有一个收不到
  assert.equal(r.main.assignedEdges.length, 1)
  assert.equal(r.main.uncovered.length, 1)
  assert.match(r.main.uncovered[0].reason, /带满|没有座位能看到它/)
})

check('两个报信人各带一路时全员可收到，缺席时改投另一人', () => {
  const items = [
    seat('A1', '前排左', -0.8, 2.0, 1.5),
    seat('A2', '前排右', 0.8, 2.0, 1.5),
    seat('B1', '后排左', -0.9, 4.2, 1.2),
    seat('B2', '后排右', 0.9, 4.4, 1.18),
    stand('M', '中谱架', 0, 3.0, 1.3, 1.4),
  ]
  const params: Parameters = { cueHeight: 1.6, cueX: 0, angle: 60, clearance: 4 }
  const r = buildRelayReport(items, params, [])
  assert.equal(r.main.feasible, true)
  const map = Object.fromEntries(r.main.assignedEdges.map(e => [e.toId, e.fromId]))
  assert.equal(map.B1, 'A1')
  assert.equal(map.B2, 'A2')
  // 备用：A1 缺席时，仅剩的 A2 最多带一路且已带 B2，B1 无人可换并明确报收不到
  const backup = r.backups.find(b => b.absentId === 'A1')!
  assert.equal(backup.feasible, false)
  assert.equal(backup.keptDirectCount, 1)
  assert.ok(backup.changedSeats.some(c => c.id === 'B1' && c.fromWatch === '前排左' && c.toWatch === '无人'))
  assert.equal(backup.uncovered.map(u => u.id).join(','), 'B1')
  assert.match(backup.uncovered[0].reason, /带满/)
})

check('缺席的座位不会出现在试排结果里', () => {
  const outcome = trialRelay(seedRecords, low, [], 'S5')
  const ids = outcome.plan.routes.map(r => r.seatId)
  assert.ok(!ids.includes('S5'))
})

check('常规应答全员直达时无需中转与备用排法', () => {
  const r = buildRelayReport(seedRecords, regular, [])
  assert.equal(r.blockedIds.length, 0)
  assert.equal(r.main.assignedEdges.length, 0)
  assert.equal(r.backups.length, 0)
  assert.equal(r.main.feasible, true)
})

console.log('\n全部 ' + passed + ' 项检查通过')
