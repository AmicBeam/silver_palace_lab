<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GEAR_SLOTS, equipGear, formatGearAttribute, getEquippedGear, getRevelationResearchEffects } from '@sp-lab/engine'
import type { CharacterLoadoutRankingResult, RevelationRankItem, RevelationResearchRankItem, SuitRankItem, TeamMemberBuild } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import LoadoutRankComparison from './LoadoutRankComparison.vue'

const props = defineProps<{
  slotIndex: number
}>()

const store = useLabStore()
const rankTab = ref<'motives' | 'suits' | 'revelations' | 'researchNotes'>('motives')
const loading = ref(false)
const result = ref<CharacterLoadoutRankingResult | null>(null)
const cycleOnly = computed(() => store.rotationSettings.value.mode === 'opening_cycle')
const dpsHeading = computed(() => cycleOnly.value ? '全队循环轮 DPS'
  : store.rotationSettings.value.mode === 'repeatable' ? '全队首轮 DPS' : '全队期望 DPS')
const mixedGearStats = computed(() => {
  const item = result.value?.suits.find(({ id }) => id === 'mixed')
  const member = store.team.value[props.slotIndex]
  if (!item?.gearIds || !member) return []
  return getEquippedGear({ ...member, gearIds: item.gearIds, gearRefinements: item.gearRefinements })
    .filter(({ slot }) => slot !== '头部')
    .map((piece) => ({
      slot: piece.slot,
      position: GEAR_SLOTS.indexOf(piece.slot) + 1,
      name: piece.name,
      stats: piece.sub.map((stat) => formatGearAttribute(stat)).map(({ label, valueText }) => `${label} ${valueText}`).join(' / '),
    }))
})
const noImprovementLabel = computed(() => {
  const ranks = result.value
  if (ranks) {
    const gains = [
      ...ranks.motives.filter(({ stockIssue }) => !stockIssue),
      ...ranks.suits.filter(({ stockIssue }) => !stockIssue),
      ...ranks.revelations.filter(({ stockIssue }) => !stockIssue),
      ...ranks.researchNotes,
    ].filter((item) => item.deltaDps > 0)
    if (gains.length && gains.every((item) => item.rotationCheck?.label === '循环自检未通过')) {
      return '暂无可循环的提升'
    }
  }
  return '暂无可直接替换的提升'
})

async function refreshRanking() {
  loading.value = true
  try {
    result.value = await store.runLoadoutRankingForSlot(props.slotIndex)
  } finally {
    loading.value = false
  }
}

function equipMotive(id: string, refinement: number) {
  const m = store.team.value[props.slotIndex]
  if (!m) return
  m.motiveId = id
  m.motiveRefinement = refinement
  refreshRanking()
}

function applyRankedGear(member: TeamMemberBuild, candidate: Pick<TeamMemberBuild, 'gearIds' | 'gearRefinements'>) {
  if (!candidate.gearIds) return
  equipGear(member, getEquippedGear({ ...member, gearIds: candidate.gearIds, gearRefinements: candidate.gearRefinements }))
}

function equipSuit(candidate: SuitRankItem) {
  const m = store.team.value[props.slotIndex]
  if (!m || !candidate.gearIds) return
  applyRankedGear(m, candidate)
  refreshRanking()
}

function equipRevelation(item: RevelationRankItem) {
  const m = store.team.value[props.slotIndex]
  if (!m) return
  m.revelationId = item.id
  m.revelationStudyLevels = [...item.studyLevels]
  m.revelationResearch = item.research?.map((entry) => entry && { ...entry })
  refreshRanking()
}

function equipResearch(item: RevelationResearchRankItem) {
  const member = store.team.value[props.slotIndex]
  if (!member) return
  member.revelationResearch = item.research.map((entry) => entry && { ...entry })
  refreshRanking()
}

