import { cueDepth, lineCrossings, point, sightAngle, type Point } from './analysis'
import type {
  Item, Parameters, RelayBackup, RelayEdge, RelayPlan, RelayReport, RelayRoute,
} from '../core/types'

export const CUE_ID = 'CUE'
export const CUE_NAME = '领奏'
/** 中转演员最多带一人（向外报信最多一路）。 */
export const MAX_OUT = 1
/** 一个座位最多两手收到（向里收信最多两路来源）。 */
export const MAX_IN = 2

type NamedSeat = Point & { item: Item }

function cuePoint(parameters: Parameters): Point {
  return {
    item: {} as Item,
    x: Number(parameters.cueX),
    depth: cueDepth,
    height: Number(parameters.cueHeight),
    width: 0,
  }
}

/** 报信人（领奏或前排演员）能否直达座位：同一次插值检查，同时按偏角识别极侧位。 */
function directVisible(seat: Point, cue: Point, stands: Point[], maxAngle: number, minClearance: number): boolean {
  if (seat.depth <= cueDepth) return false
  if (sightAngle(cue, seat) > maxAngle) return false
  const crossings = lineCrossings(cue, seat, stands, cueDepth)
  return !crossings.some(row => row.gap < minClearance)
}

/** 两个座位之间的视线边：报信人深度必须更靠前，检查琴架净空和相对偏角。 */
function buildEdge(from: Point, to: Point, stands: Point[], maxAngle: number, minClearance: number): RelayEdge {
  const angle = sightAngle(from, to)
  const base = {
    fromId: from.item.id, fromName: from.item.name,
    toId: to.item.id, toName: to.item.name, angle,
  }
  if (from.depth >= to.depth) {
    return { ...base, visible: false, minGap: null, crossedStand: [], reason: '报信人不在更前排，无法接力' }
  }
  if (angle > maxAngle) {
    return { ...base, visible: false, minGap: null, crossedStand: [], reason: '相对偏角 ' + angle.toFixed(1) + '° 超过建议 ' + maxAngle + '°' }
  }
  const crossings = lineCrossings(from, to, stands, from.depth)
  const nearest = crossings[0]
  if (nearest && nearest.gap < minClearance) {
    return {
      ...base, visible: false, minGap: nearest.gap,
      crossedStand: crossings.map(row => row.stand.item.name),
      reason: nearest.stand.item.name + '净空仅 ' + nearest.gap.toFixed(1) + ' cm，低于 ' + minClearance + ' cm',
    }
  }
  const gapText = nearest ? nearest.stand.item.name + '上方净空 ' + nearest.gap.toFixed(1) + ' cm' : '连线未穿过琴架'
  return {
    ...base, visible: true,
    minGap: nearest ? nearest.gap : null,
    crossedStand: crossings.map(row => row.stand.item.name),
    reason: gapText + '，偏角 ' + angle.toFixed(1) + '°',
  }
}

function buildEdges(seats: Point[], stands: Point[], maxAngle: number, minClearance: number): RelayEdge[] {
  const edges: RelayEdge[] = []
  for (const to of seats) {
    for (const from of seats) {
      if (from.item.id === to.item.id) continue
      edges.push(buildEdge(from, to, stands, maxAngle, minClearance))
    }
  }
  return edges
}

type PlanOptions = {
  preference?: { fromId: string; toId: string }[]
  absentId?: string
}

function prefKey(fromId: string, toId: string) {
  return fromId + '>' + toId
}

/**
 * 排接力：直达座位照旧看领奏；被挡座位按约束回溯选报信人。
 * 约束：每个演员最多向外带 MAX_OUT 路，每个座位最多 MAX_IN 路来源。
 * 目标：先保证人人能收到，再尽量沿用旧搭档（preference），最后选净空最大的边。
 */
