import { evaluate } from '../domain/analysis'
import { buildRelayReport } from '../domain/relay'
import type { Item, Parameters, Snapshot } from './types'

export function createSnapshot(items: Item[], values: Parameters, scenario: string, previousEdges: { fromId: string; toId: string }[] = []): Snapshot {
  const inputs = items.map(item => item.name + ' · ' + item.id)
  const parameters = { ...values }
  return {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    scenario, parameters, inputs,
    result: evaluate(items, parameters),
    relay: buildRelayReport(items, parameters, previousEdges),
  }
}
