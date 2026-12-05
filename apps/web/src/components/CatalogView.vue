<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ACTIONS,
  CHARACTERS,
  CHARACTER_MAP,
  DATA_META,
  MOTIVES,
  REVELATIONS,
  SUITS,
  getEffectiveDurationTicks,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const tab = ref<'durations' | 'characters' | 'motives' | 'suits' | 'revelations'>('durations')
const filterCharId = ref<string>('1001')

const filteredActions = computed(() =>
  ACTIONS.filter((a) => (!filterCharId.value ? true : a.characterId === filterCharId.value)),
)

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
      <span>数据图鉴 & 动作计时器时长校准表（版本 {{ DATA_META.gameVersion }}）</span>
      <div style="display: flex; gap: 6px; flex-wrap: wrap">
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'durations' }" @click="tab = 'durations'">
          动作耗时校准（{{ ACTIONS.length }}）
        </button>
        <button type="button" class="btn btn-sm" :class="{ 'btn-primary': tab === 'characters' }" @click="tab = 'characters'">
          角色（{{ CHARACTERS.length }}）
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

    <div v-if="tab === 'durations'">
      <div style="display: flex; gap: 10px; align-items: center; margin-bottom: 12px; flex-wrap: wrap">
        <label style="display: flex; align-items: center; gap: 6px">
          <span class="muted">筛选角色</span>
          <select v-model="filterCharId" class="field-select" style="width: 180px">
            <option value="">全部 15 名角色</option>
            <option v-for="c in CHARACTERS" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <span class="muted">
          口径：按战斗计时器实际流逝时间记时长（无 0 秒遮罩）。可直接修改「实测覆写(s)」即时生效并本地缓存。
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
              <td><strong>{{ a.name }}</strong></td>
              <td>{{ ((a.scalesLv1To20[9] ?? a.scalesLv1To20[0]) * 100).toFixed(1) }}%</td>
              <td>{{ a.baseValidHitTimeSec.toFixed(2) }}s</td>
              <td>{{ a.hitstopSec.toFixed(2) }}s</td>
              <td class="muted">+{{ a.reactorGain }} / +{{ a.ultGain }} / {{ a.stunGain }} / {{ a.resonanceGain }}</td>
              <td><strong>{{ (getEffectiveDurationTicks(a, store.formulaConfig.value) / 10).toFixed(1) }}s</strong></td>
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
      <table class="data-table">
        <thead>
          <tr>
            <th>角色</th>
            <th>属性 / 职阶</th>
            <th>Lv.80 生命 / 攻击 / 防御</th>
            <th>绝技上限 / 绝技回釜</th>
            <th>专属武器弹药仓</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in CHARACTERS" :key="c.id">
            <td style="display: flex; align-items: center; gap: 8px">
              <img :src="c.avatarUrl" class="avatar" alt="" />
              <strong>{{ c.name }}</strong>
            </td>
            <td>
              <span class="pill" :class="`elem-${c.element}`">{{ c.element }}</span>
              <span class="pill" style="margin-left: 4px">{{ c.profession }}</span>
            </td>
            <td>{{ c.statsLv80.hp }} / {{ c.statsLv80.atk }} / {{ c.statsLv80.def }}</td>
            <td>{{ c.ultMax }} / +{{ c.ultReactorRefund }}</td>
            <td class="muted">{{ c.weaponResource.name }}（上限 {{ c.weaponResource.max }}）</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="tab === 'motives'" style="overflow-x: auto">
      <table class="data-table">
        <thead>
          <tr>
            <th>动机</th>
            <th>星级 / 职阶</th>
            <th>Lv.80 生命 / 攻击</th>
            <th>共感 1 阶效果</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in MOTIVES" :key="m.id">
            <td><strong>{{ m.name }}</strong></td>
            <td>{{ '★'.repeat(m.rarity) }} · {{ m.profession }}</td>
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
            <td><strong>{{ s.name }}</strong></td>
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
            <td><strong>{{ r.name }}</strong></td>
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