export function planRelay(items: Item[], parameters: Parameters, options: PlanOptions = {}): RelayPlan {
  const maxAngle = Number(parameters.angle)
  const minClearance = Number(parameters.clearance)
  const cue = cuePoint(parameters)
  const stands = items.filter(item => item.values.kind === '琴架').map(point)
  const allSeats = items.filter(item => item.values.kind === '演员').map(point) as NamedSeat[]
  const seats = allSeats.filter(seat => seat.item.id !== options.absentId)
  const absentId = options.absentId
  const directIds = new Set(seats.filter(seat => directVisible(seat, cue, stands, maxAngle, minClearance)).map(seat => seat.item.id))
  const edges = buildEdges(seats, stands, maxAngle, minClearance)
  const visibleEdges = edges.filter(edge => edge.visible)
  const preference = new Set((options.preference ?? []).map(edge => prefKey(edge.fromId, edge.toId)))

  const blocked = seats.filter(seat => !directIds.has(seat.item.id))
    .sort((a, b) => a.depth - b.depth || a.item.id.localeCompare(b.item.id))

  const assignment = new Map<string, string>()
  const outCount = new Map<string, number>()
  const inCount = new Map<string, number>()
  let best: { map: Map<string, string>; uncovered: number; changes: number; quality: number } | null = null

  function gapScore(edge: RelayEdge) {
    return edge.minGap === null ? 999 : edge.minGap
  }

  function dfs(index: number, uncovered: number, changes: number, quality: number) {
    if (best && uncovered > best.uncovered) return
    if (index === blocked.length) {
      if (!best
        || uncovered < best.uncovered
        || (uncovered === best.uncovered && changes < best.changes)
        || (uncovered === best.uncovered && changes === best.changes && quality > best.quality)) {
        best = { map: new Map(assignment), uncovered, changes, quality }
      }
      return
    }
    const seat = blocked[index]
    const candidates = visibleEdges
      .filter(edge => edge.toId === seat.item.id)
      .filter(edge => !absentId || edge.fromId !== absentId)
      .map(edge => {
        const usedOut = outCount.get(edge.fromId) ?? 0
        const usedIn = inCount.get(edge.toId) ?? 0
        return { edge, usedOut, usedIn, kept: preference.has(prefKey(edge.fromId, edge.toId)) }
      })
      .filter(row => row.usedOut < MAX_OUT && row.usedIn < MAX_IN)
      .sort((a, b) => Number(b.kept) - Number(a.kept)
        || gapScore(b.edge) - gapScore(a.edge)
        || a.edge.angle - b.edge.angle
        || a.edge.fromId.localeCompare(b.edge.fromId))

    for (const row of candidates) {
      assignment.set(seat.item.id, row.edge.fromId)
      outCount.set(row.edge.fromId, row.usedOut + 1)
      inCount.set(seat.item.id, row.usedIn + 1)
      dfs(index + 1, uncovered, changes + (row.kept ? 0 : 1), quality + gapScore(row.edge))
      outCount.set(row.edge.fromId, row.usedOut)
      inCount.set(seat.item.id, row.usedIn)
      assignment.delete(seat.item.id)
    }
    dfs(index + 1, uncovered + 1, changes, quality)
  }

  dfs(0, 0, 0, 0)
  const chosen = best ?? { map: new Map<string, string>(), uncovered: blocked.length, changes: 0, quality: 0 }
  const nameOf = new Map(seats.map(seat => [seat.item.id, seat.item.name]))

  const uncovered = blocked
    .filter(seat => !chosen.map.has(seat.item.id))
    .map(seat => {
      const reachable = visibleEdges.filter(edge => edge.toId === seat.item.id)
      let reason: string
      if (!reachable.length) {
        const failed = edges.filter(edge => edge.toId === seat.item.id).sort((a, b) => a.angle - b.angle)[0]
        reason = failed ? '没有座位能看到它（' + failed.reason + '）' : '没有可接力的前排座位'
      } else {
        reason = '可达报信人都已带满（每人最多 ' + MAX_OUT + ' 路，每座最多收 ' + MAX_IN + ' 路）'
      }
      return { id: seat.item.id, name: seat.item.name, reason }
    })

  const passMap = new Map<string, string[]>()
  for (const [toId, fromId] of chosen.map) {
    passMap.set(fromId, [...(passMap.get(fromId) ?? []), toId])
  }

  const routes: RelayRoute[] = seats.map(seat => {
    const id = seat.item.id
    if (directIds.has(id)) {
      const targets = (passMap.get(id) ?? []).map(target => ({ id: target, name: nameOf.get(target) ?? target }))
      return {
        seatId: id, seatName: seat.item.name, watchId: CUE_ID, watchName: CUE_NAME,
        passTo: targets, direct: true, reused: false,
        note: targets.length ? '看' + CUE_NAME + '，再点头传给 ' + targets.map(target => target.name).join('、') : '可直达' + CUE_NAME,
      }
    }
    const watchId = chosen.map.get(id)
    if (!watchId) {
      return {
        seatId: id, seatName: seat.item.name, watchId: '', watchName: '',
        passTo: [], direct: false, reused: false, note: '本轮无人可报信',
      }
    }
    const targets = (passMap.get(id) ?? []).map(target => ({ id: target, name: nameOf.get(target) ?? target }))
    const kept = preference.has(prefKey(watchId, id))
    return {
      seatId: id, seatName: seat.item.name, watchId, watchName: nameOf.get(watchId) ?? watchId,
      passTo: targets, direct: false, reused: kept,
      note: targets.length
        ? '先看 ' + (nameOf.get(watchId) ?? watchId) + ' 的点头，再往 ' + targets.map(target => target.name).join('、') + ' 传'
        : '看 ' + (nameOf.get(watchId) ?? watchId) + ' 的点头接棒，末端不再外传',
    }
  }).sort((a, b) => a.seatId.localeCompare(b.seatId))

  return {
    feasible: uncovered.length === 0,
    routes,
    uncovered,
    reusedPairs: [...chosen.map].filter(([toId, fromId]) => preference.has(prefKey(fromId, toId))).length,
    assignedEdges: [...chosen.map].map(([toId, fromId]) => ({ fromId, toId })),
  }
}

