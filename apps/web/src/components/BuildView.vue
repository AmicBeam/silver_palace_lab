<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CATALYSTS,
  CATALYST_MAP,
  CHARACTERS,
  CHARACTER_MAP,
  ENEMIES,
  MAX_CATALYSTS_PER_MEMBER,
  MOTIVES,
  REVELATIONS,
  REVELATION_MAP,
  SUBSTAT_UNIT_VALUES,
  SUITS,
  computeMemberCatalystPower,
  computeTeamCatalystPower,
  createPresetSubstats,
  pickBestMotiveForProfession,
} from '@sp-lab/engine'
import type { CatalystDef, SubstatAllocation } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import AssetPicker, { type AssetPickerOption } from './AssetPicker.vue'
import LoadoutRankPanel from './LoadoutRankPanel.vue'
import BuildExportModal from './BuildExportModal.vue'

const store = useLabStore()
const activeSlot = ref(0)
const showLoadoutRank = ref(false)
const exportModalOpen = ref(false)
const compareAddedToast = ref(false)

const currentMember = computed(() => store.team.value[activeSlot.value])
const currentChar = computed(() =>
  currentMember.value?.characterId ? CHARACTER_MAP.get(currentMember.value.characterId) ?? null : null,
)
const currentComputed = computed(() => store.teamStats.value.members.get(activeSlot.value) ?? null)
const currentRev = computed(() =>
  currentMember.value?.revelationId ? REVELATION_MAP.get(currentMember.value.revelationId) ?? null : null,
)

const matchingMotives = computed(() => {
  if (!currentChar.value) return MOTIVES
  return MOTIVES.filter((m) => m.profession === currentChar.value!.profession)
})

const characterPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '（空槽位）', sublabel: '不编入角色' },
  ...CHARACTERS.map((c) => ({
    value: c.id,
    label: c.name,
    iconUrl: c.avatarUrl,
    rarity: c.rarity,
    badgeIcons: [c.elementIconUrl, c.professionIconUrl].filter(Boolean),
    tag: c.element,
    tagClass: `elem-${c.element}`,
    sublabel: `${c.profession} · 绝技上限 ${c.ultMax}`,
    meta: `Lv.80 攻 ${Math.floor(c.statsLv80.atk)} · 生 ${Math.floor(c.statsLv80.hp)}`,
  })),
])

const motivePickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无动机', sublabel: '不装配角色动机' },
  ...matchingMotives.value.map((m) => ({
    value: m.id,
    label: m.name,
    iconUrl: m.iconUrl,
    rarity: m.rarity,
    badgeIcons: [m.professionIconUrl].filter(Boolean),
    tag: m.profession,
    sublabel: `Lv.80 攻 ${Math.floor(m.statsLv80.atk)} · 生 ${Math.floor(m.statsLv80.hp)}`,
    meta: m.refinements[0]?.desc ?? '',
  })),
])

const suitPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无套装', sublabel: '不装配演绎套装' },
  ...SUITS.map((s) => ({
    value: s.id,
    label: s.name,
    iconUrl: s.iconUrl,
    tag: s.threshold ? s.threshold.desc : '无阈值',
    tagClass: s.threshold ? 'pill-gold' : '',
    sublabel: s.effectText,
  })),
])

const revelationPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无启示', sublabel: '不装配 5 号位启示' },
  ...REVELATIONS.map((r) => ({
    value: r.id,
    label: r.name,
    iconUrl: r.iconUrl,
    tag: `主：${r.mainStat.label}`,
    sublabel: r.substats.map((s) => s.label).join(' / '),
    meta: r.passiveText,
  })),
])

function onCharacterChange(slot: number, nextId: string | null) {
  const member = store.team.value[slot]
  if (!member) return
  if (!nextId) {
    member.characterId = null
    return
  }
  member.characterId = nextId
  const ch = CHARACTER_MAP.get(nextId)
  if (ch) {
    const curMotive = member.motiveId ? MOTIVES.find((m) => m.id === member.motiveId) : null
    if (!curMotive || curMotive.profession !== ch.profession) {
      const bestMotive = pickBestMotiveForProfession(ch.profession)
      member.motiveId = bestMotive ? bestMotive.id : null
    }
  }
}

