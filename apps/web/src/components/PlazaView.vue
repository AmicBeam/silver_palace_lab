<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  CHARACTER_MAP, ELEMENTS, ELEMENT_ICON_MAP, ENEMIES, ENEMY_MAP, MOTIVE_MAP, REACTOR_MAX, SUIT_MAP,
  alignCoaxialSwitches, computeTeamInvestmentCost, computeTeamStats, getDefaultEnemy, replayRotation,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import { plazaStartupQuery, takePlazaStartupSelection } from '../composables/workspaceNavigation'
import RotationPresentation from './RotationPresentation.vue'
import RotationLoadButtons, { type RotationDestination } from './RotationLoadButtons.vue'
import { buildCompactRotationGroups, buildSquadCards } from './rotationPresentation'
import type { SavedRotationPlan } from '../storage/storageAdapter'
import {
  deleteLocalSnapshot, filterAndSortPlazaItems, getLocalPlazaRotations, plazaDamageMetrics, ROTATION_ROUND_TAGS,
  type PlazaRotationItem,
} from '../storage/plazaAdapter'
import { curatedRotations } from '../storage/plazaPreview'
import CopyShareCode from './CopyShareCode.vue'
import { decodeRotationShare } from '../storage/shareCode'
import { clearShareKey, shareKeyFromLocation, shortSharesEnabled } from '../storage/shareLocation'
import { canPublish, linkedPublication, ownedPublication, publicationChange, publishDialog, refreshPublications } from '../composables/plazaPublishing'
import PublicationActions from './PublicationActions.vue'

const onlinePlazaMode = import.meta.env.VITE_ONLINE_PLAZA
const onlinePlazaEnabled = canPublish || onlinePlazaMode === 'read-only'

const store = useLabStore()
const sources = [
  { value: 'local', label: '本地' },
  { value: 'plaza', label: '广场' },
  { value: 'all', label: '全部' },
] as const
type Source = 'local' | 'plaza' | 'share'
type RotationCard = PlazaRotationItem & {
  source: Source
  limitedGold: number
  standardGold: number
  unclassifiedMotiveCount: number
  unclassifiedMotiveNames: string[]
  maxLevel: number
  plan?: SavedRotationPlan
}

const sourceStorageKey = 'sp-lab-plaza-source'
function loadPlazaSource(): typeof sources[number]['value'] {
  try {
    const saved = localStorage.getItem(sourceStorageKey)
    return sources.find(({ value }) => value === saved)?.value ?? 'all'
  } catch {
    return 'all'
  }
}

const activeSource = ref(loadPlazaSource())
watch(activeSource, (source) => {
  try {
    localStorage.setItem(sourceStorageKey, source)
  } catch {
    // The source filter still works when browser storage is unavailable.
  }
}, { flush: 'sync' })
const localPublications = ref(getLocalPlazaRotations())
const shareInput = ref('')
const importOpen = ref(false)
const importButton = ref<HTMLButtonElement | null>(null)
const importField = ref<HTMLTextAreaElement | null>(null)
const managing = ref(false)
const actionStatus = ref('')
const selected = ref<RotationCard | null>(null)
const detailDialog = ref<HTMLDialogElement | null>(null)
const videoNote = computed(() => {
  const match = /^(视频教学[：:]\s*)(https:\/\/www\.bilibili\.com\/video\/BV[a-zA-Z0-9]+\/?)$/.exec(selected.value?.description ?? '')
  return match ? { label: match[1], href: match[2] } : null
})

const TOTAL_GOLD_LIMIT = 48
const BANNER_GOLD_LIMIT = TOTAL_GOLD_LIMIT
const selectedCharIds = ref<string[]>([])
const filterEnemyId = ref('')
const filterElement = ref('')
const filterRoundTag = ref('')
const filterMaxGold = ref(TOTAL_GOLD_LIMIT)
const filterLimitedGold = ref(BANNER_GOLD_LIMIT)
const filterStandardGold = ref(BANNER_GOLD_LIMIT)
const filterQuery = ref(plazaStartupQuery.value)
plazaStartupQuery.value = ''
const startupSelection = takePlazaStartupSelection()
const sortBy = ref<'dps' | 'newest'>('dps')