function applyBestAll() {
  const m = store.team.value[props.slotIndex]
  const best = result.value?.bestLoadout
  if (!m || !best?.improved) return
  if (best.motiveId) {
    m.motiveId = best.motiveId
    m.motiveRefinement = best.motiveRefinement
  }
  applyRankedGear(m, best)
  m.revelationId = best.revelationId
  m.revelationStudyLevels = [...best.revelationStudyLevels]
  m.revelationResearch = best.revelationResearch?.map((entry) => entry && { ...entry })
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
          行装排行（{{ result?.suits.length ?? 0 }}）
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': rankTab === 'revelations' }"
          @click="rankTab = 'revelations'"
        >
          启示排行（{{ result?.revelations.length ?? 0 }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': rankTab === 'researchNotes' }"
          @click="rankTab = 'researchNotes'">
          附记排行（{{ result?.researchNotes.length ?? 0 }}）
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
          :disabled="loading || !result.bestLoadout.improved"
          @click="applyBestAll"
        >
          <template v-if="result.bestLoadout.improved">
            ⚡ 一键自动择优（{{ result.bestLoadout.combinedDps.toLocaleString() }} DPS · +{{ result.bestLoadout.combinedDeltaPct }}%）
          </template>
          <template v-else>{{ noImprovementLabel }}</template>
        </button>
      </div>
    </div>

    <p v-if="result" class="muted rank-note">
      {{ cycleOnly ? '循环轮基准' : '当前排轴基准' }} {{ result.baselineDps.toLocaleString() }} DPS。动机按所列共感试算，行装沿用各部位等级和品质，启示沿用当前星级，附记沿用各槽当前强化等级。
    </p>

    <div v-if="loading && !result" class="muted" style="padding: 20px; text-align: center">
      正在测算装备排行…
    </div>
    <p v-else-if="cycleOnly && !result" class="muted rank-note">请在时间轴上设置循环起点后再进行装备择优。</p>

    <!-- 1. Motives Ranking -->
    <div v-else-if="result && rankTab === 'motives'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>同身份动机</th>
            <th>星级 / Lv.80 攻</th>
            <th>{{ dpsHeading }}</th>
            <th>相对当前 / 校验</th>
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
                  <span class="muted motive-refinement">共感 {{ item.refinement }}</span>
                  <div class="muted rank-desc" :title="item.desc">{{ item.desc }}</div>
                </div>
              </div>
            </td>
            <td style="white-space: nowrap">
              <span style="color: #d97706">{{ '★'.repeat(item.rarity) }}</span> · {{ item.atkLv80 }}
            </td>
            <td class="rank-dps" :class="{ muted: item.rotationCheck }">
              <strong>{{ item.dps.toLocaleString() }}</strong>
            </td>
            <td class="rank-comparison">
              <LoadoutRankComparison :item="item" :first="idx === 0" />
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" :disabled="loading" @click="equipMotive(item.id, item.refinement)">
                {{ item.rotationCheck ? '试配' : '装配' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- 2. 行装 Suits Ranking -->
    <div v-else-if="result && rankTab === 'suits'" class="rank-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>行装</th>
            <th>阈值门槛</th>
            <th>{{ dpsHeading }}</th>
            <th>相对当前 / 校验</th>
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
                  <template v-if="item.id === 'mixed'">
                    <div v-for="part in mixedGearStats" :key="part.slot" class="muted rank-desc" :title="part.name">
                      {{ part.position }}号位 {{ part.slot }} · {{ part.stats }}
                    </div>
                  </template>
                  <div v-else class="muted rank-desc suit-effect" :title="item.effectText">{{ item.effectText }}</div>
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
            <td class="rank-dps" :class="{ muted: item.rotationCheck }">
              <strong>{{ item.dps.toLocaleString() }}</strong>
            </td>
            <td class="rank-comparison">
              <LoadoutRankComparison :item="item" :first="idx === 0" />
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" :disabled="loading" @click="equipSuit(item)">
                {{ item.rotationCheck ? '试配' : '装配' }}
              </button>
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
            <th>主属性 / 精炼 / 附记</th>
            <th>{{ dpsHeading }}</th>
            <th>相对当前 / 校验</th>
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
                  <span class="muted"> · {{ item.rarity }}★</span>
                  <div class="muted rank-desc" :title="item.passiveText">{{ item.passiveText }}</div>
                </div>
              </div>
            </td>
            <td style="font-size: 11px">
              <div><strong>{{ item.mainStatLabel }}</strong></div>
              <div class="muted">{{ item.substatLabels.join(' / ') }}</div>
              <div class="muted">
                精炼 {{ item.studyLevels.slice(0, item.substatLabels.length).map((level) => `Lv.${level}`).join(' / ') }}
                <template v-if="item.research">{{ getRevelationResearchEffects(item.research).map(({ label }) => label).join(' · ') }}</template>
              </div>
            </td>
            <td class="rank-dps" :class="{ muted: item.rotationCheck }">
              <strong>{{ item.dps.toLocaleString() }}</strong>
            </td>
            <td class="rank-comparison">
              <LoadoutRankComparison :item="item" :first="idx === 0" />
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" :disabled="loading" @click="equipRevelation(item)">
                {{ item.rotationCheck ? '试配' : '装配' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="result && rankTab === 'researchNotes'" class="rank-table-wrap">
      <p v-if="!result.researchNotes.length" class="muted rank-note">
        {{ store.team.value[props.slotIndex]?.revelationId ? '选择至少一条附记后可查看同等级替换排行。' : '装配启示后可查看附记排行。' }}
      </p>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>附记与强化等级</th>
            <th>附记槽</th>
            <th>{{ dpsHeading }}</th>
            <th>相对当前 / 校验</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(item, idx) in result.researchNotes" :key="item.id" :class="{ 'row-current': item.isCurrent }">
            <td><strong>#{{ idx + 1 }}</strong></td>
            <td><strong>{{ item.label }}</strong> <span v-if="!item.label.endsWith(` ${item.rankLabel}`)" class="muted">· {{ item.rankLabel }}</span></td>
            <td>{{ item.slot + 1 }}</td>
            <td class="rank-dps" :class="{ muted: item.rotationCheck }">
              <strong>{{ item.dps.toLocaleString() }}</strong>
            </td>
            <td class="rank-comparison">
              <LoadoutRankComparison :item="item" :first="idx === 0" />
            </td>
            <td>
              <span v-if="item.isCurrent" class="pill pill-success">已装配</span>
              <button v-else type="button" class="btn btn-sm" :disabled="loading" @click="equipResearch(item)">
                {{ item.rotationCheck ? '试配' : '装配' }}
              </button>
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
.rank-dps {
  white-space: nowrap;
}
.rank-comparison {
  min-width: 170px;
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
.motive-refinement {
  margin-left: 8px;
  white-space: nowrap;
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
.suit-effect {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
}
</style>