function applySubstatTier(tier: 'starter' | 'standard' | 'endgame') {
  if (!currentMember.value) return
  currentMember.value.substats = createPresetSubstats(tier)
}

function takeSnapshot() {
  store.baselineSnapshot.value = {
    label: `快照 ${new Date().toLocaleTimeString()}`,
    dps: store.timelineResult.value.dps,
    totalDamage: store.timelineResult.value.totalDamage,
  }
}

function addToCompare() {
  store.addCurrentToCompare()
  compareAddedToast.value = true
  setTimeout(() => {
    compareAddedToast.value = false
  }, 1800)
}

const snapshotRatioPct = computed(() => {
  if (!store.baselineSnapshot.value || store.baselineSnapshot.value.dps <= 0) return null
  return ((store.timelineResult.value.dps / store.baselineSnapshot.value.dps) * 100).toFixed(1)
})

const substatKeys = Object.keys(SUBSTAT_UNIT_VALUES) as Array<keyof SubstatAllocation>

const teamElementSet = computed(() => new Set(store.teamStats.value.distinctElements))

const memberCatalystPower = computed(() =>
  computeMemberCatalystPower(currentMember.value?.catalystIds),
)

const teamCatalystPower = computed(() => computeTeamCatalystPower(store.team.value))

function getCatalystOwner(catId: string): { slot: number; name: string } | null {
  for (const m of store.team.value) {
    if ((m.catalystIds ?? []).includes(catId)) {
      const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
      return { slot: m.slot, name: ch?.name ?? `位置${m.slot + 1}` }
    }
  }
  return null
}

function isCatalystElementUnlocked(cat: CatalystDef): boolean {
  return cat.element === '通用' || teamElementSet.value.has(cat.element)
}

function toggleCatalyst(cat: CatalystDef) {
  const member = currentMember.value
  if (!member) return
  if (!member.catalystIds) member.catalystIds = []
  const idx = member.catalystIds.indexOf(cat.id)
  if (idx >= 0) {
    member.catalystIds.splice(idx, 1)
    return
  }
  if (!isCatalystElementUnlocked(cat)) return
  const owner = getCatalystOwner(cat.id)
  if (owner && owner.slot !== member.slot) return
  if (member.catalystIds.length >= MAX_CATALYSTS_PER_MEMBER) return
  member.catalystIds.push(cat.id)
}
</script>

