<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  CATALYSTS,
  CATALYST_MAP,
  CHARACTER_MAP,
  GEAR_MAP,
  GEAR_LEVELS,
  GEAR_PIECES,
  GEAR_RARITIES,
  GEAR_REFINEMENT_LEVELS,
  ORDERED_RELEASE_ROSTER,
  ROTATION_SEARCH_POLICIES,
  computeTeamCatalystPower,
  createBoxRevelation,
  ensureDefaultBoxOwnership,
  getBoxCharacterLevelLimit,
  getTeamCatalystPowerLimit,
  resolveOwnedGear,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  getRevelationDisplayName,
  formatRevelationResearchRank,
  REVELATION_MAP,
  SUITS,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import AssetPicker from './AssetPicker.vue'
import RotationLoadButtons from './RotationLoadButtons.vue'
import RotationObjectiveSelect from './RotationObjectiveSelect.vue'

const store = useLabStore()
const maxLockedCharacters = 4
const warehouseCharacters = computed(() => {
  const visibleById = new Map(store.visibleCharacters.value.map((character) => [character.id, character]))
  return ORDERED_RELEASE_ROSTER.flatMap(({ id }) => {
    const character = visibleById.get(id)
    return character ? [character] : []
  })
})
const expandedCandidateKey = ref<string | null>()
watch(store.optimizerRunning, (running) => {
  if (running) expandedCandidateKey.value = undefined
})
const rankedEntries = computed(() => {
  const result = store.optimizerResult.value ?? store.optimizerStandings.value
  if (!result) return []
  const entries = result.pairs ?? result.candidates.map((candidate) => ({
    rank: candidate.rank, teams: [candidate], harmonicDps: undefined,
  }))
  return entries.map((entry) => ({
    ...entry, key: entry.teams.map(({ team }) => team.map(({ characterId }) => characterId).join(',')).join('/'),
  }))
})
const openCandidateKey = computed(() => expandedCandidateKey.value === undefined && rankedEntries.value.length
  ? `${rankedEntries.value[0].key}:0` : expandedCandidateKey.value)
const searchProgress = computed<{ label: string; completed?: number; total?: number; unitLabel?: string }>(() => {
  const progress = store.optimizerProgress.value
  if (!progress) return { label: '准备寻优' }
  if (progress.phase === 'ranking') return { ...progress, label: '整理榜单', unitLabel: '项' }
  return {
    ...progress,
    label: progress.phase === 'matching' ? (progress.unit === 'teams' ? '枚举四人阵容' : '枚举双队配对')
      : progress.phase === 'screening' ? '初筛候选队伍' : '排轴回放与配装',
    unitLabel: progress.unit === 'teams' ? '队' : '组双队',
  }
})
const motiveProfFilter = ref<string>('全部')
const motiveRarityFilter = ref(0)
const showRevSuitDetails = ref(false)
const showCatalystInventory = ref(false)
const importText = ref('')
const showImport = ref(false)
const statusTip = ref('')
const ownedCatalystIds = computed(() => new Set(store.activeBox.value.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)))
const catalystPowerLimit = computed(() => getTeamCatalystPowerLimit(store.formulaConfig.value.maxTeamCatalystPower))
const maxCharacterLevel = computed(() => getBoxCharacterLevelLimit(store.activeBox.value.maxCharacterLevel))

async function changeCharacterLevelLimit(event: Event) {
  const input = event.target as HTMLInputElement
  const level = getBoxCharacterLevelLimit(input.valueAsNumber)
  input.value = String(level)
  store.activeBox.value.maxCharacterLevel = level
  await store.persistActiveBox()
}

async function toggleCatalyst(id: string) {
  const next = new Set(ownedCatalystIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  store.activeBox.value.availableCatalystIds = [...next]
  await store.persistActiveBox()
}

async function selectAllCatalysts() {
  store.activeBox.value.availableCatalystIds = CATALYSTS.map(({ id }) => id)
  await store.persistActiveBox()
}

function equippedCatalystNames(ids?: string[]): string {
  return (ids ?? []).map((id) => CATALYST_MAP.get(id)?.name).filter(Boolean).join('、') || '—'
}

const signedDps = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })

const gearToAdd = ref<string | null>(null)
const gearRefinementToAdd = ref(0)
const gearPickerOptions = GEAR_PIECES.filter(({ level }) => level < 80)
  .sort((a, b) => b.level - a.level || b.rarity - a.rarity)
  .map((piece) => ({
    value: piece.id,
    label: piece.name,
    sublabel: `${piece.slot} · Lv.${piece.level} · ${piece.rarity}★`,
    meta: piece.id,
  }))
const inventoryGear = computed(() => store.activeBox.value.exactGears.flatMap((entry) => {
  const piece = resolveOwnedGear(entry)
  return piece ? [{ uid: entry.uid, piece }] : []
}))

