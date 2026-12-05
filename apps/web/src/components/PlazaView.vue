<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  ACTION_MAP, CHARACTER_MAP, ELEMENTS, ELEMENT_ICON_MAP, ENEMIES, ENEMY_MAP, MOTIVE_MAP, REVELATION_MAP, SUIT_MAP,
  computeTeamInvestmentCost, getDefaultEnemy, getEquippedGear, getRevelationAffix, simulateTimeline,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import type { SavedRotationPlan } from '../storage/storageAdapter'
import {
  fetchPlazaRotations, filterAndSortPlazaItems, getLikedPlazaIds, getLocalPlazaRotations, likePlazaRotation,
  type PlazaRotationItem,
} from '../storage/plazaAdapter'

const store = useLabStore()
const sources = [
  { value: 'local', label: '本地' },
  { value: 'plaza', label: '广场' },
  { value: 'all', label: '全部' },
] as const
type Source = Exclude<typeof sources[number]['value'], 'all'>
type RotationCard = PlazaRotationItem & {
  source: Source
  limitedGold: number
  standardGold: number
  plan?: SavedRotationPlan
}

const activeSource = ref<typeof sources[number]['value']>('all')
const publicRotations = ref<PlazaRotationItem[]>([])
const localPublications = ref<PlazaRotationItem[]>([])
const loading = ref(false)
const likedIds = ref<Set<string>>(getLikedPlazaIds())
const selected = ref<RotationCard | null>(null)
const detailDialog = ref<HTMLDialogElement | null>(null)

const TOTAL_GOLD_LIMIT = 48
const BANNER_GOLD_LIMIT = 28
const selectedCharIds = ref<string[]>([])
const filterEnemyId = ref('')
const filterElement = ref('')
const filterMaxGold = ref(TOTAL_GOLD_LIMIT)
const filterLimitedGold = ref(BANNER_GOLD_LIMIT)
const filterStandardGold = ref(BANNER_GOLD_LIMIT)
const filterMaxConst = ref(6)
const filterMinDps = ref(0)
const filterPhaseOnly = ref(false)
const filterQuery = ref('')
const sortBy = ref<'dps' | 'likes' | 'imports' | 'newest'>('dps')

function resolveDisplayChar(charId: string | null) {
  if (!charId) return null
  const mappedId = charId === '1001' || charId === '1002' ? store.activeDetectiveId.value : charId
  return CHARACTER_MAP.get(mappedId) ?? CHARACTER_MAP.get(charId) ?? null
}

function toCard(item: PlazaRotationItem, source: Source, plan?: SavedRotationPlan): RotationCard {
  const { limitedGold, standardGold } = computeTeamInvestmentCost(item.team)
  return { ...item, limitedGold, standardGold, source, plan }
}

const localPlans = computed(() => store.savedPlans.value.map((plan) => {
  const enemy = ENEMY_MAP.get(plan.enemyId) ?? getDefaultEnemy()
  const sim = simulateTimeline(plan.team, plan.steps, enemy, store.formulaConfig.value, plan.endTick)
  const { goldCost, maxConstellation } = computeTeamInvestmentCost(plan.team)
  return toCard({
    id: plan.id, title: plan.title, description: plan.note, authorName: '我的排轴', tags: [],
    enemyId: plan.enemyId, enemyName: enemy.name, team: plan.team, steps: plan.steps,
    charIds: plan.team.flatMap((member) => member.characterId ? [member.characterId] : []),
    elements: sim.distinctElements, phaseTransition: sim.phaseTransitionActive, goldCost, maxConstellation,
    dps: sim.dps, totalDamage: sim.totalDamage, directDamage: sim.directDamage, resonanceDamage: sim.resonanceDamage,
    stunWindowDamage: sim.stunWindowDamage, totalSeconds: sim.totalSeconds, stunCount: sim.stunCount,
    resonanceCount: sim.resonanceCount, slotShare: sim.slotShare, likeCount: 0, importCount: 0, publishedAt: plan.updatedAt,
  }, 'local', plan)
}))

