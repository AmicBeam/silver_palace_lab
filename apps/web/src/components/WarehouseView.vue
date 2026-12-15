<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CATALYSTS, MOTIVES, REVELATIONS, REVELATION_MAP, SUITS, getRevelationDisplayName, getTeamCatalystPowerLimit,
} from '../../../../packages/engine/src/equipmentCatalog'
import { GEAR_MAP, GEAR_LEVELS, GEAR_PIECES, GEAR_RARITIES, GEAR_REFINEMENT_LEVELS, resolveOwnedGear } from '../../../../packages/engine/src/gear'
import { createBoxRevelation, ensureDefaultBoxOwnership, getBoxCharacterLevelLimit } from '../../../../packages/engine/src/playerBox'
import { formatRevelationResearchRank } from '../../../../packages/engine/src/revelationResearch'
import { warehouseCharacters as characters } from '../../../../packages/engine/src/roster'
import { usePlayerBoxStore } from '../composables/usePlayerBoxStore'
import AssetPicker from './AssetPicker.vue'

defineProps<{ imagesReady: boolean }>()

const store = usePlayerBoxStore()
const maxLockedCharacters = 4
const warehouseCharacters = computed(() => characters.filter(({ id }) => id !== store.hiddenDetectiveId.value))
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

const selectableMotives = MOTIVES.filter(({ rarity }) => rarity !== 3)
  .sort((a, b) => b.rarity - a.rarity || a.profession.localeCompare(b.profession))
const filteredMotives = computed(() =>
  selectableMotives.filter((m) => {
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
  motives.push(...selectableMotives.filter(({ id }) => !owned.has(id))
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
  () => {
    const owned = new Set(store.activeBox.value.motives.map(({ motiveId }) => motiveId))
    return selectableMotives.filter(({ id }) => owned.has(id)).length
  },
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
          <img :src="imagesReady ? ch.avatarUrl : undefined" class="avatar" loading="lazy" decoding="async" fetchpriority="low" alt="" />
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
        2. 动机选择（已选 {{ ownedMotiveCount }} / {{ selectableMotives.length }}）
      </h3>
      <button type="button" class="btn btn-sm" :disabled="ownedMotiveCount === selectableMotives.length"
        title="补齐未拥有的动机，新增动机为共感 1" @click="selectAllMotives">一键全选</button>
    </div>

    <div class="motive-filter-bar">
      <button
        v-for="r in [
          { val: 0, label: '全部' },
          { val: 5, label: '5★' },
          { val: 4, label: '4★' },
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
        <option v-for="prof in motiveProfessions" :key="prof" :value="prof">身份：{{ prof }}</option>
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
          <img :src="imagesReady ? m.iconUrl : undefined" class="motive-icon" loading="lazy" decoding="async" fetchpriority="low" alt="" />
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
</template>

<style scoped>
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
</style>