<template>
  <div class="build-grid">
    <!-- Left Column: Squad Summary & Enemy (假想实验 default) -->
    <aside class="col-stack">
      <section class="card">
        <h2 class="card-title">
          <span>4 人小队总览</span>
          <span v-if="store.teamStats.value.phaseTransitionActive" class="pill pill-gold">
            相变激活 +42.7% 终伤
          </span>
          <span v-else class="pill">
            {{ store.teamStats.value.distinctElements.length }} 色（需 3 色激活相变）
          </span>
        </h2>

        <div class="slot-list">
          <button
            v-for="m in store.team.value"
            :key="m.slot"
            type="button"
            class="slot-card"
            :class="{ active: activeSlot === m.slot }"
            @click="activeSlot = m.slot"
          >
            <div class="slot-avatar-wrap">
              <img
                v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
                :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
                class="avatar"
                alt=""
              />
              <div v-else class="avatar avatar-empty">+</div>
              <span class="slot-num">{{ m.slot + 1 }}</span>
            </div>
            <div class="slot-info">
              <div class="slot-head">
                <strong>{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `槽位 ${m.slot + 1}（空）` }}</strong>
                <div v-if="m.characterId && CHARACTER_MAP.get(m.characterId)" class="icon-badge-row">
                  <img
                    v-if="CHARACTER_MAP.get(m.characterId)!.elementIconUrl"
                    :src="CHARACTER_MAP.get(m.characterId)!.elementIconUrl"
                    class="mini-badge-icon"
                    :title="CHARACTER_MAP.get(m.characterId)!.element"
                    alt=""
                  />
                  <img
                    v-if="CHARACTER_MAP.get(m.characterId)!.professionIconUrl"
                    :src="CHARACTER_MAP.get(m.characterId)!.professionIconUrl"
                    class="mini-badge-icon"
                    :title="CHARACTER_MAP.get(m.characterId)!.profession"
                    alt=""
                  />
                  <span class="pill" :class="`elem-${CHARACTER_MAP.get(m.characterId)!.element}`">
                    {{ CHARACTER_MAP.get(m.characterId)!.element }}
                  </span>
                </div>
              </div>
              <div class="muted" v-if="store.teamStats.value.members.get(m.slot)">
                攻 {{ store.teamStats.value.members.get(m.slot)!.displayPanel.atk }} · 暴
                {{ (store.teamStats.value.members.get(m.slot)!.stats.critRate * 100).toFixed(1) }}% /
                {{ (store.teamStats.value.members.get(m.slot)!.stats.critDmg * 100).toFixed(0) }}%
                <span v-if="(m.catalystIds?.length ?? 0) > 0">
                  · 釜 {{ m.catalystIds!.map((id) => CATALYST_MAP.get(id)?.name).filter(Boolean).join('/') }}
                </span>
              </div>
            </div>
          </button>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">敌对目标（默认假想实验）</h2>
        <select v-model="store.enemyId.value" class="field-select">
          <option v-for="en in ENEMIES" :key="en.id" :value="en.id">
            [{{ en.category }}] {{ en.name }}
          </option>
        </select>
        <div class="stat-grid" style="margin-top: 10px">
          <div class="stat-tile">
            <span>等级 / 防御</span>
            <strong>Lv.{{ store.enemy.value.level }} / {{ store.enemy.value.def }}</strong>
          </div>
          <div class="stat-tile">
            <span>晕眩上限 / 时长</span>
            <strong>{{ store.enemy.value.maxStun }} / {{ store.enemy.value.stunDurationSec }}s</strong>
          </div>
          <div class="stat-tile">
            <span>谐振满槽 / 异常抗</span>
            <strong>{{ store.enemy.value.resonanceThreshold }} / {{ Math.round(store.enemy.value.abnormalRes * 100) }}%</strong>
          </div>
          <div class="stat-tile">
            <span>环境全队攻</span>
            <strong>+{{ Math.round(store.enemy.value.envTeamAtkPct * 100) }}%</strong>
          </div>
        </div>
        <p class="muted" style="margin: 8px 0 0">{{ store.enemy.value.note }}</p>
      </section>
    </aside>

    <!-- Center Column: Active Character Build Editor -->
    <section class="card" v-if="currentMember">
      <div class="card-title">
        <div style="display: flex; align-items: center; gap: 8px">
          <span>位置 {{ activeSlot + 1 }} 配装配置</span>
          <span v-if="currentChar" class="pill" :class="`elem-${currentChar.element}`">
            {{ currentChar.element }} · {{ currentChar.profession }}
          </span>
        </div>
        <div style="display: flex; gap: 6px; align-items: center">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="!currentChar"
            @click="exportModalOpen = true"
          >
            🖼️ 导出长图
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': showLoadoutRank }"
            :disabled="!currentChar"
            @click="showLoadoutRank = !showLoadoutRank"
          >
            {{ showLoadoutRank ? '返回配装编辑' : '🏆 单角色择优与排行' }}
          </button>
        </div>
      </div>

      <LoadoutRankPanel v-if="showLoadoutRank && currentChar" :slot-index="activeSlot" />

      <div v-else class="editor-sections">
        <!-- Row 1: Character (Visual Picker), Level, 本性 (0–6 阶) -->
        <div class="form-row-char">
          <div>
            <span class="field-label">角色（含属性 / 职业贴图）</span>
            <AssetPicker
              :model-value="currentMember.characterId"
              :options="characterPickerOptions"
              placeholder="选择出战角色"
              :columns="2"
              @update:model-value="onCharacterChange(activeSlot, $event)"
            />
          </div>
          <label>
            <span class="field-label">角色等级（1–80）</span>
            <input v-model.number="currentMember.level" type="number" min="1" max="80" class="field-input" />
          </label>
          <label>
            <span class="field-label">本性（0–6 阶）</span>
            <input v-model.number="currentMember.constellation" type="number" min="0" max="6" class="field-input" />
          </label>
        </div>

        <template v-if="currentChar">
          <!-- Skill Levels -->
          <div class="form-row-4">
            <label>
              <span class="field-label">普攻等级</span>
              <input v-model.number="currentMember.skillLevels.basic" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">技能等级</span>
              <input v-model.number="currentMember.skillLevels.skill" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">绝技等级（上限 {{ currentChar.ultMax }}）</span>
              <input v-model.number="currentMember.skillLevels.ultimate" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">奇袭技等级</span>
              <input v-model.number="currentMember.skillLevels.chain" type="number" min="1" max="20" class="field-input" />
            </label>
          </div>

          <!-- Motive (Strictly profession-locked visual picker!) -->
          <div class="form-row-picker">
            <div>
              <span class="field-label">
                动机（严格匹配「{{ currentChar.profession }}」职业 · 可选 {{ matchingMotives.length }} 件）
              </span>
              <AssetPicker
                v-model="currentMember.motiveId"
                :options="motivePickerOptions"
                placeholder="选择同职业动机"
              />
            </div>
            <label>
              <span class="field-label">共感等阶（1–5）</span>
              <input v-model.number="currentMember.motiveRefinement" type="number" min="1" max="5" class="field-input" />
            </label>
          </div>

          <!-- 演绎 Suit (Visual picker) -->
          <div class="form-row-picker">
            <div>
              <span class="field-label">演绎套装（头部 / 项链 / 副武器 / 饰品）</span>
              <AssetPicker
                v-model="currentMember.suitId"
                :options="suitPickerOptions"
                placeholder="选择演绎套装"
              />
            </div>
            <label>
              <span class="field-label">件数</span>
              <select v-model.number="currentMember.suitPieceCount" class="field-select">
                <option :value="4">4 件套（含主属性白值）</option>
                <option :value="2">2 件套</option>
                <option :value="0">不装配</option>
              </select>
            </label>
          </div>
          <div v-if="currentComputed?.suitThresholdDesc" class="threshold-box">
            <span>4 件套阈值：{{ currentComputed.suitThresholdDesc }}</span>
            <span class="pill" :class="currentComputed.suitThresholdMet ? 'pill-success' : 'pill-danger'">
              {{ currentComputed.suitThresholdMet ? '已达标生效' : '尚未达标' }}
            </span>
          </div>

          <!-- 启示 (5th slot) visual picker + 3 independent study levels -->
          <div class="revelation-box">
            <div>
              <span class="field-label">启示（5 号位 · 三条副属性独立研读 0–5 级）</span>
              <AssetPicker
                v-model="currentMember.revelationId"
                :options="revelationPickerOptions"
                placeholder="选择 5 号位启示"
              />
            </div>
            <div v-if="currentRev" class="form-row-3" style="margin-top: 10px">
              <label v-for="(sub, idx) in currentRev.substats" :key="sub.label">
                <span class="field-label">
                  {{ sub.label }}：{{ (sub.levels[currentMember.revelationStudyLevels[idx]] * 100).toFixed(1) }}%
                </span>
                <input
                  v-model.number="currentMember.revelationStudyLevels[idx]"
                  type="range"
                  min="0"
                  max="5"
                  step="1"
                  style="width: 100%"
                />
                <span class="muted">研读 Lv.{{ currentMember.revelationStudyLevels[idx] }}</span>
              </label>
            </div>
            <p v-if="currentRev" class="muted" style="margin: 6px 0 0">{{ currentRev.passiveText }}</p>
          </div>

          <!-- 反应釜催化剂 (Reactor Catalysts from gemtable.json: max 3/char, power 1/2/4, team-unique) -->
          <div class="catalyst-box">
            <div class="catalyst-header">
              <div>
                <span class="field-label" style="margin-bottom: 0">
                  反应釜催化剂（奇袭技登场触发 · 每人至多 {{ MAX_CATALYSTS_PER_MEMBER }} 个 · 队内唯一）
                </span>
                <div class="muted" style="font-size: 11px">
                  阶梯功率 1 / 2 / 4 · 当前角色功率 {{ memberCatalystPower }}（{{ currentMember.catalystIds?.length ?? 0 }}/{{ MAX_CATALYSTS_PER_MEMBER }}）· 全队总功率 {{ teamCatalystPower }}
                </div>
              </div>
              <div v-if="(currentMember.catalystIds?.length ?? 0) > 0" class="equipped-cat-row">
                <span
                  v-for="cid in currentMember.catalystIds"
                  :key="cid"
                  class="pill pill-accent cat-equipped-chip"
                  :title="CATALYST_MAP.get(cid)?.desc"
                >
                  {{ CATALYST_MAP.get(cid)?.name }}
                  <button
                    type="button"
                    class="cat-rm-btn"
                    @click="toggleCatalyst(CATALYST_MAP.get(cid)!)"
                  >
                    ×
                  </button>
                </span>
              </div>
            </div>
            <div class="catalyst-grid">
              <button
                v-for="cat in CATALYSTS"
                :key="cat.id"
                type="button"
                class="catalyst-card"
                :class="{
                  equipped: (currentMember.catalystIds ?? []).includes(cat.id),
                  occupied: getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== currentMember.slot,
                  locked: !isCatalystElementUnlocked(cat),
                }"
                :disabled="
                  !isCatalystElementUnlocked(cat) ||
                  Boolean(getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== currentMember.slot) ||
                  (!(currentMember.catalystIds ?? []).includes(cat.id) &&
                    (currentMember.catalystIds?.length ?? 0) >= MAX_CATALYSTS_PER_MEMBER)
                "
                :title="cat.desc"
                @click="toggleCatalyst(cat)"
              >
                <div class="cat-top">
                  <strong>{{ cat.name }}</strong>
                  <span
                    class="pill cat-elem-pill"
                    :class="cat.element === '通用' ? '' : `elem-${cat.element}`"
                  >
                    {{ cat.element }}
                  </span>
                </div>
                <div class="cat-desc">{{ cat.desc }}</div>
                <div class="cat-foot">
                  <span class="muted">{{ cat.tags.join(' · ') }}</span>
                  <span v-if="(currentMember.catalystIds ?? []).includes(cat.id)" class="cat-status ok">已装配</span>
                  <span
                    v-else-if="getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== currentMember.slot"
                    class="cat-status"
                  >
                    {{ getCatalystOwner(cat.id)!.name }} 已用
                  </span>
                  <span v-else-if="!isCatalystElementUnlocked(cat)" class="cat-status warn">
                    需队含{{ cat.element }}
                  </span>
                </div>
              </button>
            </div>
          </div>

          <!-- Substat rolls -->
          <div>
            <div class="substat-header">
              <span class="field-label">演绎有效副词条数</span>
              <div style="display: flex; gap: 6px">
                <button type="button" class="btn btn-sm" @click="applySubstatTier('starter')">开荒预设</button>
                <button type="button" class="btn btn-sm" @click="applySubstatTier('standard')">常规毕业</button>
                <button type="button" class="btn btn-sm" @click="applySubstatTier('endgame')">极限词条</button>
              </div>
            </div>
            <div class="substat-grid">
              <label v-for="key in substatKeys" :key="key" class="substat-cell">
                <span>{{ SUBSTAT_UNIT_VALUES[key].label }}</span>
                <input
                  v-model.number="currentMember.substats[key]"
                  type="number"
                  min="0"
                  max="30"
                  class="field-input"
                />
              </label>
            </div>
          </div>
        </template>
      </div>
    </section>

    <!-- Right Column: Exact Panel & DPS Overview -->
    <aside class="col-stack">
      <section class="card" v-if="currentComputed && currentChar">
        <h2 class="card-title">
          <div style="display: flex; align-items: center; gap: 6px">
            <img :src="currentChar.avatarUrl" class="mini-avatar" alt="" />
            <span>{{ currentChar.name }} 实时面板</span>
          </div>
          <span class="pill" title="底层保留 4 位小数投入运算，界面向下取整">10⁻⁴ 精确</span>
        </h2>
        <div class="stat-grid">
          <div class="stat-tile" :title="`精确值：${currentComputed.stats.atk.toFixed(4)}`">
            <span>攻击力</span>
            <strong>{{ currentComputed.displayPanel.atk.toLocaleString() }}</strong>
          </div>
          <div class="stat-tile" :title="`精确值：${currentComputed.stats.hp.toFixed(4)}`">
            <span>生命值</span>
            <strong>{{ currentComputed.displayPanel.hp.toLocaleString() }}</strong>
          </div>
          <div class="stat-tile">
            <span>暴击 / 暴伤</span>
            <strong>
              {{ (currentComputed.stats.critRate * 100).toFixed(1) }}% /
              {{ (currentComputed.stats.critDmg * 100).toFixed(0) }}%
            </strong>
            <span v-if="currentComputed.stats.critRate > 1" class="pill pill-danger" style="margin-top: 2px">
              暴击溢出 +{{ ((currentComputed.stats.critRate - 1) * 100).toFixed(1) }}%
            </span>
          </div>
          <div class="stat-tile">
            <span>振幅系数 / 倍率</span>
            <strong>
              {{ (currentComputed.stats.ampRate * 100).toFixed(1) }}% /
              {{ (currentComputed.stats.ampMult * 100).toFixed(0) }}%
            </strong>
          </div>
          <div class="stat-tile">
            <span>绝技准备效率</span>
            <strong>{{ (currentComputed.stats.ultChargeEff * 100).toFixed(0) }}%</strong>
          </div>
          <div class="stat-tile">
            <span>晕眩加深 / 击破增势</span>
            <strong>
              {{ (currentComputed.stats.stunDmgBonus * 100).toFixed(0) }}% /
              {{ Math.round(currentComputed.stats.breakBoost) }}
            </strong>
          </div>
          <div class="stat-tile">
            <span>{{ currentChar.element }}伤害加成</span>
            <strong>+{{ ((currentComputed.stats.elemDmg[currentChar.element] ?? 0) * 100).toFixed(1) }}%</strong>
          </div>
          <div class="stat-tile">
            <span>最终伤害加成</span>
            <strong>+{{ (currentComputed.stats.finalDmgPct * 100).toFixed(1) }}%</strong>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-title">
          <span>当前排轴伤害总览</span>
          <div style="display: flex; gap: 6px">
            <button type="button" class="btn btn-sm" @click="takeSnapshot">基线快照</button>
            <button type="button" class="btn btn-sm btn-primary" @click="addToCompare">
              {{ compareAddedToast ? '已加入对比 ✓' : '+ 加入对比' }}
            </button>
          </div>
        </div>
        <div class="stat-grid">
          <div class="stat-tile">
            <span>期望 DPS</span>
            <strong style="color: var(--accent)">{{ store.timelineResult.value.dps.toLocaleString() }}</strong>
          </div>
          <div class="stat-tile">
            <span>总伤害（{{ store.timelineResult.value.totalSeconds }}s）</span>
            <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong>
          </div>
          <div class="stat-tile">
            <span>直伤 / 谐振伤害</span>
            <strong>
              {{ store.timelineResult.value.directDamage.toLocaleString() }} /
              {{ store.timelineResult.value.resonanceDamage.toLocaleString() }}
            </strong>
          </div>
          <div class="stat-tile">
            <span>破韧 / 谐振次数</span>
            <strong>{{ store.timelineResult.value.stunCount }} 次 / {{ store.timelineResult.value.resonanceCount }} 次</strong>
          </div>
        </div>

        <div v-if="store.baselineSnapshot.value" class="snapshot-bar">
          <span>基线对比（{{ store.baselineSnapshot.value.dps.toLocaleString() }} DPS）：</span>
          <strong :style="{ color: Number(snapshotRatioPct) >= 100 ? 'var(--success)' : 'var(--danger)' }">
            {{ snapshotRatioPct }}%
          </strong>
          <button type="button" class="btn btn-sm" @click="store.baselineSnapshot.value = null">清除</button>
        </div>

        <div class="share-list">
          <div v-for="m in store.team.value" :key="m.slot" class="share-row">
            <img
              v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
              :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
              class="mini-avatar"
              alt=""
            />
            <span class="share-name">{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空位${m.slot + 1}` }}</span>
            <div class="progress-track" style="flex: 1">
              <div
                class="progress-fill"
                :style="{ width: `${store.timelineResult.value.slotShare[m.slot] ?? 0}%`, background: 'var(--accent)' }"
              />
            </div>
            <span class="share-val">{{ store.timelineResult.value.slotShare[m.slot] ?? 0 }}%</span>
          </div>
        </div>
      </section>
    </aside>

    <BuildExportModal v-model:open="exportModalOpen" :slot-index="activeSlot" />
  </div>
</template>

<style scoped>
.build-grid {
  display: grid;
  grid-template-columns: 315px minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}
@media (max-width: 1180px) {
  .build-grid {
    grid-template-columns: 1fr;
  }
}
.col-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.slot-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.slot-card {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
}
.slot-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.slot-avatar-wrap {
  position: relative;
  flex-shrink: 0;
}
.slot-num {
  position: absolute;
  bottom: -2px;
  right: -3px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: var(--text-primary);
  color: var(--bg-surface);
  font-size: 10px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.icon-badge-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.mini-badge-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.78);
  padding: 2px;
}
.mini-avatar {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid var(--border-subtle);
}
.avatar-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-weight: 700;
}
.slot-info {
  flex: 1;
  min-width: 0;
}
.slot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.editor-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 4px;
}
.form-row-char {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) 115px 115px;
  gap: 10px;
  align-items: end;
}
.form-row-picker {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) 150px;
  gap: 10px;
  align-items: end;
}
.form-row-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.form-row-4 {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}
.threshold-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--bg-subtle);
  font-size: 12px;
}
.revelation-box {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
}
.catalyst-box {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.catalyst-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.equipped-cat-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.cat-equipped-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cat-rm-btn {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-weight: 700;
  padding: 0 2px;
}
.catalyst-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 7px;
  max-height: 245px;
  overflow-y: auto;
  padding-right: 2px;
}
.catalyst-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.catalyst-card:hover:not(:disabled) {
  border-color: var(--accent);
}
.catalyst-card.equipped {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.catalyst-card.occupied,
.catalyst-card.locked {
  opacity: 0.52;
  cursor: not-allowed;
}
.cat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 12px;
}
.cat-elem-pill {
  font-size: 10px;
  padding: 1px 6px;
}
.cat-desc {
  font-size: 10.5px;
  color: var(--text-secondary);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cat-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10px;
  margin-top: auto;
}
.cat-status {
  font-weight: 700;
  color: var(--text-muted);
}
.cat-status.ok {
  color: var(--accent);
}
.cat-status.warn {
  color: var(--danger);
}
.substat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.substat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 8px;
}
.substat-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12px;
  color: var(--text-secondary);
}
.snapshot-bar {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}
.share-list {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.share-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.share-name {
  width: 72px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.share-val {
  width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
</style>