const localCards = computed(() => [...localPlans.value, ...localPublications.value.map((item) => toCard(item, 'local'))])
const publicCards = computed(() => publicRotations.value.map((item) => toCard(item, 'plaza')))
const sourceCards = computed(() => {
  if (activeSource.value === 'local') return localCards.value
  if (activeSource.value === 'plaza') return publicCards.value
  return [...publicCards.value, ...localCards.value]
})
const dpsSliderMax = computed(() => Math.max(100, Math.ceil(Math.max(0, ...sourceCards.value.map((item) => item.dps)) / 100) * 100))
const items = computed(() => filterAndSortPlazaItems(sourceCards.value, {
  charIds: selectedCharIds.value,
  enemyId: filterEnemyId.value,
  element: filterElement.value,
  maxConst: filterMaxConst.value < 6 ? filterMaxConst.value : undefined,
  phaseOnly: filterPhaseOnly.value,
  q: filterQuery.value,
  sort: sortBy.value,
}).filter((item) =>
  (filterMaxGold.value === TOTAL_GOLD_LIMIT || item.goldCost <= filterMaxGold.value) &&
  (filterLimitedGold.value === BANNER_GOLD_LIMIT || item.limitedGold <= filterLimitedGold.value) &&
  (filterStandardGold.value === BANNER_GOLD_LIMIT || item.standardGold <= filterStandardGold.value) &&
  item.dps >= filterMinDps.value,
))
const maxDps = computed(() => Math.max(1, ...items.value.map((item) => item.dps)))
const detailActions = computed(() => {
  if (!selected.value) return []
  const { steps, team } = selected.value
  return [...steps].sort((a, b) => a.startTick - b.startTick).map((step) => ({
    ...step,
    character: resolveDisplayChar(team.find((member) => member.slot === step.slot)?.characterId ?? null)?.name ?? '—',
    name: ACTION_MAP.get(step.actionId)?.name ?? '未知解包动作',
  }))
})

async function loadPlaza() {
  loading.value = true
  localPublications.value = getLocalPlazaRotations()
  try {
    publicRotations.value = (await fetchPlazaRotations()).items
  } finally {
    loading.value = false
  }
}

function toggleCharFilter(cid: string) {
  if (selectedCharIds.value.includes(cid)) {
    selectedCharIds.value = selectedCharIds.value.filter((id) => id !== cid)
  } else if (selectedCharIds.value.length < 4) {
    selectedCharIds.value = [...selectedCharIds.value, cid]
  }
}

function resetFilters() {
  selectedCharIds.value = []
  filterEnemyId.value = ''
  filterElement.value = ''
  filterMaxGold.value = TOTAL_GOLD_LIMIT
  filterLimitedGold.value = BANNER_GOLD_LIMIT
  filterStandardGold.value = BANNER_GOLD_LIMIT
  filterMaxConst.value = 6
  filterMinDps.value = 0
  filterPhaseOnly.value = false
  filterQuery.value = ''
  sortBy.value = 'dps'
}

async function openDetails(item: RotationCard) {
  selected.value = item
  await nextTick()
  detailDialog.value?.showModal()
}

function openOnTimeline(item: RotationCard) {
  detailDialog.value?.close()
  if (item.plan) store.loadSavedPlan(item.plan)
  else void store.importPlazaRotation(item, 'timeline')
}

async function handleLike(item: RotationCard) {
  if (likedIds.value.has(item.id)) return
  const count = await likePlazaRotation(item.id)
  likedIds.value = getLikedPlazaIds()
  const published = publicRotations.value.find((entry) => entry.id === item.id)
  if (published && count !== null) published.likeCount = count
}

watch(() => store.plazaRefreshVersion.value, loadPlaza)
watch(dpsSliderMax, (limit) => { filterMinDps.value = Math.min(filterMinDps.value, limit) })
onMounted(loadPlaza)
</script>

