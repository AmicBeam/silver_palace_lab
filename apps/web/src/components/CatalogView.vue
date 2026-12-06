<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ACTIONS,
  ACTIONS_BY_CHAR,
  CHARACTER_MAP,
  COMBAT_ROLE_TAGS,
  DATA_META,
  MOTIVES,
  REVELATIONS,
  SUITS,
  getCharacterComboGuides,
  getEffectiveDurationTicks,
  type ActionDef,
  type CombatRoleTag,
  type WeaponResourceTrack,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const tab = ref<'combos' | 'durations' | 'characters' | 'motives' | 'suits' | 'revelations'>('combos')
const filterCharId = ref<string>(store.activeDetectiveId.value)
const filterRoleTag = ref<CombatRoleTag | ''>('')
const filteredCharacters = computed(() => store.visibleCharacters.value.filter(
  (character) => !filterRoleTag.value || character.roleTag === filterRoleTag.value,
))
const skillLevel = ref(10)
const multiplierFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

watch(
  () => store.activeDetectiveId.value,
  (nextId, prevId) => {
    if (filterCharId.value === prevId) filterCharId.value = nextId
  },
)

const visibleActions = computed(() =>
  ACTIONS.filter((a) => a.characterId !== store.hiddenDetectiveId.value && a.skillType !== 'Parry' && !a.combatUnavailableReason),
)

const filteredActions = computed(() =>
  visibleActions.value.filter((a) => (!filterCharId.value ? true : a.characterId === filterCharId.value)),
)

const selectedComboChar = computed(
  () => CHARACTER_MAP.get(filterCharId.value || store.activeDetectiveId.value) ?? store.visibleCharacters.value[0],
)
const selectedCharCombos = computed(() =>
  selectedComboChar.value ? getCharacterComboGuides(selectedComboChar.value.id) : [],
)
const selectedCharActions = computed(() =>
  visibleActions.value.filter((action) => action.characterId === selectedComboChar.value?.id),
)

function resourceName(track: WeaponResourceTrack): string {
  const resource = selectedComboChar.value?.weaponResource
  if (track === 'secondary') return resource?.secondaryName ?? ''
  if (track === 'auxiliary') return resource?.auxiliaryName ?? ''
  return resource?.name ?? ''
}

function resourceChanges(action: ActionDef) {
  const resources = new Map<WeaponResourceTrack, { replacement?: string; delta: number; events: string[] }>()
  for (const { track, set, delta, tick } of action.weaponResources ?? []) {
    if (set === undefined && !delta) continue
    const resource = resources.get(track) ?? { delta: 0, events: [] }
    const change = set === 0 ? '清空' : set !== undefined ? `设为 ${set}` : signedResource(delta ?? 0)
    if (set !== undefined) resource.replacement = change
    resource.delta += delta ?? 0
    resource.events.push(`${((tick ?? 0) / 10).toFixed(1)} 秒 ${change}`)
    resources.set(track, resource)
  }
  return [...resources].map(([track, { replacement, delta, events }]) => ({
    track,
    summary: [resourceName(track), replacement, delta ? signedResource(delta) : ''].filter(Boolean).join(' '),
    detail: events.join('\n'),
  }))
}

function signedResource(value: number): string {
  return `${value > 0 ? '+' : ''}${Number(value.toFixed(2))}`
}

function resolveSkillNames(charId: string, skillIds: string[]): string[] {
  const list = ACTIONS_BY_CHAR.get(charId) ?? []
  const map = new Map(list.map((a) => [a.skillId, a.name]))
  return skillIds.map((sid) => map.get(sid) ?? sid)
}

async function setOverride(actionId: string, secStr: string) {
  const sec = Number(secStr)
  if (!Number.isFinite(sec) || sec <= 0) {
    delete store.formulaConfig.value.durationOverrides[actionId]
  } else {
    store.formulaConfig.value.durationOverrides[actionId] = Math.max(2, Math.round(sec * 10))
  }
  await store.persistFormulaConfig()
}
</script>