function resolveDisplayChar(charId: string | null) {
  if (!charId) return null
  const mappedId = charId === '1001' || charId === '1002' ? store.activeDetectiveId.value : charId
  return CHARACTER_MAP.get(mappedId) ?? CHARACTER_MAP.get(charId) ?? null
}

function toCard(item: PlazaRotationItem, source: Source, plan?: SavedRotationPlan): RotationCard {
  const { goldCost, limitedGold, standardGold, unclassifiedMotiveCount, unclassifiedMotiveNames } = computeTeamInvestmentCost(item.team)
  const maxLevel = Math.max(0, ...item.team.filter(({ characterId }) => characterId).map(({ level }) => level || 0))
  return { ...item, goldCost, limitedGold, standardGold, unclassifiedMotiveCount, unclassifiedMotiveNames, maxLevel, source, plan }
}

const localPlans = computed(() => store.savedPlans.value.map((plan) => {
  const enemy = ENEMY_MAP.get(plan.enemyId) ?? getDefaultEnemy()
  const config = store.formulaConfig.value
  const initialSlot = plan.team.find(({ characterId }) => characterId)?.slot
  const { steps } = alignCoaxialSwitches(plan.steps, config, initialSlot)
  const sim = replayRotation(plan.team, steps, enemy, config, 0, plan.rotationSettings)
  const { goldCost, maxConstellation } = computeTeamInvestmentCost(plan.team)
  return toCard({
    id: plan.id, title: plan.title, description: plan.note, authorName: '我的排轴',
    tags: plan.tags ?? linkedPublication(plan.id)?.tags ?? [],
    enemyId: plan.enemyId, enemyName: enemy.name, team: plan.team, steps,
    rotationSettings: sim.timeStopIntervals?.some(({ execution }) => execution)
      ? { mode: 'single', ...plan.rotationSettings, executionClock: true } : plan.rotationSettings,
    charIds: plan.team.flatMap((member) => member.characterId ? [member.characterId] : []),
    elements: sim.distinctElements, goldCost, maxConstellation,
    dps: sim.dps, totalDamage: sim.totalDamage, directDamage: sim.directDamage, resonanceDamage: sim.resonanceDamage,
    rotationSegments: sim.rotationSegments,
    stunWindowDamage: sim.stunWindowDamage, totalSeconds: sim.totalSeconds, stunCount: sim.stunCount,
    resonanceCount: sim.resonanceCount, slotShare: sim.slotShare, publishedAt: plan.updatedAt,
  }, 'local', plan)
}))

const localCards = computed(() => {
  const planIds = new Set(localPlans.value.map((item) => item.id))
  return [...localPlans.value, ...localPublications.value
    .filter((item) => !item.sourcePlanId || !planIds.has(item.sourcePlanId))
    .map((item) => toCard(item, 'local'))]
})
const online = ref<PlazaRotationItem[]>([])
const loading = ref(false)
const cursor = ref<number | null>(null)
const networkStatus = ref('')
const publicCards = computed(() => [...curatedRotations, ...online.value].map((item) => toCard(item, 'plaza')))

