export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type RelayEdge = {
  fromId: string
  fromName: string
  toId: string
  toName: string
  visible: boolean
  angle: number
  minGap: number | null
  crossedStand: string[]
  reason: string
}
export type RelayPassTarget = { id: string; name: string }
export type RelayRoute = {
  seatId: string
  seatName: string
  watchId: string
  watchName: string
  passTo: RelayPassTarget[]
  direct: boolean
  reused: boolean
  note: string
}
export type RelayUncovered = { id: string; name: string; reason: string }
export type RelayPlan = {
  feasible: boolean
  routes: RelayRoute[]
  uncovered: RelayUncovered[]
  reusedPairs: number
  assignedEdges: { fromId: string; toId: string }[]
}
export type RelayBackup = {
  absentId: string
  absentName: string
  feasible: boolean
  routes: RelayRoute[]
  uncovered: RelayUncovered[]
  changedSeats: { id: string; name: string; fromWatch: string; toWatch: string }[]
  keptDirectCount: number
  note: string
}
export type RelayReport = {
  directIds: string[]
  blockedIds: string[]
  edges: RelayEdge[]
  main: RelayPlan
  backups: RelayBackup[]
}
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result; relay?: RelayReport }
export type Handoff = { runId: string; at: string; note: string }
export type State = { items: Item[]; runs: Snapshot[]; handoffs: Handoff[]; role: Role }