<template>
  <div class="plaza-shell">
    <section class="card plaza-header-card">
      <div class="plaza-heading">
        <h1>轴广场</h1>
        <div class="plaza-sources" role="group" aria-label="排轴来源">
          <button
            v-for="source in sources"
            :key="source.value"
            type="button"
            :aria-pressed="activeSource === source.value"
            @click="activeSource = source.value"
          >{{ source.label }}</button>
        </div>
        <button type="button" class="btn btn-sm btn-primary pz-publish" @click="store.publishModalOpen.value = true">
          发布当前排轴
        </button>
      </div>

      <div class="filter-block">
        <div class="filter-label">
          <span>阵容筛选 · {{ selectedCharIds.length }}/4</span>
          <button
            v-if="selectedCharIds.length"
            type="button"
            class="btn btn-sm"
            @click="selectedCharIds = []"
          >
            清空角色筛选
          </button>
        </div>
        <div class="char-filter-grid">
          <button
            v-for="c in store.visibleCharacters.value"
            :key="c.id"
            type="button"
            class="char-filter-chip"
            :class="{ active: selectedCharIds.includes(c.id) }"
            :aria-pressed="selectedCharIds.includes(c.id)"
            :disabled="selectedCharIds.length >= 4 && !selectedCharIds.includes(c.id)"
            :title="`${c.name} · ${c.element} · ${c.profession}`"
            @click="toggleCharFilter(c.id)"
          >
            <img :src="c.avatarUrl" class="cf-av" alt="" />
            <img :src="c.elementIconUrl" class="cf-el" alt="" />
            <span>{{ c.name }}</span>
          </button>
        </div>
      </div>

      <!-- Multi-Dimensional Filter Controls -->
      <div class="filter-controls-row">
        <input
          v-model="filterQuery"
          class="field-input"
          style="min-width: 190px; flex: 1"
          aria-label="搜索排轴"
          placeholder="搜索标题、作者或标签"
        />

        <select v-model="filterEnemyId" aria-label="敌对目标" class="field-select" style="width: 185px">
          <option value="">全部敌对目标</option>
          <option v-for="en in ENEMIES" :key="en.id" :value="en.id">{{ en.name }}</option>
        </select>

        <select v-model="filterElement" aria-label="元素" class="field-select" style="width: 120px">
          <option value="">全部元素</option>
          <option v-for="el in ELEMENTS" :key="el" :value="el">{{ el }}</option>
        </select>

        <select v-model="sortBy" aria-label="排序" class="field-select" style="width: 130px">
          <option value="dps">按 DPS 排行</option>
          <option value="likes">按点赞排序</option>
          <option value="imports">按导入热度</option>
          <option value="newest">按最新发布</option>
        </select>

        <label class="phase-check">
          <input v-model="filterPhaseOnly" type="checkbox" />
          <span>仅看三色相变</span>
        </label>
      </div>
      <div class="plaza-ranges">
        <label class="plaza-range" title="总金包含五星角色、本性和动机">
          <span>总金上限 <strong>{{ filterMaxGold === TOTAL_GOLD_LIMIT ? '不限' : filterMaxGold }}</strong></span>
          <input v-model.number="filterMaxGold" type="range" min="0" :max="TOTAL_GOLD_LIMIT" aria-label="总金上限" />
        </label>
        <label class="plaza-range" title="按限定五星角色及本性计算">
          <span>限定金上限 <strong>{{ filterLimitedGold === BANNER_GOLD_LIMIT ? '不限' : filterLimitedGold }}</strong></span>
          <input v-model.number="filterLimitedGold" type="range" min="0" :max="BANNER_GOLD_LIMIT" aria-label="限定金上限" />
        </label>
        <label class="plaza-range" title="按常驻五星角色及本性计算">
          <span>常驻金上限 <strong>{{ filterStandardGold === BANNER_GOLD_LIMIT ? '不限' : filterStandardGold }}</strong></span>
          <input v-model.number="filterStandardGold" type="range" min="0" :max="BANNER_GOLD_LIMIT" aria-label="常驻金上限" />
        </label>
        <label class="plaza-range">
          <span>最高本性 <strong>{{ filterMaxConst === 6 ? '不限' : filterMaxConst + ' 阶' }}</strong></span>
          <input v-model.number="filterMaxConst" type="range" min="0" max="6" aria-label="最高本性" />
        </label>
        <label class="plaza-range">
          <span>最低 DPS <strong>{{ filterMinDps === 0 ? '不限' : filterMinDps.toLocaleString() }}</strong></span>
          <input v-model.number="filterMinDps" type="range" min="0" :max="dpsSliderMax" step="100" aria-label="最低 DPS" />
        </label>
      </div>
      <div class="plaza-filter-footer">
        <span class="muted" aria-live="polite">{{ items.length }} 条排轴</span>
        <button type="button" class="btn btn-sm" @click="resetFilters">重置筛选</button>
      </div>
    </section>

    <section v-if="loading && activeSource !== 'local' && !items.length" class="card plaza-empty" role="status">
      正在载入排轴…
    </section>

    <section v-else-if="!items.length" class="card plaza-empty">
      {{ activeSource === 'local' && !localCards.length ? '还没有本地排轴' : '没有符合筛选条件的排轴' }}
    </section>

    <section v-else class="plaza-list">
      <article v-for="(item, idx) in items" :key="item.id" class="card plaza-card">
        <button type="button" class="pz-open" :aria-label="'查看排轴详情 ' + item.title" @click="openDetails(item)" />
        <div class="pz-head">
          <div class="pz-title-area">
            <span class="pz-rank" :class="`rank-${idx + 1}`">#{{ idx + 1 }}</span>
            <div>
              <div class="pz-title-line">
                <strong>{{ item.title }}</strong>
                <span class="pill pill-gold">{{ item.goldCost }} 总金</span>
                <span class="pill" title="限定角色及本性">{{ item.limitedGold }} 限定</span>
                <span class="pill" title="常驻角色及本性">{{ item.standardGold }} 常驻</span>
                <span v-if="item.source === 'local'" class="pill pill-accent">本地</span>
                <span class="pill">最高本性 {{ item.maxConstellation }} 阶</span>
                <span v-if="item.phaseTransition" class="pill pill-accent">三色相变</span>
                <span v-for="t in item.tags.filter((x) => x !== '三色相变')" :key="t" class="pill">
                  {{ t }}
                </span>
              </div>
              <div class="muted pz-sub">
                {{ item.authorName }} · {{ item.enemyName }} · 轴长 {{ item.totalSeconds }}s ·
                {{ item.steps.length }} 步动作
              </div>
            </div>
          </div>

          <div class="pz-dps-box">
            <div class="pz-dps-num">{{ item.dps.toLocaleString() }}</div>
            <div class="muted" style="font-size: 11px">期望 DPS</div>
          </div>
        </div>

        <p v-if="item.description" class="muted pz-desc">{{ item.description }}</p>

        <!-- Stacked Direct vs Resonance DPS Bar (Scaled to #1) -->
        <div class="pz-bar-track">
          <div
            class="pz-bar-direct"
            :style="{
              width: `${(item.dps / maxDps) * (item.totalDamage > 0 ? (item.directDamage / item.totalDamage) * 100 : 100)}%`,
            }"
            :title="`直伤：${item.directDamage.toLocaleString()}`"
          />
          <div
            class="pz-bar-res"
            :style="{
              width: `${(item.dps / maxDps) * (item.totalDamage > 0 ? (item.resonanceDamage / item.totalDamage) * 100 : 0)}%`,
            }"
            :title="`谐振：${item.resonanceDamage.toLocaleString()}`"
          />
        </div>

        <!-- 4-Character Roster with Investment, Gear Icons & Share % -->
        <div class="pz-team-grid">
          <div v-for="m in item.team" :key="m.slot" class="pz-member">
            <template v-if="resolveDisplayChar(m.characterId)">
              <div class="pz-av-wrap">
                <img :src="resolveDisplayChar(m.characterId)!.avatarUrl" class="pz-av" alt="" />
                <img
                  :src="ELEMENT_ICON_MAP[resolveDisplayChar(m.characterId)!.element]"
                  class="pz-el-badge"
                  alt=""
                />
              </div>
              <div class="pz-member-meta">
                <div class="pz-m-head">
                  <strong>{{ resolveDisplayChar(m.characterId)!.name }}</strong>
                  <span class="muted">本性{{ m.constellation }} · {{ item.slotShare[m.slot] ?? 0 }}%</span>
                </div>
                <div class="pz-m-gear muted">
                  <img
                    v-if="m.motiveId && MOTIVE_MAP.get(m.motiveId)?.iconUrl"
                    :src="MOTIVE_MAP.get(m.motiveId)!.iconUrl"
                    class="pz-gear-ic"
                    alt=""
                  />
                  <span>{{ m.motiveId ? MOTIVE_MAP.get(m.motiveId)?.name : '无动机' }}</span>
                  <span v-if="m.motiveId">({{ m.motiveRefinement }}阶)</span>
                  <span v-if="m.suitId">· {{ SUIT_MAP.get(m.suitId)?.name }}</span>
                </div>
                <div class="progress-track" style="height: 4px; margin-top: 2px">
                  <div
                    class="progress-fill"
                    :style="{ width: `${item.slotShare[m.slot] ?? 0}%`, background: 'var(--accent)' }"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- Footer Actions -->
        <div class="pz-footer">
          <div class="pz-stats muted">
            <span>总伤 <strong>{{ item.totalDamage.toLocaleString() }}</strong></span>
            <span>直伤 {{ item.directDamage.toLocaleString() }}</span>
            <span>谐振 {{ item.resonanceDamage.toLocaleString() }}</span>
            <span>破韧 {{ item.stunCount }} 次</span>
            <span>谐振 {{ item.resonanceCount }} 次</span>
            <span v-if="item.source === 'plaza'">导入 {{ item.importCount }} 次</span>
          </div>
          <div class="pz-actions">
            <button
              v-if="item.source === 'plaza'"
              type="button"
              class="btn btn-sm"
              :aria-pressed="likedIds.has(item.id)"
              :class="{ 'btn-primary': likedIds.has(item.id) }"
              @click="handleLike(item)"
            >
              👍 {{ item.likeCount }}
            </button>
            <button type="button" class="btn btn-sm btn-primary" @click="openOnTimeline(item)">
              {{ item.source === 'local' ? '打开时间轴' : '导入排轴' }}
            </button>
          </div>
        </div>
      </article>
    </section>
    <dialog ref="detailDialog" class="plaza-detail" aria-labelledby="plaza-detail-title"
      @click.self="detailDialog?.close()" @close="selected = null">
      <div v-if="selected" class="detail-body">
        <header class="detail-heading">
          <div>
            <h2 id="plaza-detail-title">{{ selected.title }}</h2>
            <p class="muted">{{ selected.authorName }} · {{ selected.enemyName }} · {{ selected.totalSeconds }} 秒</p>
          </div>
          <button type="button" class="btn btn-sm" aria-label="关闭详情" autofocus @click="detailDialog?.close()">关闭</button>
        </header>
        <p v-if="selected.description" class="detail-description">{{ selected.description }}</p>
        <dl class="detail-stats">
          <div><dt>期望 DPS</dt><dd>{{ selected.dps.toLocaleString() }}</dd></div>
          <div><dt>总伤害</dt><dd>{{ selected.totalDamage.toLocaleString() }}</dd></div>
          <div><dt>晕眩期伤害</dt><dd>{{ selected.stunWindowDamage.toLocaleString() }}</dd></div>
          <div><dt>限定金 / 常驻金</dt><dd>{{ selected.limitedGold }} / {{ selected.standardGold }}</dd></div>
        </dl>
        <section>
          <h3>阵容与配装</h3>
          <div class="pz-team-grid">
            <article v-for="member in selected.team.filter((entry) => entry.characterId)" :key="member.slot" class="detail-member">
              <img :src="resolveDisplayChar(member.characterId)?.avatarUrl" alt="" />
              <div>
                <strong>{{ resolveDisplayChar(member.characterId)?.name }}</strong>
                <span class="muted">本性 {{ member.constellation }} · 伤害占比 {{ selected.slotShare[member.slot] ?? 0 }}%</span>
                <span>{{ member.motiveId ? MOTIVE_MAP.get(member.motiveId)?.name : '无动机' }}<template v-if="member.motiveId"> · {{ member.motiveRefinement }} 阶</template></span>
                <span v-for="item in getEquippedGear(member)" :key="item.id">{{ item.name }} · Lv.{{ item.level }} · {{ item.rarity }}★</span>
                <span v-if="member.revelationId">{{ REVELATION_MAP.get(member.revelationId)?.name }}</span>
                <span v-if="getRevelationAffix(member)">{{ getRevelationAffix(member)?.description }}</span>
              </div>
            </article>
          </div>
        </section>
        <section>
          <h3>动作顺序 <small class="muted">{{ detailActions.length }} 个</small></h3>
          <div class="detail-action-table">
            <table class="data-table">
              <thead><tr><th>时间</th><th>角色</th><th>动作</th></tr></thead>
              <tbody>
                <tr v-for="action in detailActions" :key="action.id">
                  <td>{{ (action.startTick / 10).toFixed(1) }}s</td><td>{{ action.character }}</td><td>{{ action.name }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <footer class="detail-footer">
          <button type="button" class="btn btn-primary" @click="openOnTimeline(selected)">
            {{ selected.source === 'local' ? '打开时间轴' : '导入排轴' }}
          </button>
        </footer>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.plaza-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plaza-header-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plaza-heading {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
}
.plaza-heading h1 {
  font-size: 21px;
  margin: 0;
}
.plaza-sources {
  display: flex;
  gap: 3px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 3px;
}
.plaza-sources button {
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  min-width: 64px;
  padding: 6px 10px;
}
.plaza-sources button[aria-pressed="true"] {
  background: var(--accent-soft);
  color: var(--accent);
}
.pz-publish {
  justify-self: end;
}
.plaza-ranges {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
  gap: 10px;
}
.plaza-range {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  font-size: 12px;
}
.plaza-range span,
.plaza-filter-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
}
.plaza-range strong {
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}
.plaza-range input {
  width: 100%;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.plaza-filter-footer {
  font-size: 12px;
}
.plaza-empty {
  padding: 26px;
  text-align: center;
}
.filter-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.filter-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-secondary);
}
.char-filter-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.char-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px 3px 4px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}
.char-filter-chip:hover {
  border-color: var(--accent);
}
.char-filter-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  font-weight: 700;
}
.char-filter-chip:disabled {
  opacity: 0.55;
  cursor: default;
}
.cf-av {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  object-fit: cover;
}
.cf-el {
  width: 14px;
  height: 14px;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.78);
  padding: 1px;
}
.filter-controls-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.phase-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  cursor: pointer;
}
.plaza-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.plaza-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.plaza-card:has(.pz-open:hover) {
  border-color: var(--accent);
}
.pz-open {
  position: absolute;
  z-index: 1;
  inset: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
}
.pz-open:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.pz-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}
.pz-title-area {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.pz-rank {
  min-width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 13px;
  flex-shrink: 0;
}
.pz-rank.rank-1 {
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fff;
  border-color: #d97706;
}
.pz-rank.rank-2 {
  background: linear-gradient(135deg, #94a3b8, #64748b);
  color: #fff;
  border-color: #64748b;
}
.pz-rank.rank-3 {
  background: linear-gradient(135deg, #d97706, #92400e);
  color: #fff;
  border-color: #92400e;
}
.pz-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 14px;
}
.pz-sub {
  font-size: 11px;
  margin-top: 2px;
}
.pz-desc {
  margin: 0;
  font-size: 12px;
}
.pz-dps-box {
  text-align: right;
}
.pz-dps-num {
  font-size: 21px;
  font-weight: 800;
  color: var(--accent);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.pz-bar-track {
  height: 10px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
  display: flex;
}
.pz-bar-direct {
  height: 100%;
  background: linear-gradient(90deg, #2563eb, #3b82f6);
}
.pz-bar-res {
  height: 100%;
  background: linear-gradient(90deg, #d97706, #f59e0b);
}
.pz-team-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 960px) {
  .pz-team-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.pz-member {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.pz-av-wrap {
  position: relative;
  flex-shrink: 0;
}
.pz-av {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  object-fit: cover;
}
.pz-el-badge {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  padding: 1px;
}
.pz-member-meta {
  flex: 1;
  min-width: 0;
}
.pz-m-head {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
}
.pz-m-gear {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pz-gear-ic {
  width: 14px;
  height: 14px;
  object-fit: cover;
  border-radius: 3px;
}
.pz-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}
.pz-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
.pz-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pz-actions button {
  position: relative;
  z-index: 2;
}
.plaza-detail {
  width: min(920px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  padding: 0;
  overflow: auto;
  color: var(--text-primary);
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 14px;
}
.plaza-detail::backdrop {
  background: rgba(12, 17, 27, 0.64);
}
.detail-body {
  padding: 20px;
}
.detail-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}
.detail-heading h2,
.detail-heading p {
  margin: 0 0 4px;
}
.detail-description {
  margin: 12px 0 0;
}
.detail-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
}
.detail-stats dt {
  color: var(--text-secondary);
  font-size: 12px;
}
.detail-stats dd {
  margin: 2px 0 0;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
}
.detail-member {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
}
.detail-member img {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  object-fit: cover;
}
.detail-member span {
  display: block;
  font-size: 11px;
}
.detail-action-table {
  max-height: 270px;
  overflow: auto;
}
.detail-action-table .data-table {
  width: 100%;
}
.detail-action-table th {
  position: sticky;
  top: 0;
  background: var(--bg-subtle);
}
.detail-footer {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
@media (max-width: 600px) {
  .plaza-heading {
    grid-template-columns: 1fr auto;
  }
  .plaza-sources {
    grid-area: 2 / 1 / 3 / 3;
    justify-self: center;
  }
  .detail-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .detail-body {
    padding: 12px;
  }
}
</style>
