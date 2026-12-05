<script setup lang="ts">
import { ref, watch } from 'vue'
import type { CharacterLoadoutRankingResult } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const props = defineProps<{
  slotIndex: number
}>()

const store = useLabStore()
const rankTab = ref<'motives' | 'suits' | 'revelations' | 'substats'>('motives')
const loading = ref(false)
const result = ref<CharacterLoadoutRankingResult | null>(null)

async function refreshRanking() {
  loading.value = true
  try {
    result.value = await store.runLoadoutRankingForSlot(props.slotIndex)
  } finally {
    loading.value = false
  }
}

function equipMotive(id: string) {
  const m = store.team.value[props.slotIndex]
  if (!m) return
  m.motiveId = id
  refreshRanking()
}

function equipSuit(id: string) {
  const m = store.team.value[props.slotIndex]
  if (!m) return
  m.suitId = id
  m.suitPieceCount = 4
  refreshRanking()
}

function equipRevelation(id: string) {
  const m = store.team.value[props.slotIndex]
  if (!m) return
  m.revelationId = id
  refreshRanking()
}

function applyBestAll() {
  const m = store.team.value[props.slotIndex]
  const best = result.value?.bestLoadout
  if (!m || !best) return
  if (best.motiveId) m.motiveId = best.motiveId
  if (best.suitId) {
    m.suitId = best.suitId
    m.suitPieceCount = 4
  }
  if (best.revelationId) m.revelationId = best.revelationId
  refreshRanking()
}

watch(
  () => [props.slotIndex, store.team.value[props.slotIndex]?.characterId, store.enemyId.value],
  () => {
    refreshRanking()
  },
  { immediate: true },
)
</script>