async function addOwnedGear() {
  const gearId = gearToAdd.value
  if (!gearId || !GEAR_MAP.has(gearId)) return
  store.activeBox.value.exactGears.push({ uid: `gear_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, gearId, refinement: gearRefinementToAdd.value })
  gearToAdd.value = null
  gearRefinementToAdd.value = 0
  await store.persistActiveBox()
}

async function removeOwnedGear(uid: string) {
  store.activeBox.value.exactGears = store.activeBox.value.exactGears.filter((item) => item.uid !== uid)
  await store.persistActiveBox()
}

const ownedCharMap = computed(
  () => new Map(store.activeBox.value.characters.map((c) => [c.characterId, c])),
)

const sortedMotives = [...MOTIVES].sort((a, b) => b.rarity - a.rarity || a.profession.localeCompare(b.profession))
const filteredMotives = computed(() =>
  sortedMotives.filter((m) => {
    if (motiveProfFilter.value !== '全部' && m.profession !== motiveProfFilter.value) return false
    if (motiveRarityFilter.value > 0 && m.rarity !== motiveRarityFilter.value) return false
    return true
  }),
)
const motiveProfessions = ['全部', '英雄', '凶手', '亡者', '护卫', '救星', '证人']

function getOwnedMotiveCopies(motiveId: string) {
  return store.activeBox.value.motives.filter((m) => m.motiveId === motiveId)
}

async function toggleOwnedMotive(motiveId: string) {
  const copies = getOwnedMotiveCopies(motiveId)
  if (!copies.length) return addMotiveCopy(motiveId)
  store.activeBox.value.motives = store.activeBox.value.motives.filter((m) => m.motiveId !== motiveId)
  await store.persistActiveBox()
}

async function addMotiveCopy(motiveId: string) {
  store.activeBox.value.motives.push({
    uid: `m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    motiveId,
    refinement: 1,
  })
  await store.persistActiveBox()
}

async function removeMotive(uid: string) {
  store.activeBox.value.motives = store.activeBox.value.motives.filter((m) => m.uid !== uid)
  await store.persistActiveBox()
}

function addMissingMotives() {
  const { motives } = store.activeBox.value
  const owned = new Set(motives.map(({ motiveId }) => motiveId))
  motives.push(...MOTIVES.filter(({ id }) => !owned.has(id))
    .map(({ id }) => ({ uid: `m_default_${id}`, motiveId: id, refinement: 1 })))
}

async function selectAllMotives() {
  addMissingMotives()
  await store.persistActiveBox()
  statusTip.value = '已全选动机，新增动机为共感 1'
}

async function restoreDefaultOwnership() {
  const box = store.activeBox.value
  const existingRevIds = new Set(box.revelations.filter(({ fixedRarity }) => !fixedRarity)
    .map(({ revelationId }) => REVELATION_MAP.get(revelationId)?.familyId))
  for (const r of REVELATIONS) {
    if (!existingRevIds.has(r.id)) {
      box.revelations.push(createBoxRevelation(r.id, box.quickGearRarity ?? 3, `r_all_${r.id}`))
    }
  }
  box.availableSuitIds = SUITS.map((s) => s.id)
  await store.persistActiveBox()
  statusTip.value = '已全选启示和行装套装'
}

const ownedMotiveCount = computed(
  () => new Set(store.activeBox.value.motives.map(({ motiveId }) => motiveId).filter((id) => MOTIVE_MAP.has(id))).size,
)

function ownedRevelationKey(id: string) {
  return REVELATION_MAP.get(id)?.familyId ?? id
}
const ownedRevIdSet = computed(() => new Set(store.activeBox.value.revelations.filter(({ fixedRarity }) => !fixedRarity)
  .map(({ revelationId }) => ownedRevelationKey(revelationId))))
const recordedRevelations = computed(() => store.activeBox.value.revelations.flatMap(({ uid, revelationId, fixedRarity }) => {
  const book = REVELATION_MAP.get(revelationId)
  return fixedRarity && book ? [{ uid, book }] : []
}))
const ownedStandardRevelations = computed(() => REVELATIONS.filter(({ id }) => ownedRevIdSet.value.has(id)).length)
async function changeGearRarity(event: Event) {
  const box = store.activeBox.value
  box.quickGearRarity = Number((event.target as HTMLSelectElement).value)
  box.revelations = ensureDefaultBoxOwnership(box).revelations
  await store.persistActiveBox()
}

async function toggleRevelation(revId: string) {
  const idx = store.activeBox.value.revelations.findIndex((r) => !r.fixedRarity && ownedRevelationKey(r.revelationId) === revId)
  if (idx >= 0) {
    store.activeBox.value.revelations.splice(idx, 1)
  } else {
    const box = store.activeBox.value
    box.revelations.push(createBoxRevelation(revId, box.quickGearRarity ?? 3, `r_${Date.now()}_${revId}`))
  }
  await store.persistActiveBox()
}