function edgeTable(items: Item[], parameters: Parameters, absentId?: string): RelayEdge[] {
  const maxAngle = Number(parameters.angle)
  const minClearance = Number(parameters.clearance)
  const stands = items.filter(item => item.values.kind === '琴架').map(point)
  const seats = items.filter(item => item.values.kind === '演员')
    .map(point)
    .filter(seat => seat.item.id !== absentId)
  return buildEdges(seats, stands, maxAngle, minClearance)
}

/** 主排与每个中转缺席时的备用排法一起生成；备用排法让直达座位照旧。 */
export function buildRelayReport(items: Item[], parameters: Parameters, previousEdges: { fromId: string; toId: string }[]): RelayReport {
  const cue = cuePoint(parameters)
  const maxAngle = Number(parameters.angle)
  const minClearance = Number(parameters.clearance)
  const stands = items.filter(item => item.values.kind === '琴架').map(point)
  const seats = items.filter(item => item.values.kind === '演员').map(point)
  const direct = new Set(seats.filter(seat => directVisible(seat, cue, stands, maxAngle, minClearance)).map(seat => seat.item.id))
  const directIds = seats.filter(seat => direct.has(seat.item.id)).map(seat => seat.item.id)
  const blockedIds = seats.filter(seat => !direct.has(seat.item.id)).map(seat => seat.item.id)

  const main = planRelay(items, parameters, { preference: previousEdges })
  const relayActors = new Set(main.assignedEdges.map(edge => edge.fromId))
  const nameOf = new Map(seats.map(seat => [seat.item.id, seat.item.name]))

  const backups: RelayBackup[] = [...relayActors].sort().map(absentId => {
    const backup = planRelay(items, parameters, { preference: previousEdges, absentId })
    const mainRoute = new Map(main.routes.map(route => [route.seatId, route]))
    const changedSeats = backup.routes
      .filter(route => {
        const old = mainRoute.get(route.seatId)
        return old && old.watchId !== route.watchId
      })
      .map(route => {
        const old = mainRoute.get(route.seatId)!
        return {
          id: route.seatId, name: route.seatName,
          fromWatch: old.watchName, toWatch: route.watchName || '无人',
        }
      })
    const keptDirectCount = backup.routes.filter(route => route.direct && directIds.includes(route.seatId)).length
    return {
      absentId,
      absentName: nameOf.get(absentId) ?? absentId,
      feasible: backup.feasible,
      routes: backup.routes,
      uncovered: backup.uncovered,
      changedSeats,
      keptDirectCount,
      note: backup.feasible
        ? '直达 ' + keptDirectCount + ' 座照旧，' + changedSeats.length + ' 座换搭档'
        : backup.uncovered.map(row => row.name + '收不到').join('；'),
    }
  })

  return { directIds, blockedIds, edges: edgeTable(items, parameters), main, backups }
}

/** 换人试排：在某演员缺席的假设下重排；失败原因由返回计划的 uncovered 给出。 */
export function trialRelay(items: Item[], parameters: Parameters, previousEdges: { fromId: string; toId: string }[], absentId: string) {
  const plan = planRelay(items, parameters, { preference: previousEdges, absentId })
  return { plan, edges: edgeTable(items, parameters, absentId) }
}
