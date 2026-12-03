<script setup lang="ts">
import { computed, ref } from 'vue'
import type { RelayEdge, RelayPlan, Snapshot } from '../core/types'
import { CUE_NAME, MAX_IN, MAX_OUT, trialRelay } from '../domain/relay'
import { useWorkspace } from '../store'

const props = defineProps<{ run: Snapshot; readonly?: boolean }>()
const app = useWorkspace()
const absentId = ref('')
const trialOpen = ref(false)
const trialError = ref('')

const report = computed(() => props.run.relay)
const items = computed(() => app.state.items)
const runItems = computed(() => {
  const ids = new Set(props.run.inputs.map(entry => entry.split(' · ').at(-1) as string))
  const selected = items.value.filter(item => ids.has(item.id))
  return selected.length ? selected : items.value
})
const actors = computed(() => runItems.value.filter(item => item.values.kind === '演员'))

type TrialView = { plan: RelayPlan; absentName: string; edges: Map<string, RelayEdge> }
const trial = ref<TrialView | null>(null)

function runTrial() {
  trialError.value = ''
  if (!absentId.value || !report.value) return
  const absentName = actors.value.find(item => item.id === absentId.value)?.name ?? absentId.value
  const previous = report.value.main.assignedEdges
  try {
    const outcome = trialRelay(runItems.value, props.run.parameters, previous, absentId.value)
    const edges = new Map(outcome.edges.map(edge => [edge.fromId + '>' + edge.toId, edge]))
    trial.value = { plan: outcome.plan, absentName, edges }
    trialOpen.value = true
  } catch {
    trial.value = null
    trialError.value = '试排未完成，已保留主排与备用排法不变。'
  }
}

function clearTrial() {
  trial.value = null
  trialOpen.value = false
  absentId.value = ''
  trialError.value = ''
}
</script>