async function removeRecordedRevelation(uid: string) {
  const box = store.activeBox.value
  box.revelations = box.revelations.filter((item) => item.uid !== uid)
  await store.persistActiveBox()
}

async function toggleOwnedChar(charId: string) {
  const box = store.activeBox.value
  const idx = box.characters.findIndex((c) => c.characterId === charId)
  if (idx >= 0) {
    if (box.characters.length <= 1) return
    box.characters.splice(idx, 1)
    store.optimizerOptions.lockedCharacterIds = store.optimizerOptions.lockedCharacterIds.filter((id) => id !== charId)
  } else {
    box.characters.push({ characterId: charId, level: 80, constellation: 0, skillLevel: 10 })
  }
  await store.persistActiveBox()
}

async function toggleSuit(suitId: string) {
  const arr = store.activeBox.value.availableSuitIds
  const idx = arr.indexOf(suitId)
  if (idx >= 0) arr.splice(idx, 1)
  else arr.push(suitId)
  await store.persistActiveBox()
}

function toggleLockedChar(charId: string) {
  const arr = store.optimizerOptions.lockedCharacterIds
  const idx = arr.indexOf(charId)
  if (idx >= 0) arr.splice(idx, 1)
  else if (arr.length < maxLockedCharacters) arr.push(charId)
}