let loadVersion = 0
async function refreshPlaza(before?: number) {
  if (!onlinePlazaEnabled) return
  const version = ++loadVersion
  loading.value = true
  networkStatus.value = ''
  try {
    const { loadPublicPage } = await import('../storage/onlinePlaza')
    const page = await loadPublicPage(store.formulaConfig.value, before)
    if (version !== loadVersion) return
    online.value = before ? [...online.value, ...page.items] : page.items
    cursor.value = page.before
    if (page.skipped) networkStatus.value = `跳过 ${page.skipped} 条不兼容排轴`
  } catch {
    if (version === loadVersion) networkStatus.value = '在线广场连接失败，仍可使用已加载的排轴'
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

watch(publicationChange, change => {
  if (!change) return
  detailDialog.value?.close()
  actionStatus.value = change.message
  if (change.removed) online.value = online.value.filter(item => item.id !== change.id)
  void refreshPlaza()
})
const sourceCards = computed(() => {
  if (activeSource.value === 'local') return localCards.value
  if (activeSource.value === 'plaza') return publicCards.value
  return [...publicCards.value, ...localCards.value]
})
const items = computed(() => filterAndSortPlazaItems(sourceCards.value, {
  charIds: selectedCharIds.value,
  enemyId: filterEnemyId.value,
  element: filterElement.value,
  tag: filterRoundTag.value,
  q: filterQuery.value,
  sort: sortBy.value,
}).filter((item) =>
  (filterMaxGold.value === TOTAL_GOLD_LIMIT || item.goldCost <= filterMaxGold.value) &&
  (filterLimitedGold.value === BANNER_GOLD_LIMIT || item.limitedGold <= filterLimitedGold.value) &&
  (filterStandardGold.value === BANNER_GOLD_LIMIT || item.standardGold <= filterStandardGold.value),
))
const maxDps = computed(() => Math.max(1, ...items.value.map((item) => plazaDamageMetrics(item).dps)))
function damageBarWidth(item: PlazaRotationItem, key: 'directDamage' | 'resonanceDamage') {
  const metrics = plazaDamageMetrics(item)
  return metrics.totalDamage ? `${100 * (metrics.dps / maxDps.value) * (metrics[key] / metrics.totalDamage)}%` : '0%'
}
const detailPresentation = computed(() => {
  const item = selected.value
  if (!item) return null
  const enemy = ENEMY_MAP.get(item.enemyId) ?? getDefaultEnemy()
  const config = store.formulaConfig.value
  const sim = replayRotation(item.team, item.steps, enemy, config, 0, item.rotationSettings)
  const cards = buildSquadCards(item.team, computeTeamStats(item.team, enemy).members, item.slotShare, resolveDisplayChar)
  const firstStun = sim.snapshots.find((state) => state.enemyStunStartTick >= 0)
  const firstStunEnd = firstStun && sim.snapshots.reduce((end, state) =>
    state.enemyStunStartTick === firstStun.enemyStunStartTick ? Math.max(end, state.enemyStunEndTick) : end, firstStun.enemyStunEndTick)
  const firstReactorFull = sim.snapshots.find(({ slotReactor }) => slotReactor.some((energy) => energy >= REACTOR_MAX))
  const firstReactorMember = firstReactorFull && item.team.find(({ slot }) => firstReactorFull.slotReactor[slot] >= REACTOR_MAX)
  const firstChain = sim.events.find((event) => event.skillType === 'ChainSkill' && !event.warnings.length)
  return { cards, groups: buildCompactRotationGroups(sim.events, cards, item.steps), firstStun, firstStunEnd, firstReactorFull,
    firstReactorName: firstReactorMember ? resolveDisplayChar(firstReactorMember.characterId)?.name : undefined, firstChain }
})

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
  filterRoundTag.value = ''
  filterMaxGold.value = TOTAL_GOLD_LIMIT
  filterLimitedGold.value = BANNER_GOLD_LIMIT
  filterStandardGold.value = BANNER_GOLD_LIMIT
  filterQuery.value = ''
  sortBy.value = 'dps'
}

async function openDetails(item: RotationCard) {
  selected.value = item
  await nextTick()
  detailDialog.value?.showModal()
}

function shareAuthor(item: RotationCard) {
  return item.plan ? store.authorSignature.value || '匿名侦探' : item.authorName
}

let shareRequest = 0
function openSharedRotation() {
  const token = shareKeyFromLocation(window.location)
  if (token) void previewShare(token)
  else shareRequest += 1
}

async function toggleImport() {
  if (importOpen.value) {
    importOpen.value = false
    shareRequest += 1
    importButton.value?.focus()
    return
  }
  importOpen.value = true
  await nextTick()
  importField.value?.focus()
}

async function previewShare(token: string, fromImport = false) {
  const request = ++shareRequest
  actionStatus.value = ''
  if (!token) return
  try {
    const item = await decodeRotationShare(token, store.formulaConfig.value)
    if (request !== shareRequest) return
    if (fromImport) {
      importOpen.value = false
      shareInput.value = ''
      importButton.value?.focus()
    }
    await openDetails(toCard(item, 'share'))
  } catch (error) {
    if (request === shareRequest) actionStatus.value = error instanceof Error ? error.message : '打开分享失败'
  }
}

function closeDetails() {
  if (selected.value?.source === 'share' && shareKeyFromLocation(window.location)) clearShareKey()
  selected.value = null
}

function loadRotation(item: RotationCard, destination: RotationDestination) {
  detailDialog.value?.close()
  if (item.plan) store.loadSavedPlan(item.plan, destination)
  else {
    const sourcePlanId = item.source === 'plaza' ? ownedPublication(item.id)?.sourcePlanId : undefined
    store.importPlazaRotation(item, destination, sourcePlanId)
  }
}

async function removeLocalAxis(item: RotationCard) {
  const message = `删除本地排轴「${item.title}」？${linkedPublication(item.id) ? '公开快照仍会保留，可在「我的发布」下架。' : ''}`
  if (managing.value || !window.confirm(message)) return
  managing.value = true
  actionStatus.value = ''
  try {
    if (item.plan) await store.deleteSavedPlan(item.plan.id)
    else {
      deleteLocalSnapshot(item.id)
      localPublications.value = getLocalPlazaRotations()
    }
    detailDialog.value?.close()
    actionStatus.value = '已删除本地排轴'
  } catch (error) {
    actionStatus.value = error instanceof Error ? error.message : '删除失败'
  } finally {
    managing.value = false
  }
}

onMounted(() => {
  void refreshPlaza()
  const card = publicCards.value.find(({ id }) => id === startupSelection)
  if (card && !shareKeyFromLocation(window.location)) void openDetails(card)
  else openSharedRotation()
  window.addEventListener('hashchange', openSharedRotation)
})
onUnmounted(() => {
  shareRequest += 1
  window.removeEventListener('hashchange', openSharedRotation)
})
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
        <select v-model="filterRoundTag" aria-label="排轴轮次" class="field-select" style="width: 130px">
          <option value="">全部轮次</option>
          <option v-for="tag in ROTATION_ROUND_TAGS" :key="tag" :value="tag">{{ tag }}</option>
        </select>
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
          <option value="newest">按最近更新</option>
        </select>

      </div>
      <div class="plaza-ranges">
        <label class="plaza-range" title="总金为限定金与常驻金之和，侦探角色不计金">
          <span>总金上限 <strong>{{ filterMaxGold === TOTAL_GOLD_LIMIT ? '不限' : filterMaxGold }}</strong></span>
          <input v-model.number="filterMaxGold" type="range" min="0" :max="TOTAL_GOLD_LIMIT" aria-label="总金上限" />
        </label>
        <label class="plaza-range" title="按限定五星角色、本性和动机共感计算">
          <span>限定金上限 <strong>{{ filterLimitedGold === BANNER_GOLD_LIMIT ? '不限' : filterLimitedGold }}</strong></span>
          <input v-model.number="filterLimitedGold" type="range" min="0" :max="BANNER_GOLD_LIMIT" aria-label="限定金上限" />
        </label>
        <label class="plaza-range" title="按常驻五星角色、本性和动机共感计算">
          <span>常驻金上限 <strong>{{ filterStandardGold === BANNER_GOLD_LIMIT ? '不限' : filterStandardGold }}</strong></span>
          <input v-model.number="filterStandardGold" type="range" min="0" :max="BANNER_GOLD_LIMIT" aria-label="常驻金上限" />
        </label>
      </div>
      <div class="plaza-filter-footer">
        <span class="muted" aria-live="polite">{{ actionStatus || `${items.length} 条排轴` }}</span>
        <span v-if="onlinePlazaEnabled" class="muted" role="status">{{ loading ? '正在读取广场…' : networkStatus }}</span>
        <div class="pz-actions">
          <button ref="importButton" type="button" class="btn btn-sm" :aria-expanded="importOpen"
            aria-controls="plaza-share-import" @click="toggleImport">导入分享</button>
          <template v-if="onlinePlazaEnabled">
            <button type="button" class="btn btn-sm" :disabled="loading" @click="refreshPlaza(); refreshPublications()">刷新广场</button>
            <button v-if="cursor" type="button" class="btn btn-sm" :disabled="loading" @click="refreshPlaza(cursor)">加载更多</button>
            <button v-if="canPublish" type="button" class="btn btn-sm" @click="publishDialog = { mode: 'manage' }">我的发布</button>
          </template>
          <button type="button" class="btn btn-sm" @click="resetFilters">重置筛选</button>
        </div>
      </div>
      <form v-show="importOpen" id="plaza-share-import" class="code-import"
        @submit.prevent="previewShare(shareInput, true)" @keydown.esc.stop.prevent="toggleImport">
        <textarea ref="importField" v-model.trim="shareInput" class="field-input" rows="2" spellcheck="false"
          aria-label="排轴分享码或链接"
          :placeholder="shortSharesEnabled ? '粘贴排轴分享链接或分享码' : '粘贴分享码或 Toy 链接'" maxlength="524288" />
        <button type="submit" class="btn btn-sm btn-primary" :disabled="!shareInput">预览分享</button>
      </form>
    </section>

    <section v-if="!items.length" class="card plaza-empty">
      <template v-if="!sourceCards.length">
        <p>{{ activeSource === 'local' ? '还没有本地排轴' : '广场暂未收录排轴' }}</p>
        <p class="muted">可在上方导入排轴分享，或创建排轴并保存到本机。</p>
        <button type="button" class="btn btn-sm btn-primary" @click="store.activePage.value = 'timeline'">前往排轴时间轴</button>
      </template>
      <template v-else>没有符合筛选条件的排轴</template>
    </section>

    <section v-else class="plaza-list">
      <article v-for="(item, idx) in items" :key="item.id" class="card plaza-card">
        <button type="button" class="pz-open" :aria-label="'查看排轴详情 ' + item.title" @click="openDetails(item)" />
        <div class="pz-head">
          <div class="pz-summary">
            <div class="pz-title-area">
              <span class="pz-rank" :class="`rank-${idx + 1}`">#{{ idx + 1 }}</span>
              <div>
                <div class="pz-title-line">
                  <strong>{{ item.title }}</strong>
                  <span v-for="tag in ROTATION_ROUND_TAGS.filter(tag => item.tags.includes(tag))" :key="tag" class="pill pill-accent">
                    {{ tag }}
                  </span>
                  <span class="pill pill-gold">{{ item.goldCost }} 总金</span>
                  <span class="pill" title="限定五星角色、本性及限定五星动机">{{ item.limitedGold }} 限定</span>
                  <span class="pill" title="常驻五星角色、本性及常驻五星动机。馨西亚二世和午间梦之谜各豁免一次。">{{ item.standardGold }} 常驻</span>
                  <button v-if="item.unclassifiedMotiveCount" type="button" class="pill pz-motive-banner"
                    :title="`${item.unclassifiedMotiveNames.join('、')} · 动机自身的卡池归属待确认，暂不计金`" @click="openDetails(item)">
                    {{ item.unclassifiedMotiveCount }} 把动机归属待确认
                  </button>
                  <span v-if="item.source === 'local'" class="pill pill-accent">本地</span>
                  <span class="pill">最高本性 {{ item.maxConstellation }} 阶</span>
                  <span v-if="item.maxLevel" class="pill">最高等级 Lv.{{ item.maxLevel }}</span>
                  <span v-for="t in item.tags.filter(tag => !ROTATION_ROUND_TAGS.includes(tag))" :key="t" class="pill">
                    {{ t }}
                  </span>
                </div>
                <div class="muted pz-sub">
                  {{ item.authorName }} · {{ item.enemyName }} ·
                  <template v-if="item.rotationSegments">
                    启动轮 {{ item.rotationSegments.opening.totalSeconds.toFixed(1) }}s ·
                    循环轮 {{ item.rotationSegments.cycle.totalSeconds.toFixed(1) }}s ·
                  </template>
                  <template v-else>轴长 {{ item.totalSeconds }}s · </template>
                  {{ item.steps.length }} 步动作
                </div>
              </div>
            </div>
            <p v-if="item.description" class="muted pz-desc">{{ item.description }}</p>
          </div>

          <div class="pz-dps-box">
            <div class="pz-dps-num">{{ plazaDamageMetrics(item).dps.toLocaleString() }}</div>
            <div class="muted pz-dps-caption" title="载入后按当前导论重新计算">
              <span>{{ item.rotationSegments ? '循环轮 DPS' : item.isCuratedSeed ? '收录时 DPS' : '模拟 DPS' }}</span>
              <span v-if="item.rotationSegments">首轮 DPS {{ item.rotationSegments.opening.dps.toLocaleString() }}</span>
            </div>
          </div>
        </div>

        <!-- Stacked Direct vs Resonance DPS Bar (Scaled to #1) -->
        <div class="pz-bar-track">
          <div
            class="pz-bar-direct"
            :style="{ width: damageBarWidth(item, 'directDamage') }"
            :title="`直伤：${plazaDamageMetrics(item).directDamage.toLocaleString()}`"
          />
          <div
            class="pz-bar-res"
            :style="{ width: damageBarWidth(item, 'resonanceDamage') }"
            :title="`谐振：${plazaDamageMetrics(item).resonanceDamage.toLocaleString()}`"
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
          </div>
          <div class="pz-actions">
            <CopyShareCode :item="item" :author="shareAuthor(item)" :disabled="managing" />
            <PublicationActions v-if="canPublish" :item="item" :disabled="managing" />
            <button v-if="item.source === 'local'" type="button" class="btn btn-sm btn-danger"
              :disabled="managing" @click="removeLocalAxis(item)">删除</button>
            <RotationLoadButtons @load="loadRotation(item, $event)" />
          </div>
        </div>
      </article>
    </section>
    <dialog ref="detailDialog" class="plaza-detail" aria-labelledby="plaza-detail-title"
      @click.self="detailDialog?.close()" @close="closeDetails">
      <div v-if="selected" class="detail-body">
        <header class="detail-heading">
          <div>
            <div class="pz-title-line">
              <h2 id="plaza-detail-title">{{ selected.title }}</h2>
              <span v-for="tag in ROTATION_ROUND_TAGS.filter(tag => selected?.tags.includes(tag))" :key="tag" class="pill pill-accent">
                {{ tag }}
              </span>
            </div>
            <p class="muted">{{ selected.authorName }} · {{ selected.enemyName }} · {{ selected.totalSeconds }} 秒</p>
          </div>
          <button type="button" class="btn btn-sm" aria-label="关闭详情" autofocus @click="detailDialog?.close()">关闭</button>
        </header>
        <p v-if="selected.description" class="detail-description">
          <template v-if="videoNote">
            {{ videoNote.label }}<a :href="videoNote.href" target="_blank" rel="noopener noreferrer">{{ videoNote.href }}</a>
          </template>
          <template v-else>{{ selected.description }}</template>
        </p>
        <p v-if="selected.notes" class="detail-description">{{ selected.notes }}</p>
        <section v-if="selected.videoTiming" class="video-timing" aria-label="录像与模拟时间">
          <strong>录像战斗计时</strong>
          <div v-for="(cycle, index) in selected.videoTiming.stunCycles" :key="cycle.startSec">
            第 {{ index + 1 }} 次晕眩约 {{ cycle.startSec }} 秒 · 易伤 {{ cycle.vulnerability }} ·
            <template v-if="cycle.recoveryComplete">约 {{ cycle.lastObservedSec }} 秒回韧结束</template>
            <template v-else>约 {{ cycle.lastObservedSec }} 秒仍在回韧，随后首领血条消失</template>
          </div>
          <div v-if="detailPresentation?.firstStun" class="muted">
            本轴模拟首次晕眩 {{ (detailPresentation.firstStun.enemyStunStartTick / 10).toFixed(1) }} 秒 ·
            首轮虚弱结束 {{ ((detailPresentation.firstStunEnd ?? 0) / 10).toFixed(1) }} 秒
          </div>
          <template v-if="selected.videoTiming.reactor">
            <div>
              录像反应釜约 {{ selected.videoTiming.reactor.firstPipSec }} 秒亮起Ⅰ格 · 首轮奇袭
              {{ selected.videoTiming.reactor.firstCycleChains.map((chain) => `${chain.character} ${chain.timeSec} 秒`).join('、') }}
            </div>
            <div v-if="detailPresentation?.firstReactorFull || detailPresentation?.firstChain" class="muted">
              <template v-if="detailPresentation.firstReactorFull">
                {{ detailPresentation.firstReactorName }}的反应釜在 {{ detailPresentation.firstReactorFull.timeSec.toFixed(1) }} 秒充满
              </template>
              <template v-if="detailPresentation.firstChain">
                {{ detailPresentation.firstReactorFull ? ' · ' : '' }}首次奇袭 {{ detailPresentation.firstChain.characterName }} {{ (detailPresentation.firstChain.startTick / 10).toFixed(1) }} 秒
              </template>
            </div>
          </template>
        </section>
        <dl class="detail-stats">
          <div v-if="selected.rotationSegments">
            <dt>循环轮 DPS</dt><dd>{{ selected.rotationSegments.cycle.dps.toLocaleString() }}</dd>
            <small class="muted">首轮 DPS {{ selected.rotationSegments.opening.dps.toLocaleString() }}</small>
          </div>
          <div v-else><dt title="载入后按当前导论重新计算">{{ selected.source === 'plaza' ? '收录时 DPS' : '模拟 DPS' }}</dt><dd>{{ selected.dps.toLocaleString() }}</dd></div>
          <div><dt>总伤害</dt><dd>{{ selected.totalDamage.toLocaleString() }}</dd></div>
          <div><dt>晕眩期伤害</dt><dd>{{ selected.stunWindowDamage.toLocaleString() }}</dd></div>
          <div><dt>限定金 / 常驻金</dt><dd>{{ selected.limitedGold }} / {{ selected.standardGold }}</dd></div>
        </dl>
        <p v-if="selected.unclassifiedMotiveCount" class="muted detail-description">
          {{ selected.unclassifiedMotiveNames.join('、') }}的卡池归属待确认，暂不计金。
        </p>
        <RotationPresentation
          v-if="detailPresentation"
          :squad-cards="detailPresentation.cards"
          :groups="detailPresentation.groups"
          :total-seconds="selected.totalSeconds"
          :action-count="selected.steps.length"
        />
        <footer class="detail-footer">
          <CopyShareCode :item="selected" :author="shareAuthor(selected)" :disabled="managing" />
          <PublicationActions v-if="canPublish" :item="selected" :disabled="managing" />
          <button v-if="selected.source === 'local'" type="button" class="btn btn-sm btn-danger"
            :disabled="managing" @click="removeLocalAxis(selected)">删除</button>
          <RotationLoadButtons @load="loadRotation(selected, $event)" />
        </footer>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.code-import {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.code-import textarea {
  flex: 1;
  min-width: 0;
  resize: vertical;
}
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
  flex-wrap: wrap;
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
.pz-summary {
  flex: 1 1 240px;
  min-width: 0;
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
.pz-motive-banner {
  position: relative;
  z-index: 2;
  border: 0;
  cursor: pointer;
}
.pz-sub {
  font-size: 11px;
  margin-top: 2px;
}
.pz-desc {
  margin: 6px 0 0;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.pz-dps-box {
  margin-inline-start: auto;
  text-align: right;
}
.pz-dps-caption {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  font-size: 11px;
  white-space: nowrap;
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
.pz-actions :deep(button) {
  position: relative;
  z-index: 2;
}
.plaza-detail {
  width: min(1100px, calc(100vw - 24px));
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
.video-timing {
  display: grid;
  gap: 4px;
  margin-top: 12px;
  padding: 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
  font-size: 12px;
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
.detail-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
@media (max-width: 600px) {
  .plaza-heading {
    grid-template-columns: 1fr;
  }
  .plaza-sources {
    grid-area: 2 / 1 / 3 / 2;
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