<template>
  <section v-if="report" class="panel relay-panel" data-testid="relay">
    <div class="actions">
      <h2>接力排法</h2>
      <StatusPill :tone="report.main.feasible ? 'good' : 'warn'">{{ report.main.feasible ? '主排可全员收到' : '主排存在收不到的座位' }}</StatusPill>
    </div>
    <p class="relay-rule">
      直达 {{ report.directIds.length }} 座照旧看{{ CUE_NAME }}；被挡 {{ report.blockedIds.length }} 座靠同伴点头接棒。
      每名演员最多带 {{ MAX_OUT }} 路、每个座位最多 {{ MAX_IN }} 路收信，沿用旧搭档 {{ report.main.reusedPairs }} 对。
    </p>

    <div class="table-scroll relay-main-table">
      <table aria-label="主排接力路线">
        <thead><tr><th scope="col">座位</th><th scope="col">先看谁</th><th scope="col">再往哪传</th><th scope="col">搭档</th><th scope="col">说明</th></tr></thead>
        <tbody>
          <tr v-for="route in report.main.routes" :key="route.seatId">
            <th scope="row">{{ route.seatName }}</th>
            <td>{{ route.watchName || '—' }}</td>
            <td>{{ route.passTo.length ? route.passTo.map(target => target.name).join('、') : '末端不传' }}</td>
            <td><StatusPill :tone="route.direct ? 'neutral' : route.reused ? 'good' : 'warn'">
              {{ route.direct ? '直达' : route.reused ? '旧搭档' : '新搭档' }}
            </StatusPill></td>
            <td>{{ route.note }}</td>
          </tr>
          <tr v-for="row in report.main.uncovered" :key="'lost-' + row.id" class="row-lost">
            <th scope="row">{{ row.name }}</th><td>无人</td><td>—</td><td><StatusPill tone="warn">收不到</StatusPill></td><td>{{ row.reason }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <details class="relay-detail">
      <summary>座位间可见性明细（琴架净空与偏角判定）</summary>
      <div class="table-scroll">
        <table aria-label="座位间可见性">
          <thead><tr><th scope="col">报信人</th><th scope="col">接棒人</th><th scope="col">判定</th><th scope="col">依据</th></tr></thead>
          <tbody>
            <tr v-for="edge in report.edges" :key="edge.fromId + edge.toId">
              <th scope="row">{{ edge.fromName }}</th><td>{{ edge.toName }}</td>
              <td><StatusPill :tone="edge.visible ? 'good' : 'warn'">{{ edge.visible ? '能看见' : '看不见' }}</StatusPill></td>
              <td>{{ edge.reason }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <h3>备用排法（中转演员缺席时）</h3>
    <div v-if="!report.backups.length" class="empty">主排没有中转演员，全部座位可直达领奏，无需备用排法。</div>
    <div v-else class="backup-list">
      <article v-for="backup in report.backups" :key="backup.absentId" class="backup-card" :class="{ infeasible: !backup.feasible }">
        <div class="actions">
          <strong>{{ backup.absentName }} 缺席</strong>
          <StatusPill :tone="backup.feasible ? 'good' : 'warn'">{{ backup.feasible ? '可全员收到' : '有座位收不到' }}</StatusPill>
        </div>
        <p>{{ backup.note }}</p>
        <ul class="backup-changes">
          <li v-for="change in backup.changedSeats" :key="change.id">{{ change.name }}：{{ change.fromWatch }} → {{ change.toWatch }}</li>
        </ul>
        <ul v-if="backup.uncovered.length" class="backup-lost">
          <li v-for="row in backup.uncovered" :key="row.id"><strong>{{ row.name }}</strong> 收不到：{{ row.reason }}</li>
        </ul>
        <details>
          <summary>查看该情形完整路线（{{ backup.routes.length }} 座）</summary>
          <ul class="backup-routes">
            <li v-for="route in backup.routes" :key="route.seatId">
              {{ route.seatName }} 看 {{ route.watchName || '无人' }}<span v-if="route.passTo.length">，传给 {{ route.passTo.map(target => target.name).join('、') }}</span>
            </li>
          </ul>
        </details>
      </article>
    </div>

    <form v-if="!readonly" class="relay-trial" novalidate @submit.prevent="runTrial">
      <h3>换人试排（不落盘）</h3>
      <p>假设某位演员缺席再排一次；试排失败时主排与备用排法原样保留。</p>
      <div class="trial-controls">
        <label class="field"><span>假设缺席</span>
          <select v-model="absentId">
            <option value="" disabled>选择演员</option>
            <option v-for="actor in actors" :key="actor.id" :value="actor.id">{{ actor.name }}</option>
          </select>
        </label>
        <AppButton primary type="submit" :disabled="app.state.role === 'reader' || !absentId">试排</AppButton>
        <AppButton v-if="trialOpen" type="button" @click="clearTrial">恢复主排</AppButton>
      </div>
      <p v-if="app.state.role === 'reader'" class="muted">访客不可试排，可查看已保存的主排与备用排法。</p>
      <p v-if="trialError" class="feedback" role="alert">{{ trialError }}</p>

      <div v-if="trial && trialOpen" class="trial-result" :class="{ infeasible: !trial.plan.feasible }">
        <div class="actions">
          <strong>试排结果 · {{ trial.absentName }} 缺席</strong>
          <StatusPill :tone="trial.plan.feasible ? 'good' : 'warn'">{{ trial.plan.feasible ? '可全员收到' : '有座位收不到' }}</StatusPill>
        </div>
        <p v-if="trial.plan.feasible" class="muted">本次为临时试排，未写入演算记录；保存新版需重新运行演算。</p>
        <div v-else class="trial-lost">
          <p class="feedback">试排失败，已保留旧版主排。该缺席会让以下座位收不到：</p>
          <ul>
            <li v-for="row in trial.plan.uncovered" :key="row.id"><strong>{{ row.name }}</strong>：{{ row.reason }}</li>
          </ul>
        </div>
        <div class="table-scroll">
          <table aria-label="试排接力路线">
            <thead><tr><th scope="col">座位</th><th scope="col">先看谁</th><th scope="col">再往哪传</th><th scope="col">可见性依据</th></tr></thead>
            <tbody>
              <tr v-for="route in trial.plan.routes" :key="route.seatId">
                <th scope="row">{{ route.seatName }}</th>
                <td>{{ route.watchName || '无人' }}</td>
                <td>{{ route.passTo.length ? route.passTo.map(target => target.name).join('、') : '末端不传' }}</td>
                <td>
                  <template v-if="route.watchId && route.watchId !== 'CUE'">
                    {{ trial.edges.get(route.watchId + '>' + route.seatId)?.reason ?? '—' }}
                  </template>
                  <template v-else-if="route.watchId === 'CUE'">直达{{ CUE_NAME }}</template>
                  <template v-else>—</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </form>
  </section>
  <section v-else class="panel relay-panel"><h2>接力排法</h2><p class="empty">这份演算保存于接力功能上线前，重新运行一次演算即可生成主排与备用排法。</p></section>
</template>