<template>
  <div class="rank-panel">
    <div class="rank-top-bar">
      <div class="rank-tabs">
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': rankTab === 'motives' }"
          @click="rankTab = 'motives'"
        >
          动机排行（{{ result?.motives.length ?? 0 }}）
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': rankTab === 'suits' }"
          @click="rankTab = 'suits'"
        >
          演绎套装排行（{{ result?.suits.length ?? 0 }}）
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': rankTab === 'revelations' }"
          @click="rankTab = 'revelations'"
        >
          启示排行（{{ result?.revelations.length ?? 0 }}）
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': rankTab === 'substats' }"
          @click="rankTab = 'substats'"
        >
          副词条收益排行（13）
        </button>
      </div>

      <div style="display: flex; gap: 6px; align-items: center">
        <button type="button" class="btn btn-sm" :disabled="loading" @click="refreshRanking">
          {{ loading ? '测算中...' : '刷新排行' }}
        </button>
        <button
          v-if="result"
          type="button"
          class="btn btn-sm btn-primary"
          @click="applyBestAll"
        >
          ⚡ 一键自动择优（{{ result.bestLoadout.combinedDps.toLocaleString() }} DPS ·
          {{ result.bestLoadout.combinedDeltaPct >= 0 ? '+' : '' }}{{ result.bestLoadout.combinedDeltaPct }}%）
        </button>
      </div>
    </div>

    <p v-if="result" class="muted rank-note">
      基于当前 4 人小队与当前排轴逐项替换重算（当前基准：{{ result.baselineDps.toLocaleString() }} DPS），Web Worker 纯前端实时求解。
    </p>

    <div v-if="loading && !result" class="muted" style="padding: 20px; text-align: center">
      正在测算全量装备与副词条排行...
    </div>

    <!-- 1. Motives Ranking -->
    <div v-else-if="result && rankTab === 'motives'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>同职业动机</th>
            <th>星级 / Lv.80 攻</th>
            <th>全队期望 DPS</th>
            <th>相对当前 / 强度条</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, idx) in result.motives" :key="item.id" :class="{ 'row-current': item.isCurrent }">
            <td><strong>#{{ idx + 1 }}</strong></td>
            <td>
              <div class="item-cell">
                <img :src="item.iconUrl" class="rank-ic" alt="" loading="lazy" />
                <div>
                  <strong>{{ item.name }}</strong>
                  <div class="muted rank-desc">{{ item.desc }}</div>
                </div>
              </div>
            </td>
            <td style="white-space: nowrap">
              <span style="color: #d97706">{{ '★'.repeat(item.rarity) }}</span> · {{ item.atkLv80 }}
            </td>
            <td><strong>{{ item.dps.toLocaleString() }}</strong></td>
            <td style="min-width: 170px">
              <div class="bar-cell">
                <div class="progress-track" style="flex: 1">
                  <div class="progress-fill" :style="{ width: `${item.pctOfBest}%`, background: idx === 0 ? 'var(--gold)' : 'var(--accent)' }" />
                </div>
                <span class="pct-val" :class="item.deltaDps >= 0 ? 'pos' : 'neg'">
                  {{ item.pctOfBaseline.toFixed(1) }}%
                </span>
              </div>
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" @click="equipMotive(item.id)">装配</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 2. 演绎 Suits Ranking -->
    <div v-else-if="result && rankTab === 'suits'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>演绎 4 件套</th>
            <th>阈值门槛</th>
            <th>全队期望 DPS</th>
            <th>相对当前 / 强度条</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, idx) in result.suits" :key="item.id" :class="{ 'row-current': item.isCurrent }">
            <td><strong>#{{ idx + 1 }}</strong></td>
            <td>
              <div class="item-cell">
                <img v-if="item.iconUrl" :src="item.iconUrl" class="rank-ic" alt="" loading="lazy" />
                <div>
                  <strong>{{ item.name }}</strong>
                  <div class="muted rank-desc">{{ item.effectText }}</div>
                </div>
              </div>
            </td>
            <td style="white-space: nowrap">
              <span
                v-if="item.thresholdDesc"
                class="pill"
                :class="item.thresholdMet ? 'pill-success' : 'pill-danger'"
              >
                {{ item.thresholdDesc }}（{{ item.thresholdMet ? '达标' : '未达' }}）
              </span>
              <span v-else class="muted">无阈值</span>
            </td>
            <td><strong>{{ item.dps.toLocaleString() }}</strong></td>
            <td style="min-width: 170px">
              <div class="bar-cell">
                <div class="progress-track" style="flex: 1">
                  <div class="progress-fill" :style="{ width: `${item.pctOfBest}%`, background: idx === 0 ? 'var(--gold)' : 'var(--accent)' }" />
                </div>
                <span class="pct-val" :class="item.deltaDps >= 0 ? 'pos' : 'neg'">
                  {{ item.pctOfBaseline.toFixed(1) }}%
                </span>
              </div>
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" @click="equipSuit(item.id)">装配</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 3. 启示 Revelations Ranking -->
    <div v-else-if="result && rankTab === 'revelations'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>启示（5 号位）</th>
            <th>主属性 / 研读副词条</th>
            <th>全队期望 DPS</th>
            <th>相对当前 / 强度条</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, idx) in result.revelations" :key="item.id" :class="{ 'row-current': item.isCurrent }">
            <td><strong>#{{ idx + 1 }}</strong></td>
            <td>
              <div class="item-cell">
                <img :src="item.iconUrl" class="rank-ic" alt="" loading="lazy" />
                <div>
                  <strong>{{ item.name }}</strong>
                  <div class="muted rank-desc">{{ item.passiveText }}</div>
                </div>
              </div>
            </td>
            <td style="font-size: 11px">
              <div><strong>{{ item.mainStatLabel }}</strong></div>
              <div class="muted">{{ item.substatLabels.join(' / ') }}</div>
            </td>
            <td><strong>{{ item.dps.toLocaleString() }}</strong></td>
            <td style="min-width: 170px">
              <div class="bar-cell">
                <div class="progress-track" style="flex: 1">
                  <div class="progress-fill" :style="{ width: `${item.pctOfBest}%`, background: idx === 0 ? 'var(--gold)' : 'var(--accent)' }" />
                </div>
                <span class="pct-val" :class="item.deltaDps >= 0 ? 'pos' : 'neg'">
                  {{ item.pctOfBaseline.toFixed(1) }}%
                </span>
              </div>
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" @click="equipRevelation(item.id)">装配</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 4. Substats Marginal Ranking -->
    <div v-else-if="result && rankTab === 'substats'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>副词条</th>
            <th>追加 +3 词条 DPS 增量</th>
            <th>提升幅度</th>
            <th>相对权重（最高 = 100%）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, idx) in result.substats" :key="row.key">
            <td><strong>#{{ idx + 1 }}</strong></td>
            <td><strong>{{ row.label }}</strong></td>
            <td>+{{ row.dpsGain.toLocaleString() }}</td>
            <td class="pos">+{{ row.pctGain.toFixed(2) }}%</td>
            <td style="width: 42%">
              <div class="bar-cell">
                <div class="progress-track" style="flex: 1">
                  <div class="progress-fill" :style="{ width: `${row.normalized}%`, background: idx === 0 ? 'var(--gold)' : 'var(--accent)' }" />
                </div>
                <span class="pct-val">{{ row.normalized }}%</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.rank-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.rank-top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rank-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.rank-note {
  margin: 0;
  font-size: 12px;
}
.rank-table-wrap {
  max-height: 520px;
  overflow: auto;
}
.row-current {
  background: var(--accent-soft);
}
.item-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rank-ic {
  width: 34px;
  height: 34px;
  object-fit: cover;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  flex-shrink: 0;
}
.rank-desc {
  font-size: 11px;
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pct-val {
  min-width: 48px;
  text-align: right;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pos {
  color: var(--success);
}
.neg {
  color: var(--danger);
}
</style>