<template>
  <div class="card">
    <div class="card-title">
      <span>图鉴、角色连招 & 动作耗时校准表（版本 {{ DATA_META.gameVersion }}）</span>
      <div style="display: flex; gap: 6px; flex-wrap: wrap">
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'combos' }" @click="tab = 'combos'">
          角色连招与派生链
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'durations' }" @click="tab = 'durations'">
          动作耗时校准（{{ visibleActions.length }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'characters' }" @click="tab = 'characters'">
          角色（{{ store.visibleCharacters.value.length }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'motives' }" @click="tab = 'motives'">
          动机（{{ MOTIVES.length }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'suits' }" @click="tab = 'suits'">
          演绎套装（{{ SUITS.length }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'revelations' }" @click="tab = 'revelations'">
          启示（{{ REVELATIONS.length }}）
        </button>
      </div>
    </div>

    <!-- Character Combos & Unpacked DT_Command Transition Graph -->
    <div v-if="tab === 'combos'">
      <div class="char-strip">
        <button
          v-for="c in store.visibleCharacters.value"
          :key="c.id"
          type="button"
          class="char-chip"
          :class="{ active: selectedComboChar?.id === c.id }"
          @click="filterCharId = c.id"
        >
          <img :src="c.avatarUrl" class="chip-av" alt="" />
          <span>{{ c.name }}</span>
        </button>
      </div>

      <div v-if="selectedComboChar" class="combo-detail-grid">
        <div class="combo-panel">
          <div class="combo-char-head">
            <img :src="selectedComboChar.avatarUrl" class="avatar" alt="" />
            <div>
              <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px">
                <strong>{{ selectedComboChar.name }}</strong>
                <img :src="selectedComboChar.elementIconUrl" class="mini-ic" alt="" />
                <img :src="selectedComboChar.professionIconUrl" class="mini-ic" alt="" />
                <span class="pill" :class="`elem-${selectedComboChar.element}`">{{ selectedComboChar.element }}</span>
                <span class="pill">{{ selectedComboChar.profession }}</span>
                <span v-if="selectedComboChar.roleTag" class="pill pill-accent">{{ selectedComboChar.roleTag }}</span>
              </div>
              <div class="muted" style="font-size: 12px; margin-top: 2px">
                {{ selectedComboChar.weaponResource.name }} {{ selectedComboChar.weaponResource.max }}
                <template v-if="selectedComboChar.weaponResource.secondaryName">
                  · {{ selectedComboChar.weaponResource.secondaryName }} {{ selectedComboChar.weaponResource.secondaryMax }}
                </template>
                <template v-if="selectedComboChar.weaponResource.auxiliaryName">
                  · {{ selectedComboChar.weaponResource.auxiliaryName }} {{ selectedComboChar.weaponResource.auxiliaryMax }}
                </template>
              </div>
            </div>
          </div>

          <h3 style="margin: 12px 0 8px; font-size: 14px">角色连招</h3>
          <div class="combo-list">
            <div v-for="cb in selectedCharCombos" :key="cb.name" class="combo-row">
              <div>
                <strong>{{ cb.name }}</strong>
                <p class="combo-condition">{{ cb.condition }}</p>
                <div class="muted" style="font-size: 12px">{{ cb.description }}</div>
              </div>
              <div class="combo-seq">
                <template v-for="([input, action], index) in cb.steps" :key="index">
                  <span v-if="index" class="muted" aria-hidden="true">→</span>
                  <span class="combo-step"><kbd>{{ input }}</kbd>{{ action }}</span>
                </template>
              </div>
            </div>
          </div>
        </div>

        <div class="combo-panel">
          <div class="action-catalog-heading">
            <h3>动作与派生条件</h3>
            <label>技能等级
              <select v-model.number="skillLevel" class="field-select">
                <option v-for="level in 20" :key="level" :value="level">{{ level }}</option>
              </select>
            </label>
            <a :href="`https://sp-cbt2.csxylic.com/characters/${selectedComboChar.id}/`" target="_blank" rel="noopener">角色 Wiki</a>
          </div>
          <table class="data-table">
            <thead>
              <tr>
                <th>动作</th>
                <th>按键</th>
                <th>起手 / 前置连段</th>
                <th>资源变化</th>
                <th>命中数</th>
                <th>倍率合计</th>
                <th>数据源</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="a in selectedCharActions" :key="a.id">
                <td style="display: flex; align-items: center; gap: 6px">
                  <img v-if="a.iconUrl" :src="a.iconUrl" class="skill-ic" alt="" />
                  <strong>{{ a.name }}</strong>
                </td>
                <td><span class="keycap">{{ a.inputKey }}</span></td>
                <td>
                  <span v-if="!a.isComboStarter && a.requiredPrevSkillIds.length" class="pill pill-gold">
                    接在 {{ resolveSkillNames(selectedComboChar.id, a.requiredPrevSkillIds).join(' / ') }} 之后
                  </span>
                  <span v-else-if="a.comboSource === 'dt_command' && !a.ashleyMode && !a.stateGate && !a.weaponResources?.some((change) => change.min !== undefined || change.max !== undefined)" class="pill pill-success">可独立起手</span>
                  <span v-if="a.ashleyMode" class="pill pill-gold">{{ a.ashleyMode === 'flare' ? '淬火状态' : '常态' }}</span>
                  <span v-if="a.stateGate" class="pill pill-gold">
                    {{ a.stateGate.active ? a.stateGate.name : `无${a.stateGate.name}` }}
                  </span>
                  <template v-for="(change, index) in a.weaponResources" :key="index">
                    <span v-if="change.min !== undefined || change.max !== undefined" class="pill">
                      {{ resourceName(change.track) }}
                      {{ change.min === 0.001 ? '> 0' : change.min !== undefined ? `≥ ${change.min}` : change.max === 29.999 ? '< 30' : `≤ ${change.max}` }}
                    </span>
                  </template>
                </td>
                <td>
                  <template v-if="a.ammoDamage">清空当前备用弹药</template>
                  <template v-else>
                    <div v-for="change in resourceChanges(a)" :key="change.track" :title="change.detail">{{ change.summary }}</div>
                  </template>
                </td>
                <td>{{ a.hitCount || '—' }}</td>
                <td class="action-multiplier" :title="a.ammoDamage ? '射击部分按击发时的备用弹药加成' : undefined">
                  {{ a.hitCount ? `${multiplierFormat.format((a.scalesLv1To20[skillLevel - 1] ?? a.scalesLv1To20.at(-1) ?? 0) * 100)}%` : '—' }}
                  <small v-if="a.ammoDamage" class="muted">基础</small>
                </td>
                <td class="muted">{{ a.comboSource === 'dt_command' ? '解包指令表' : '待核对' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Action Duration Table -->
    <div v-else-if="tab === 'durations'">
      <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 12px; flex-wrap: wrap">
        <label style="display: flex; align-items: center; gap: 6px">
          <span class="muted">筛选角色</span>
          <select v-model="filterCharId" class="field-select" style="width: 180px">
            <option value="">全部 {{ store.visibleCharacters.value.length }} 名角色</option>
            <option v-for="c in store.visibleCharacters.value" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <span class="muted">
          动作时长按战斗计时填写，可根据实测调整。
        </span>
      </div>
      <div style="overflow-x: auto">
        <table class="data-table">
          <thead>
            <tr>
              <th>角色</th>
              <th>动作</th>
              <th>Lv.10 倍率</th>
              <th>解包参考(s)</th>
              <th>自身顿帧(s)</th>
              <th>反应釜 / 绝技 / 破韧 / 谐振</th>
              <th>当前生效(s)</th>
              <th>战斗计时器实测覆写(s)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in filteredActions" :key="a.id">
              <td>{{ CHARACTER_MAP.get(a.characterId)?.name }}</td>
              <td style="display: flex; align-items: center; gap: 6px">
                <img v-if="a.iconUrl" :src="a.iconUrl" class="skill-ic" alt="" />
                <strong>{{ a.name }}</strong>
              </td>
              <td>{{ ((a.scalesLv1To20[9] ?? a.scalesLv1To20[0]) * 100).toFixed(1) }}%</td>
              <td>{{ a.baseValidHitTimeSec.toFixed(2) }}s</td>
              <td>{{ a.hitstopSec.toFixed(2) }}s</td>
              <td class="muted">+{{ a.reactorGain }} / +{{ a.ultGain }} / {{ a.stunGain }} / {{ a.resonanceGain }}</td>
              <td>
                <strong>{{ (getEffectiveDurationTicks(a, store.formulaConfig.value) / 10).toFixed(1) }}s</strong>
                <small v-if="store.formulaConfig.value.durationOverrides[a.id]" class="muted"> · 自定义</small>
                <small v-else-if="a.durationSource === 'unpacked_clock'" class="muted"> · 解包计时</small>
              </td>
              <td>
                <input
                  type="number"
                  step="0.1"
                  min="0.2"
                  max="10"
                  class="field-input"
                  style="width: 84px"
                  :placeholder="(a.durationTicks / 10).toFixed(1)"
                  :value="
                    store.formulaConfig.value.durationOverrides[a.id]
                      ? (store.formulaConfig.value.durationOverrides[a.id] / 10).toFixed(1)
                      : ''
                  "
                  @change="setOverride(a.id, ($event.target as HTMLInputElement).value)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else-if="tab === 'characters'" style="overflow-x: auto">
      <div class="character-filters">
        <label>
          作战标签
          <select v-model="filterRoleTag" class="field-select">
            <option value="">全部</option>
            <option v-for="tag in COMBAT_ROLE_TAGS" :key="tag" :value="tag">{{ tag }}</option>
          </select>
        </label>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>角色</th>
            <th>属性 / 职业</th>
            <th>作战标签</th>
            <th>Lv.80 生命 / 攻击 / 防御</th>
            <th>绝技上限 / 绝技回釜</th>
            <th>专属武器弹药仓</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in filteredCharacters" :key="c.id">
            <td style="display: flex; align-items: center; gap: 8px">
              <img :src="c.avatarUrl" class="avatar" alt="" />
              <strong>{{ c.name }}</strong>
            </td>
            <td>
              <div style="display: flex; align-items: center; gap: 5px">
                <img :src="c.elementIconUrl" class="mini-ic" alt="" />
                <span class="pill" :class="`elem-${c.element}`">{{ c.element }}</span>
                <img :src="c.professionIconUrl" class="mini-ic" alt="" />
                <span class="pill">{{ c.profession }}</span>
              </div>
            </td>
            <td><span v-if="c.roleTag" class="pill pill-accent">{{ c.roleTag }}</span></td>
            <td>{{ c.statsLv80.hp }} / {{ c.statsLv80.atk }} / {{ c.statsLv80.def }}</td>
            <td>{{ c.ultMax }} / +{{ c.ultReactorRefund }}</td>
            <td class="muted">{{ c.weaponResource.name }}（上限 {{ c.weaponResource.max }}）</td>
          </tr>
          <tr v-if="filteredCharacters.length === 0">
            <td colspan="6" class="muted">当前图鉴暂无此作战标签的角色。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="tab === 'motives'" style="overflow-x: auto">
      <table class="data-table">
        <thead>
          <tr>
            <th>动机</th>
            <th>星级 / 职业</th>
            <th>Lv.80 生命 / 攻击</th>
            <th>共感 1 阶效果</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in MOTIVES" :key="m.id">
            <td style="display: flex; align-items: center; gap: 8px">
              <img :src="m.iconUrl" class="item-ic" alt="" loading="lazy" />
              <strong>{{ m.name }}</strong>
            </td>
            <td>
              <div style="display: flex; align-items: center; gap: 5px">
                <span style="color: #d97706">{{ '★'.repeat(m.rarity) }}</span>
                <img :src="m.professionIconUrl" class="mini-ic" alt="" />
                <span class="pill">{{ m.profession }}</span>
              </div>
            </td>
            <td>{{ m.statsLv80.hp }} / {{ m.statsLv80.atk }}</td>
            <td class="muted">{{ m.refinements[0]?.desc }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="tab === 'suits'" style="overflow-x: auto">
      <table class="data-table">
        <thead>
          <tr>
            <th>演绎套装</th>
            <th>阈值门槛</th>
            <th>2 / 4 件套效果</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in SUITS" :key="s.id">
            <td style="display: flex; align-items: center; gap: 8px">
              <img v-if="s.iconUrl" :src="s.iconUrl" class="item-ic" alt="" loading="lazy" />
              <strong>{{ s.name }}</strong>
            </td>
            <td>
              <span v-if="s.threshold" class="pill pill-gold">{{ s.threshold.desc }}</span>
              <span v-else class="muted">无阈值限制</span>
            </td>
            <td class="muted">{{ s.effectText }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else style="overflow-x: auto">
      <table class="data-table">
        <thead>
          <tr>
            <th>启示（5 号位）</th>
            <th>主属性</th>
            <th>副属性（研读 0 → 5 级）</th>
            <th>专属描述</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in REVELATIONS" :key="r.id">
            <td style="display: flex; align-items: center; gap: 8px">
              <img :src="r.iconUrl" class="item-ic" alt="" loading="lazy" />
              <strong>{{ r.name }}</strong>
            </td>
            <td>{{ r.mainStat.label }}</td>
            <td class="muted">
              <div v-for="sub in r.substats" :key="sub.label">
                {{ sub.label }}: {{ (sub.levels[0] * 100).toFixed(1) }}% → {{ (sub.levels[sub.levels.length - 1] * 100).toFixed(1) }}%
              </div>
            </td>
            <td class="muted">{{ r.passiveText }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.character-filters {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 10px;
}
.character-filters label { display: flex; align-items: center; gap: 8px; }
.action-catalog-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin-bottom: 8px;
}
.action-catalog-heading h3 {
  margin: 0;
  font-size: 14px;
}
.action-catalog-heading label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.action-multiplier {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.char-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}
.char-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}
.char-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  font-weight: 700;
}
.chip-av {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  object-fit: cover;
}
.combo-detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  gap: 14px;
}
@media (max-width: 1080px) {
  .combo-detail-grid {
    grid-template-columns: 1fr;
  }
}
.combo-panel {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.combo-char-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.combo-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.combo-row {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.combo-seq {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 3px;
}
.combo-condition {
  color: var(--accent);
  font-size: 12px;
  margin: 4px 0;
}
.combo-step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 6px;
  border-radius: 5px;
  background: var(--bg-subtle);
  font-size: 11px;
}
.combo-step kbd {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-weight: 700;
}
.mini-ic {
  width: 18px;
  height: 18px;
  object-fit: contain;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.8);
  padding: 2px;
}
.skill-ic {
  width: 22px;
  height: 22px;
  object-fit: contain;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.82);
  padding: 2px;
}
.item-ic {
  width: 34px;
  height: 34px;
  object-fit: cover;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
}
.keycap {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  color: var(--text-secondary);
}
</style>