function exportBoxJson() {
  const blob = new Blob([JSON.stringify(store.activeBox.value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `silver-palace-box-${Date.now()}.json`
  a.click()
  URL.revokeObjectURL(url)
}

async function importBoxJson() {
  try {
    const parsed = JSON.parse(importText.value)
    if (!parsed || !Array.isArray(parsed.characters)) throw new Error('无效的仓库 JSON 格式')
    parsed.id = store.activeBox.value.id
    parsed.importSource = 'json'
    Object.assign(store.activeBox.value, ensureDefaultBoxOwnership(parsed))
    store.optimizerOptions.lockedCharacterIds = store.optimizerOptions.lockedCharacterIds.filter((id) => ownedCharMap.value.has(id))
    await store.persistActiveBox()
    showImport.value = false
    importText.value = ''
    statusTip.value = '仓库 JSON 导入成功并已缓存至 IndexedDB'
  } catch (err) {
    statusTip.value = `导入失败：${err instanceof Error ? err.message : String(err)}`
  }
}
</script>

<template>
  <div class="opt-grid">
    <!-- Left: Local Player Box Cache -->
    <section class="card">
      <div class="card-title">
        <span>我的本地仓库（IndexedDB 缓存 · 暂不接外部同步）</span>
        <div style="display: flex; gap: 6px">
          <button type="button" class="btn btn-sm" @click="exportBoxJson">导出 JSON</button>
          <button type="button" class="btn btn-sm" @click="showImport = !showImport">导入 JSON</button>
        </div>
      </div>

      <div v-if="statusTip" class="pill pill-success" style="margin-bottom: 10px">{{ statusTip }}</div>

      <div v-if="showImport" style="margin-bottom: 12px">
        <textarea
          v-model="importText"
          rows="4"
          class="field-input"
          placeholder="粘贴导出的仓库 JSON 内容..."
        />
        <button type="button" class="btn btn-sm btn-primary" style="margin-top: 6px" @click="importBoxJson">
          确认覆盖导入
        </button>
      </div>

      <div class="box-mode-row box-settings">
        <label>
          <span class="muted">仓库名称</span>
          <input
            v-model="store.activeBox.value.name"
            class="field-input"
            @change="store.persistActiveBox()"
          />
        </label>
        <label>
          <span class="muted">行装录入方式</span>
          <select v-model="store.activeBox.value.mode" class="field-select" @change="store.persistActiveBox()">
            <option value="quick">按套装</option>
            <option value="exact">按单件</option>
          </select>
        </label>
        <label>
          <span class="muted">{{ store.activeBox.value.mode === 'quick' ? '启示 / 行装品质' : '启示品质' }}</span>
          <select :value="store.activeBox.value.quickGearRarity" class="field-select" @change="changeGearRarity">
            <option v-for="rarity in GEAR_RARITIES" :key="rarity" :value="rarity">{{ rarity }} 星</option>
          </select>
        </label>
        <label v-if="store.activeBox.value.mode === 'quick'">
          <span class="muted">行装等级</span>
          <select v-model.number="store.activeBox.value.quickGearLevel" class="field-select" @change="store.persistActiveBox()">
            <option v-for="level in GEAR_LEVELS" :key="level" :value="level">Lv.{{ level }}</option>
          </select>
        </label>
        <label>
          <span class="muted">附记强化</span>
          <select v-model="store.activeBox.value.revelationResearchLevel" class="field-select"
            @change="store.persistActiveBox()">
            <option :value="null">无附记</option>
            <option v-for="level in 5" :key="level" :value="level - 1">{{ formatRevelationResearchRank(level - 1) }}</option>
          </select>
        </label>
        <label v-if="store.activeBox.value.mode === 'quick'">
          <span class="muted">行装精炼</span>
          <select v-model.number="store.activeBox.value.quickGearRefinement" class="field-select" @change="store.persistActiveBox()">
            <option v-for="level in GEAR_REFINEMENT_LEVELS" :key="level" :value="level">{{ level }}</option>
          </select>
        </label>
      </div>

      <div v-if="store.activeBox.value.mode === 'exact'" class="rev-suit-details">
        <div class="box-mode-row">
          <AssetPicker v-model="gearToAdd" :options="gearPickerOptions" placeholder="选择一件已拥有的行装" />
          <select v-model.number="gearRefinementToAdd" class="field-select" aria-label="行装精炼">
            <option v-for="level in GEAR_REFINEMENT_LEVELS" :key="level" :value="level">精炼 Lv.{{ level }}</option>
          </select>
          <button type="button" class="btn btn-sm" :disabled="!gearToAdd" @click="addOwnedGear">加入仓库</button>
        </div>
        <div class="tag-wrap">
          <button v-for="{ uid, piece } in inventoryGear" :key="uid" type="button" class="btn btn-sm"
            :title="`移除 ${piece.name}`" @click="removeOwnedGear(uid)">
            {{ piece.name }} · Lv.{{ piece.level }} · {{ piece.rarity }}★ · 精炼 {{ piece.refinement }} ×
          </button>
        </div>
      </div>

      <!-- Owned Characters -->
      <div class="char-box-heading">
        <h3 class="sub-h3">1. 已拥有角色（已选 {{ store.activeBox.value.characters.length }} / {{ warehouseCharacters.length }}）</h3>
        <label class="char-level-cap">
          <span class="muted">最大角色等级</span>
          <input type="number" min="1" max="80" step="1" class="field-input"
            :value="maxCharacterLevel" @change="changeCharacterLevelLimit" :disabled="store.optimizerRunning.value" />
        </label>
      </div>
      <div class="char-box-grid">
        <div
          v-for="ch in warehouseCharacters"
          :key="ch.id"
          class="char-box-item"
          :class="{ owned: ownedCharMap.has(ch.id) }"
        >
          <div class="char-box-top" @click="toggleOwnedChar(ch.id)">
            <img :src="ch.avatarUrl" class="avatar" alt="" />
            <div style="flex: 1; min-width: 0">
              <strong>{{ ch.name }}</strong>
              <div class="muted">{{ [ch.element, ch.profession, ch.roleTag].filter(Boolean).join(' · ') }}</div>
            </div>
            <input type="checkbox" :checked="ownedCharMap.has(ch.id)" @click.stop="toggleOwnedChar(ch.id)" />
          </div>
          <div v-if="ownedCharMap.has(ch.id)" class="char-box-controls">
            <label>
              <span>本性</span>
              <input
                v-model.number="ownedCharMap.get(ch.id)!.constellation"
                type="number"
                min="0"
                max="6"
                class="field-input"
                @change="store.persistActiveBox()"
              />
            </label>
            <label>
              <span>技能</span>
              <input
                v-model.number="ownedCharMap.get(ch.id)!.skillLevel"
                type="number"
                min="1"
                max="20"
                class="field-input"
                @change="store.persistActiveBox()"
              />
            </label>
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': store.optimizerOptions.lockedCharacterIds.includes(ch.id) }"
              :aria-pressed="store.optimizerOptions.lockedCharacterIds.includes(ch.id)"
              :disabled="store.optimizerOptions.lockedCharacterIds.length >= maxLockedCharacters && !store.optimizerOptions.lockedCharacterIds.includes(ch.id)"
              title="锁定为寻优必带角色"
              @click="toggleLockedChar(ch.id)"
            >
              {{ store.optimizerOptions.lockedCharacterIds.includes(ch.id) ? '已必带' : '必带' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Owned Motives -->
      <div class="section-head-row">
        <h3 class="sub-h3" style="margin: 0">
          2. 动机选择（已选 {{ ownedMotiveCount }} / {{ MOTIVES.length }}）
        </h3>
        <button type="button" class="btn btn-sm" :disabled="ownedMotiveCount === MOTIVES.length"
          title="补齐未拥有的动机，新增动机为共感 1" @click="selectAllMotives">一键全选</button>
      </div>

      <div class="motive-filter-bar">
        <button
          v-for="r in [
            { val: 0, label: '全部' },
            { val: 5, label: '5★' },
            { val: 4, label: '4★' },
            { val: 3, label: '3★' },
          ]"
          :key="r.val"
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': motiveRarityFilter === r.val }"
          @click="motiveRarityFilter = r.val"
        >
          {{ r.label }}
        </button>
        <select v-model="motiveProfFilter" class="field-select" style="width: auto; padding: 3px 8px; font-size: 12px">
          <option v-for="prof in motiveProfessions" :key="prof" :value="prof">职业：{{ prof }}</option>
        </select>
      </div>

      <div class="motive-box-grid">
        <div
          v-for="m in filteredMotives"
          :key="m.id"
          class="motive-box-card"
          :class="{ owned: getOwnedMotiveCopies(m.id).length > 0 }"
        >
          <div class="motive-box-top" @click="toggleOwnedMotive(m.id)">
            <img :src="m.iconUrl" class="motive-icon" alt="" />
            <div style="flex: 1; min-width: 0">
              <div class="motive-name-row">
                <strong class="motive-title">{{ m.name }}</strong>
                <span class="motive-stars" :class="`star-${m.rarity}`">
                  {{ m.rarity }}★
                </span>
              </div>
              <div class="muted" style="font-size: 11px">
                {{ m.profession }} · 攻 {{ Math.floor(m.statsLv80.atk) }}
              </div>
            </div>
            <input
              type="checkbox"
              :checked="getOwnedMotiveCopies(m.id).length > 0"
              @click.stop="toggleOwnedMotive(m.id)"
            />
          </div>
          <div v-if="getOwnedMotiveCopies(m.id).length > 0" class="motive-copies-list">
            <div v-for="(copy, cIdx) in getOwnedMotiveCopies(m.id)" :key="copy.uid" class="motive-copy-row">
              <span class="muted">共感</span>
              <input
                v-model.number="copy.refinement"
                type="number"
                min="1"
                max="5"
                class="field-input copy-ref-input"
                @change="store.persistActiveBox()"
              />
              <button
                v-if="cIdx === 0"
                type="button"
                class="btn btn-sm"
                title="如果拥有多件同名动机，点击追加副本"
                @click="addMotiveCopy(m.id)"
              >
                +副本
              </button>
              <button
                v-else
                type="button"
                class="chip-x"
                title="移除此副本"
                @click="removeMotive(copy.uid)"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Default-owned Revelations & 行装 Suits (collapsible fine-tuning) -->
      <div class="default-owned-banner">
        <div>
          <strong style="font-size: 12px">3. 启示与行装套装（默认全部拥有）</strong>
          <div class="muted" style="font-size: 11px">
            启示 {{ ownedStandardRevelations }}/{{ REVELATIONS.length }}
            <span v-if="recordedRevelations.length"> · 单独录入 {{ recordedRevelations.length }} 件</span>
            <span v-if="store.activeBox.value.mode === 'quick'"> · 行装套装 {{ store.activeBox.value.availableSuitIds.length }}/{{ SUITS.length }}</span>
          </div>
        </div>
        <div style="display: flex; gap: 6px">
          <button type="button" class="btn btn-sm" @click="restoreDefaultOwnership">一键全选</button>
          <button type="button" class="btn btn-sm" @click="showRevSuitDetails = !showRevSuitDetails">
            {{ showRevSuitDetails ? '收起微调' : '展开微调' }}
          </button>
        </div>
      </div>

      <div v-if="showRevSuitDetails" class="rev-suit-details">
        <div class="muted" style="margin-bottom: 6px">启示（点击取消/勾选）：</div>
        <div class="tag-wrap" style="margin-bottom: 10px">
          <button
            v-for="r in REVELATIONS"
            :key="r.id"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': ownedRevIdSet.has(r.id) }"
            :title="`${r.mainStat.label} · ${r.passiveText}`"
            @click="toggleRevelation(r.id)"
          >
            {{ getRevelationDisplayName(r) }}
          </button>
        </div>
        <template v-if="recordedRevelations.length">
          <div class="muted" style="margin-bottom: 6px">按实际品质录入的启示</div>
          <div class="tag-wrap" style="margin-bottom: 10px">
            <button v-for="{ uid, book } in recordedRevelations" :key="uid" type="button" class="btn btn-sm btn-primary"
              :title="`移除 ${book.name}`" @click="removeRecordedRevelation(uid)">
              {{ book.name }} · {{ book.rarity }} 星 ×
            </button>
          </div>
        </template>
        <div v-if="store.activeBox.value.mode === 'quick'" class="muted" style="margin-bottom: 6px">行装套装</div>
        <div v-if="store.activeBox.value.mode === 'quick'" class="tag-wrap">
          <button
            v-for="s in SUITS"
            :key="s.id"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': store.activeBox.value.availableSuitIds.includes(s.id) }"
            @click="toggleSuit(s.id)"
          >
            {{ s.name }}
          </button>
        </div>
      </div>
      <div class="default-owned-banner">
        <div>
          <strong>反应釜催化剂仓库</strong>
          <div class="muted">已拥有 {{ ownedCatalystIds.size }} / {{ CATALYSTS.length }} · 队伍功率上限 {{ catalystPowerLimit }}</div>
        </div>
        <div style="display: flex; gap: 6px">
          <button type="button" class="btn btn-sm" @click="selectAllCatalysts">全选催化剂</button>
          <button type="button" class="btn btn-sm" :aria-expanded="showCatalystInventory" @click="showCatalystInventory = !showCatalystInventory">
            {{ showCatalystInventory ? '收起催化剂' : '编辑催化剂' }}
          </button>
        </div>
      </div>
      <div v-if="showCatalystInventory" class="rev-suit-details tag-wrap">
        <button
          v-for="catalyst in CATALYSTS"
          :key="catalyst.id"
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': ownedCatalystIds.has(catalyst.id) }"
          :aria-pressed="ownedCatalystIds.has(catalyst.id)"
          :title="catalyst.desc"
          @click="toggleCatalyst(catalyst.id)"
        >
          {{ catalyst.name }}
        </button>
      </div>
    </section>

    <!-- Right: Optimal DPS Solver & ZZZ-Analytics-style Leaderboard -->
    <section class="card">
      <div class="card-title">
        <span>仓库智能寻优 · 最优 DPS 打法榜单</span>
      </div>

      <div class="solver-controls">
        <label>
          <span class="muted">排轴权重</span>
          <select v-model="store.optimizerOptions.rotationPolicy" class="field-select" :disabled="store.optimizerRunning.value">
            <option v-for="policy in ROTATION_SEARCH_POLICIES" :key="policy.id" :value="policy.id">{{ policy.name }}</option>
          </select>
        </label>
        <RotationObjectiveSelect
          v-model="store.rotationObjective.value"
          :can-kill="store.canKillEnemy.value"
          :disabled="store.optimizerRunning.value"
        />
        <label>
          <span class="muted">榜单数量</span>
          <input
            v-model.number="store.optimizerOptions.topK"
            type="number"
            min="1"
            max="10"
            class="field-input"
            style="width: 70px"
            :disabled="store.optimizerRunning.value"
          />
        </label>
        <label class="two-team-toggle" title="同一种动机只装备一次，双队共用此限制">
          <input v-model="store.optimizerOptions.disallowDuplicateMotives" type="checkbox" :disabled="store.optimizerRunning.value" />
          <span>不装备重复动机</span>
        </label>
        <label class="two-team-toggle">
          <input v-model="store.optimizerOptions.twoTeams" type="checkbox" :disabled="store.optimizerRunning.value" />
          <span>同时寻优两队</span>
        </label>
        <label class="two-team-toggle" title="每支队伍各带一名具有治疗标签的角色">
          <input v-model="store.optimizerOptions.requireSurvivalSlot" type="checkbox" :disabled="store.optimizerRunning.value" />
          <span>必带一名生存位</span>
        </label>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="store.optimizerRunning.value"
          @click="store.runBoxOptimizer()"
        >
          {{ store.optimizerRunning.value ? '寻优中…' : '开始计算最优 DPS 打法' }}
        </button>
      </div>
      <div v-if="store.optimizerRunning.value" class="optimizer-progress">
        <div id="optimizer-progress-status" class="optimizer-progress-label" role="status">
          <span>{{ searchProgress.label }}</span>
          <span v-if="searchProgress.total !== undefined" class="muted">
            已完成 {{ searchProgress.completed?.toLocaleString() }} / {{ searchProgress.total.toLocaleString() }} {{ searchProgress.unitLabel }}
          </span>
        </div>
        <progress
          :value="searchProgress.completed ?? 0"
          :max="searchProgress.total || 1"
          aria-label="寻优进度"
          aria-describedby="optimizer-progress-status"
        />
      </div>
      <p v-if="store.optimizerOptions.twoTeams" class="muted pair-note">
        两队各 4 人，角色互不重复，按两队 DPS 的调和平均值排名。必带角色可在任一队。
      </p>

      <p v-if="store.optimizerError.value" class="empty-opt" role="alert">{{ store.optimizerError.value }}</p>
      <div v-if="!store.optimizerRunning.value && !store.optimizerResult.value && !store.optimizerError.value" class="empty-opt">
        点击「开始计算最优 DPS 打法」，按仓库中的角色、动机、行装、启示和催化剂模拟并排名。
      </div>

      <div v-else-if="store.optimizerResult.value || rankedEntries.length">
        <div v-if="store.optimizerResult.value?.message" class="empty-opt">
          <p role="status">{{ store.optimizerResult.value.message }}</p>
          <button
            v-if="store.optimizerResult.value.canSearchMore"
            type="button"
            class="btn btn-primary"
            title="搜索直伤队和谐振队模板之外的阵容"
            @click="store.runBoxOptimizer('other')"
          >更多寻优</button>
        </div>
        <p v-if="store.optimizerResult.value" class="muted" style="margin: 8px 0 12px">
          已筛查 {{ store.optimizerResult.value.evaluatedTeams }} 套队伍 ·
          {{ store.optimizerResult.value.evaluatedStrategies }} 个策略结果 · 耗时
          {{ store.optimizerResult.value.elapsedMs }} ms（目标：{{ store.enemy.value.name }}）
        </p>
        <p v-else class="muted" style="margin: 8px 0 12px">
          {{ store.optimizerRunning.value ? '当前榜单 · 按已完成方案排序' : '已完成的方案' }}
        </p>

        <div class="leaderboard-list">
          <section v-for="entry in rankedEntries" :key="entry.key" :class="{ 'lb-pair': entry.harmonicDps !== undefined }">
            <header v-if="entry.harmonicDps !== undefined" class="pair-heading">
              <strong>#{{ entry.rank }} · 双队组合</strong>
              <span>调和平均 DPS <strong>{{ entry.harmonicDps.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) }}</strong></span>
            </header>
            <div
              v-for="(cand, idx) in entry.teams"
              :key="`${entry.key}:${idx}`"
              class="lb-card"
            >
              <div class="lb-head" @click="expandedCandidateKey = openCandidateKey === `${entry.key}:${idx}` ? null : `${entry.key}:${idx}`">
                <div class="lb-rank">{{ entry.harmonicDps === undefined ? `#${cand.rank}` : `队 ${idx + 1}` }}</div>
                <div class="lb-avatars">
                  <img
                    v-for="m in cand.team"
                    :key="m.slot"
                    :src="CHARACTER_MAP.get(m.characterId!)?.avatarUrl"
                    class="avatar"
                    :title="CHARACTER_MAP.get(m.characterId!)?.name"
                    alt=""
                  />
                </div>
                <div class="lb-main">
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                    <strong>{{ cand.gearAssignments.map((g) => g.characterName).join(' / ') }}</strong>
                    <span class="pill">{{ cand.strategy.name }}</span>
                    <span v-if="cand.timeline.rotationBalance" class="pill">
                      {{ cand.timeline.rotationBalance.sustainable ? '资源闭合' : '资源未闭合' }}
                    </span>
                  </div>
                  <div class="muted">
                    时长 {{ cand.timeline.totalSeconds }}s · 总伤 {{ cand.timeline.totalDamage.toLocaleString() }} · 破韧 {{ cand.timeline.stunCount }} 次 · 谐振
                    {{ cand.timeline.resonanceCount }} 次
                    · 催化剂功率 {{ computeTeamCatalystPower(cand.team) }} / {{ catalystPowerLimit }}
                  </div>
                  <div v-if="cand.timeline.enemyKill" class="muted">
                    {{ cand.timeline.enemyKill.tick === null ? '180 秒内未击杀' : '已击杀' }}
                  </div>
                  <div v-else-if="cand.stunCycleCompleted === false" class="muted">未完成首轮回韧</div>
                </div>
                <div class="lb-dps">
                  <strong style="color: var(--accent); font-size: 18px">{{ cand.timeline.dps.toLocaleString() }}</strong>
                  <span class="muted">期望 DPS</span>
                </div>
              </div>

              <div v-if="openCandidateKey === `${entry.key}:${idx}`" class="lb-detail">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>角色</th>
                      <th>分配动机</th>
                      <th>行装套装</th>
                      <th>分配启示</th>
                      <th>催化剂</th>
                      <th>伤害占比</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="g in cand.gearAssignments" :key="g.slot">
                      <td>
                        <strong>{{ g.characterName }}</strong>
                        <span v-if="!cand.steps.some(({ slot }) => slot === g.slot)" class="pill idle-tag">未出手</span>
                      </td>
                      <td>{{ g.motiveName }}</td>
                      <td>{{ g.suitName }}</td>
                      <td>{{ g.revelationName }}</td>
                      <td>{{ equippedCatalystNames(cand.team.find(({ slot }) => slot === g.slot)?.catalystIds) }}</td>
                      <td>{{ cand.timeline.slotShare[g.slot] }}%</td>
                    </tr>
                  </tbody>
                </table>

                <RotationLoadButtons style="margin-top: 10px" @load="store.loadCandidateIntoWorkspace(cand, $event)" />
                <details v-if="cand.idleReplacements?.length" class="idle-replacements">
                  <summary>同轴替换未出手角色（{{ cand.idleReplacements.length }}）</summary>
                  <div class="idle-replacements-scroll">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>替换位置</th>
                          <th>替换角色</th>
                          <th>替换后 DPS</th>
                          <th>变化</th>
                          <th>作战状态</th>
                          <th>载入方案</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="trial in cand.idleReplacements" :key="`${trial.member.slot}:${trial.member.characterId}`">
                          <td>{{ cand.gearAssignments.find(({ slot }) => slot === trial.member.slot)?.characterName }}</td>
                          <td><strong>{{ CHARACTER_MAP.get(trial.member.characterId ?? '')?.name }}</strong></td>
                          <td>{{ trial.dps.toLocaleString() }}</td>
                          <td>{{ trial.dps === cand.timeline.dps ? '持平' : signedDps.format(trial.dps - cand.timeline.dps) }}</td>
                          <td>
                            <span v-if="trial.sustainable !== undefined" class="pill">
                              {{ trial.sustainable ? '循环自检通过' : '循环自检未通过' }}
                            </span>
                          </td>
                          <td><RotationLoadButtons @load="store.loadCandidateIntoWorkspace(cand, $event, trial)" /></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            </div>
          </section>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.opt-grid {
  display: grid;
  grid-template-columns: 520px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
@media (max-width: 1120px) {
  .opt-grid {
    grid-template-columns: 1fr;
  }
}
.box-mode-row {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}
.box-settings {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(124px, 1fr));
}
.box-settings label { min-width: 0; }
.box-settings select { width: 100%; }
.sub-h3 {
  font-size: 13px;
  margin: 14px 0 8px;
  color: var(--text-secondary);
}
.char-box-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  margin: 14px 0 8px;
}
.char-box-heading .sub-h3 { margin: 0; }
.char-level-cap { display: flex; align-items: center; gap: 6px; }
.char-level-cap .field-input { width: 64px; }
.char-box-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
}
.char-box-item {
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  padding: 7px 8px;
  background: var(--bg-subtle);
  opacity: 0.72;
}
.char-box-item.owned {
  background: var(--bg-surface);
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  opacity: 1;
}
.char-box-top {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.char-box-controls {
  display: flex;
  gap: 6px;
  align-items: flex-end;
  margin-top: 6px;
}
.char-box-controls label {
  flex: 1;
  font-size: 11px;
  color: var(--text-secondary);
}
.inline-add-row {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}
.section-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin: 14px 0 8px;
}
.motive-filter-bar {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
  margin-bottom: 8px;
}
.motive-box-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  max-height: 360px;
  overflow-y: auto;
  padding-right: 2px;
}
.motive-box-card {
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  padding: 7px 8px;
  background: var(--bg-subtle);
  opacity: 0.72;
}
.motive-box-card.owned {
  background: var(--bg-surface);
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  opacity: 1;
}
.motive-box-top {
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
}
.motive-icon {
  width: 34px;
  height: 34px;
  border-radius: 7px;
  object-fit: cover;
  background: #141a26;
  border: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.motive-name-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.motive-title {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.motive-stars {
  font-size: 10px;
  font-weight: 800;
  flex-shrink: 0;
}
.motive-stars.star-5 {
  color: #d97706;
}
.motive-stars.star-4 {
  color: #7c3aed;
}
.motive-copies-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px dashed var(--border-subtle);
}
.motive-copy-row {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
}
.copy-ref-input {
  width: 48px;
  padding: 2px 5px;
  font-size: 11px;
}
.default-owned-banner {
  margin-top: 14px;
  padding: 9px 11px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rev-suit-details {
  margin-top: 8px;
  padding: 10px;
  border-radius: 9px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  max-height: 240px;
  overflow-y: auto;
}
.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.inv-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.chip-x {
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--danger);
  font-weight: 700;
  padding: 0 2px;
}
.solver-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-end;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.two-team-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.pair-note { margin: 8px 0 0; }
.optimizer-progress {
  display: grid;
  gap: 8px;
  padding: 12px 0;
}
.optimizer-progress-label {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 12px;
  font-size: 13px;
}
.optimizer-progress progress {
  display: block;
  width: 100%;
  height: 10px;
  appearance: none;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
}
.optimizer-progress progress::-webkit-progress-bar {
  background: var(--bg-subtle);
}
.optimizer-progress progress::-webkit-progress-value {
  background: var(--accent);
}
.optimizer-progress progress::-moz-progress-bar {
  background: var(--accent);
}
.empty-opt {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
}
.empty-opt p { margin: 0; }
.empty-opt button { margin-top: 12px; }
.leaderboard-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lb-pair {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-subtle);
}
.pair-heading {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 13px;
}
.pair-heading span strong { color: var(--accent); }
.lb-card {
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-surface);
}
.lb-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
  background: var(--bg-subtle);
}
.lb-rank {
  font-size: 16px;
  font-weight: 800;
  color: var(--accent);
  min-width: 28px;
}
.lb-avatars {
  display: flex;
  gap: 4px;
}
.lb-main {
  flex: 1;
  min-width: 0;
}
.lb-dps {
  text-align: right;
  display: flex;
  flex-direction: column;
}
.lb-detail {
  padding: 12px;
  border-top: 1px solid var(--border-subtle);
}
.idle-tag { margin-left: 6px; }
.idle-replacements {
  margin-top: 12px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
}
.idle-replacements summary {
  cursor: pointer;
  font-weight: 600;
}
.idle-replacements-scroll {
  margin-top: 8px;
  overflow-x: auto;
}
.hints-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--success-soft);
  font-size: 12px;
}
.hint-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}
</style>
