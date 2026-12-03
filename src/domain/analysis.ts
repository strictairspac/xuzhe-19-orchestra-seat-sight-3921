import type { Finding, Item, Parameters, Result } from '../core/types'

export const cueDepth = 0.5

export type Point = {
  item: Item
  x: number
  depth: number
  height: number
  width: number
}

export function point(item: Item): Point {
  return {
    item, x: Number(item.values.x), depth: Number(item.values.depth),
    height: Number(item.values.height), width: Number(item.values.width),
  }
}

export type LineSource = { x: number; depth: number; height: number }
export type StandCrossing = { stand: Point; gap: number }

/** 三维视线在每个琴架深度插值，命中横向半宽即返回净空（cm，可为负表示被压）。 */
export function lineCrossings(source: LineSource, target: LineSource, stands: Point[], minDepth: number): StandCrossing[] {
  return stands.flatMap(stand => {
    if (stand.depth <= minDepth || stand.depth >= target.depth) return []
    const span = target.depth - minDepth
    if (span <= 0) return []
    const ratio = (stand.depth - minDepth) / span
    const xAtStand = source.x + ratio * (target.x - source.x)
    if (Math.abs(xAtStand - stand.x) > stand.width) return []
    const gap = (source.height + ratio * (target.height - source.height) - stand.height) * 100
    return [{ stand, gap }]
  }).sort((a, b) => a.gap - b.gap)
}

export function sightAngle(source: LineSource, target: LineSource): number {
  return Math.atan2(Math.abs(target.x - source.x), Math.max(.01, target.depth - source.depth)) * 180 / Math.PI
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const cueX = Number(parameters.cueX)
  const cueHeight = Number(parameters.cueHeight)
  const minClearance = Number(parameters.clearance)
  const maxAngle = Number(parameters.angle)
  const stands = items.filter(item => item.values.kind === '琴架').map(point)
  const seats = items.filter(item => item.values.kind === '演员').map(point)
  const seen = seats.map(seat => {
    const cue = { x: cueX, depth: cueDepth, height: cueHeight }
    const angle = sightAngle(cue, seat)
    const crossings = lineCrossings(cue, seat, stands, cueDepth)
    const nearest = crossings[0]
    const blocked = nearest && nearest.gap < minClearance
    const wrongAngle = angle > maxAngle || seat.depth <= cueDepth
    const warnings = [blocked ? nearest.stand.item.name + '净空 ' + nearest.gap.toFixed(1) + ' cm' : '', wrongAngle ? '偏角或纵深超出建议' : ''].filter(Boolean)
    const finding: Finding = {
      id: seat.item.id, title: seat.item.name,
      detail: warnings.length ? warnings.join('，') : nearest ? nearest.stand.item.name + '上方通过' : '视线未穿过琴架横向范围',
      value: warnings.length ? '需调整' : '清晰', tone: warnings.length ? 'warn' : 'good',
    }
    return { angle, finding, seat }
  })
  const count = seen.filter(row => row.finding.tone === 'warn').length
  return {
    headline: !seats.length ? '没有演员座位' : count ? count + ' 个座位需调整' : '所有入选座位视线清晰',
    summary: '以领奏提示点为起点，分别检查演员眼高连线和琴架交点。横向偏角用于补充判断。',
    metrics: [
      { label: '演员座位', value: String(seats.length), detail: '纳入本轮检查' },
      { label: '琴架点位', value: String(stands.length), detail: '按纵深检查交点' },
      { label: '待调整', value: String(count), detail: '净空或偏角未过线' },
    ],
    findings: seen.map(row => row.finding),
    plot: { title: '各座位相对提示点的偏角', unit: '°', variant: 'range', marks: seen.map(row => ({ label: row.seat.item.name, value: row.angle, limit: maxAngle })) },
  }
}
