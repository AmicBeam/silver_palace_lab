<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CHARACTER_MAP,
  getAllowedForegroundActionsAtTick,
  getCombosForCharacter,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const insertSlot = ref(0)
const showUnavailableActions = ref(false)
const saveTitle = ref('假想实验排轴方案')
const pxPerTick = 9 // 0.1s = 9px => 1s = 90px

const insertableItems = computed(() =>
  getAllowedForegroundActionsAtTick(
    store.team.value,
    store.steps.value,
    store.enemy.value,
    store.formulaConfig.value,
    insertSlot.value,
    store.cursorTick.value,
  ),
)

const visibleActions = computed(() =>
  showUnavailableActions.value
    ? insertableItems.value
    : insertableItems.value.filter((item) => item.allowed),
)

const insertCharCombos = computed(() => {
  const cid = store.team.value[insertSlot.value]?.characterId
  return cid ? getCombosForCharacter(cid) : []
})

const selectedEvent = computed(() =>
  store.timelineResult.value.events.find((e) => e.stepId === store.selectedStepId.value) ?? null,
)
const selectedStep = computed(() =>
  store.steps.value.find((s) => s.id === store.selectedStepId.value) ?? null,
)

const timelineSpanTicks = computed(() => Math.max(150, store.timelineResult.value.totalTicks + 30))

const rulerSeconds = computed(() => {
  const maxSec = Math.ceil(timelineSpanTicks.value / 10)
  return Array.from({ length: maxSec + 1 }, (_, i) => i)
})

const teamElements = computed(() => {
  const set = new Set<string>()
  for (const m of store.team.value) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch) set.add(ch.element)
  }
  return Array.from(set) as Array<'燃烧' | '凝结' | '电激' | '重力' | '辐射' | '纯化' | '腐化'>
})

function onRulerClick(ev: MouseEvent) {
  const target = ev.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const x = Math.max(0, ev.clientX - rect.left)
  store.cursorTick.value = Math.max(0, Math.round(x / pxPerTick))
}

function selectEvent(stepId: string, startTick: number) {
  store.selectedStepId.value = stepId
  store.cursorTick.value = startTick
}

function exportCsv() {
  const rows = [
    ['时刻(s)', '耗时(s)', '角色', '动作', '类型', '期望伤害', '晕眩态', '反应釜后', '绝技条后', '破韧后', '命中规则'],
    ...store.timelineResult.value.events.map((e) => [
      (e.startTick / 10).toFixed(1),
      (e.durationTicks / 10).toFixed(1),
      e.characterName,
      e.actionName,
      e.skillType,
      e.damage,
      e.isStunnedHit ? '是' : '否',
      e.reactorAfter,
      e.ultAfter,
      e.stunAfter,
      e.matchedRuleLabel ?? '',
    ]),
  ]
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `silver-palace-rotation-${Date.now()}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

async function handleSavePlan() {
  await store.saveCurrentPlan(saveTitle.value)
}

function insertCombo(comboId: string) {
  const combo = insertCharCombos.value.find((c) => c.id === comboId)
  if (!combo) return
  const ids = combo.steps.map((s) => s.actionId).filter((id): id is string => Boolean(id))
  store.insertComboAtCursor(insertSlot.value, ids)
}
</script>

<template>
  <div class="timeline-shell">
    <!-- CENTRAL TOP BATTLE HUD (Updates live with current cursor tick!) -->
    <section class="card hud-banner" v-if="store.cursorHud.value">
      <div class="hud-top-row">
        <div class="hud-cursor-badge">
          <span>游标时刻</span>
          <strong>t = {{ store.cursorHud.value.timeSec.toFixed(1) }}s</strong>
          <span class="pill pill-accent">
            前台：{{
              store.team.value[store.cursorHud.value.activeSlot]?.characterId
                ? CHARACTER_MAP.get(store.team.value[store.cursorHud.value.activeSlot].characterId!)?.name
                : '-'
            }}
          </span>
          <span v-if="store.cursorHud.value.phaseTransitionActive" class="pill pill-gold">
            三色相变 +42.7%
          </span>
        </div>

        <div class="hud-metrics">
          <span>总伤 <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong></span>
          <span>轴长 <strong>{{ store.timelineResult.value.totalSeconds }}s</strong></span>
          <span>DPS <strong style="color: var(--accent)">{{ store.timelineResult.value.dps.toLocaleString() }}</strong></span>
        </div>
      </div>

      <div class="hud-bars-grid">
        <!-- Enemy Break / Stun Bar -->
        <div class="hud-box" :class="{ stunned: store.cursorHud.value.enemyStunned }">
          <div class="hud-box-head">
            <strong>敌人破韧 / 晕眩条（{{ store.enemy.value.name }}）</strong>
            <span v-if="store.cursorHud.value.enemyStunned" class="pill pill-gold">
              晕眩处决中 · 剩 {{ store.cursorHud.value.enemyStunRemainSec }}s · 易伤 +130%
            </span>
            <span v-else class="muted">
              {{ store.cursorHud.value.enemyStun }} / {{ store.cursorHud.value.enemyMaxStun }}
            </span>
          </div>
          <div class="progress-track">
            <div
              class="progress-fill"
              :style="{
                width: `${Math.min(100, (store.cursorHud.value.enemyStun / store.cursorHud.value.enemyMaxStun) * 100)}%`,
                background: store.cursorHud.value.enemyStunned ? 'var(--gold)' : '#e07a2f',
              }"
            />
          </div>
        </div>

        <!-- Team Reactor Status Bar (3 Pips / 200) -->
        <div class="hud-box">
          <div class="hud-box-head">
            <strong>全队反应釜状态栏（奇袭技液滴）</strong>
            <div class="pip-row">
              <span
                v-for="pip in [1, 2, 3]"
                :key="pip"
                class="reactor-pip"
                :class="{ lit: store.cursorHud.value.reactorPips >= pip }"
              >
                {{ pip }}
              </span>
              <span class="muted">
                {{ store.cursorHud.value.reactorEnergy }} / {{ store.cursorHud.value.reactorMax }}
              </span>
            </div>
          </div>
          <div class="progress-track">
            <div
              class="progress-fill"
              :style="{
                width: `${(store.cursorHud.value.reactorEnergy / store.cursorHud.value.reactorMax) * 100}%`,
                background: 'var(--accent)',
              }"
            />
          </div>
        </div>

        <!-- Enemy Element Resonance Bars -->
        <div class="hud-box">
          <div class="hud-box-head">
            <strong>敌人元素谐振槽（阈值 {{ store.cursorHud.value.enemyResonanceThreshold }}）</strong>
            <span class="muted">团队体力 {{ store.cursorHud.value.teamStamina }} / 100</span>
          </div>
          <div class="res-mini-grid">
            <div v-for="el in teamElements" :key="el" class="res-mini-item">
              <span class="pill" :class="`elem-${el}`">{{ el }}</span>
              <div class="progress-track" style="flex: 1">
                <div
                  class="progress-fill"
                  :style="{
                    width: `${Math.min(100, ((store.cursorHud.value.enemyResonance[el] ?? 0) / store.cursorHud.value.enemyResonanceThreshold) * 100)}%`,
                    background: 'var(--accent)',
                  }"
                />
              </div>
              <span class="muted">{{ Math.round(store.cursorHud.value.enemyResonance[el] ?? 0) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Active Buffs at Cursor -->
      <div class="hud-buff-strip" v-if="store.cursorHud.value.activeBuffs.length">
        <span class="muted">游标时刻生效增益：</span>
        <span v-for="b in store.cursorHud.value.activeBuffs" :key="`${b.id}_${b.sourceSlot}`" class="pill pill-success">
          {{ b.name }}（{{ b.summary }} · 剩 {{ ((b.endTick - store.cursorTick.value) / 10).toFixed(1) }}s）
        </span>
      </div>
    </section>

    <!-- MAIN 3-COLUMN EDITOR -->
    <div class="timeline-workspace">
      <!-- Left: Smart Foreground Action Insert Library (ONLY currently allowed actions by default!) -->
      <aside class="card library-panel">
        <div class="card-title">
          <span>插入前台动作</span>
          <span class="muted">t = {{ (store.cursorTick.value / 10).toFixed(1) }}s</span>
        </div>

        <div class="char-picker-tabs">
          <button
            v-for="m in store.team.value"
            :key="m.slot"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': insertSlot === m.slot }"
            :disabled="!m.characterId"
            @click="insertSlot = m.slot"
          >
            {{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空${m.slot + 1}` }}
          </button>
        </div>

        <label class="toggle-line">
          <input v-model="showUnavailableActions" type="checkbox" />
          <span>显示当前不可插入的动作（含原因）</span>
        </label>

        <div class="action-list">
          <button
            v-for="item in visibleActions"
            :key="item.action.id"
            type="button"
            class="action-btn"
            :class="{ locked: !item.allowed }"
            :disabled="!item.allowed"
            @click="store.insertActionAtCursor(insertSlot, item.action.id)"
          >
            <div class="action-btn-head">
              <strong>{{ item.action.name }}</strong>
              <span class="pill">{{ (item.durationTicks / 10).toFixed(1) }}s</span>
            </div>
            <div class="action-btn-meta muted">
              <span>釜 +{{ item.action.reactorGain }}</span>
              <span>绝 +{{ item.action.ultGain }}</span>
              <span>破 {{ item.action.stunGain }}</span>
              <span>谐 {{ item.action.resonanceGain }}</span>
            </div>
            <div v-if="!item.allowed && item.reason" class="lock-reason">
              {{ item.reason }}
            </div>
          </button>
        </div>

        <div class="combo-quick-section" v-if="insertCharCombos.length">
          <div class="muted" style="font-weight: 600; margin-bottom: 6px">快捷插入命名连招</div>
          <div class="combo-btn-list">
            <button
              v-for="cb in insertCharCombos"
              :key="cb.id"
              type="button"
              class="btn btn-sm"
              :title="cb.description"
              @click="insertCombo(cb.id)"
            >
              + {{ cb.name.split('·')[1] || cb.name }}
            </button>
          </div>
        </div>
      </aside>

      <!-- Center: 0.1s Multi-Track No-Mask Timeline -->
      <section class="card track-panel">
        <div class="toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" :disabled="!store.undoStack.value.length" @click="store.undo()">
              撤销
            </button>
            <button type="button" class="btn btn-sm" :disabled="!store.redoStack.value.length" @click="store.redo()">
              重做
            </button>
            <button type="button" class="btn btn-sm" @click="store.compactSteps()">前移紧缩</button>
            <button
              type="button"
              class="btn btn-sm btn-danger"
              :disabled="!store.selectedStepId.value"
              @click="store.selectedStepId.value && store.deleteStep(store.selectedStepId.value)"
            >
              删除选中
            </button>
            <button type="button" class="btn btn-sm" @click="store.clearSteps()">清空轴</button>
          </div>
          <div class="toolbar-group">
            <input v-model="saveTitle" class="field-input" style="width: 150px" placeholder="方案标题" />
            <button type="button" class="btn btn-sm btn-primary" @click="handleSavePlan">本地保存</button>
            <button type="button" class="btn btn-sm" @click="exportCsv">导出 CSV</button>
          </div>
        </div>

        <div class="cursor-scrubber">
          <span class="muted">拖动时间游标（0.1s 精度，无遮罩真实战斗时间）：</span>
          <input
            v-model.number="store.cursorTick.value"
            type="range"
            :min="0"
            :max="timelineSpanTicks"
            step="1"
            style="flex: 1"
          />
          <strong style="min-width: 52px; text-align: right">{{ (store.cursorTick.value / 10).toFixed(1) }}s</strong>
        </div>

        <div class="tracks-scroll">
          <div class="tracks-canvas" :style="{ width: `${timelineSpanTicks * pxPerTick + 120}px` }">
            <!-- Time Ruler -->
            <div class="ruler-row">
              <div class="track-label muted">时间尺 (s)</div>
              <div class="ruler-area" @click="onRulerClick">
                <div
                  v-for="sec in rulerSeconds"
                  :key="sec"
                  class="ruler-mark"
                  :style="{ left: `${sec * 10 * pxPerTick}px` }"
                >
                  {{ sec }}s
                </div>
                <div class="cursor-line" :style="{ left: `${store.cursorTick.value * pxPerTick}px` }" />
              </div>
            </div>

            <!-- 4 Character Tracks -->
            <div v-for="m in store.team.value" :key="m.slot" class="char-track-row">
              <div class="track-label">
                <div class="track-char-name">
                  {{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空位 ${m.slot + 1}` }}
                </div>
                <div class="muted" v-if="store.cursorHud.value && m.characterId">
                  绝 {{ Math.round(store.cursorHud.value.slotUlt[m.slot]) }}/{{ store.cursorHud.value.slotUltMax[m.slot] }}
                </div>
              </div>
              <div class="track-lane" @click="onRulerClick">
                <div class="cursor-line" :style="{ left: `${store.cursorTick.value * pxPerTick}px` }" />
                <button
                  v-for="ev in store.timelineResult.value.events.filter((e) => e.slot === m.slot)"
                  :key="ev.stepId"
                  type="button"
                  class="action-block"
                  :class="[
                    `type-${ev.skillType}`,
                    { selected: store.selectedStepId.value === ev.stepId, stunned: ev.isStunnedHit, warn: ev.warnings.length > 0 },
                  ]"
                  :style="{
                    left: `${ev.startTick * pxPerTick}px`,
                    width: `${Math.max(24, ev.durationTicks * pxPerTick - 2)}px`,
                  }"
                  :title="`${ev.actionName} (${(ev.startTick / 10).toFixed(1)}s~${(ev.endTick / 10).toFixed(1)}s) 期望伤害 ${ev.damage.toLocaleString()}`"
                  @click.stop="selectEvent(ev.stepId, ev.startTick)"
                >
                  <span class="block-name">{{ ev.shortName }}</span>
                  <span v-if="ev.triggeredResonance" class="res-dot" :title="`触发谐振：${ev.triggeredResonance.effectName}`">✦</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Warnings -->
        <div v-if="store.timelineResult.value.warnings.length" class="warnings-box">
          <strong>排轴自检提醒（{{ store.timelineResult.value.warnings.length }}）</strong>
          <ul>
            <li v-for="(w, i) in store.timelineResult.value.warnings.slice(0, 6)" :key="i">
              [{{ (w.tick / 10).toFixed(1) }}s] {{ w.message }}
            </li>
          </ul>
        </div>
      </section>

      <!-- Right: Selected Action Detail & Saved Local Plans -->
      <aside class="col-stack">
        <section class="card" v-if="selectedEvent && selectedStep">
          <h2 class="card-title">
            <span>{{ selectedEvent.characterName }} · {{ selectedEvent.actionName }}</span>
            <span class="pill" :class="`elem-${selectedEvent.element}`">{{ selectedEvent.element }}</span>
          </h2>
          <div class="stat-grid">
            <div class="stat-tile">
              <span>期望总伤</span>
              <strong style="color: var(--accent)">{{ selectedEvent.damage.toLocaleString() }}</strong>
            </div>
            <div class="stat-tile">
              <span>起止时刻</span>
              <strong>{{ (selectedEvent.startTick / 10).toFixed(1) }}s ~ {{ (selectedEvent.endTick / 10).toFixed(1) }}s</strong>
            </div>
            <div class="stat-tile">
              <span>防御承伤 / 抗性净区</span>
              <strong>
                {{ (selectedEvent.breakdown.defenseRatio * 100).toFixed(2) }}% /
                {{ (selectedEvent.breakdown.resNetMult * 100).toFixed(0) }}%
              </strong>
            </div>
            <div class="stat-tile">
              <span>通用 × 元素 × 终伤</span>
              <strong>
                {{ selectedEvent.breakdown.generalDmgMult.toFixed(2) }}×{{ selectedEvent.breakdown.elemDmgMult.toFixed(2) }}×{{ selectedEvent.breakdown.stage3FinalMult.toFixed(2) }}
              </strong>
            </div>
          </div>

          <div v-if="selectedEvent.triggeredResonance" class="pill pill-gold" style="margin-top: 8px">
            触发 5 级谐振「{{ selectedEvent.triggeredResonance.effectName }}」+{{ selectedEvent.triggeredResonance.damage.toLocaleString() }}
          </div>
          <div v-if="selectedEvent.matchedRuleLabel" class="muted" style="margin-top: 8px">
            策略溯源：{{ selectedEvent.matchedRuleLabel }}
          </div>

          <div class="edit-step-box">
            <label>
              <span class="muted">起始时刻 (0.1s 刻度)</span>
              <input
                type="number"
                min="0"
                class="field-input"
                :value="selectedStep.startTick"
                @change="store.updateStep(selectedStep.id, { startTick: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
            <label>
              <span class="muted">单步耗时覆盖 (0.1s)</span>
              <input
                type="number"
                min="2"
                max="100"
                class="field-input"
                :value="selectedStep.durationTicksOverride ?? selectedEvent.durationTicks"
                @change="store.updateStep(selectedStep.id, { durationTicksOverride: Number(($event.target as HTMLInputElement).value) })"
              />
            </label>
          </div>
        </section>

        <section class="card">
          <h2 class="card-title">本地已保存排轴（{{ store.savedPlans.value.length }}）</h2>
          <div v-if="!store.savedPlans.value.length" class="muted">暂无本地存档，点击工具栏「本地保存」即可写入 IndexedDB。</div>
          <div v-else class="saved-list">
            <div v-for="p in store.savedPlans.value" :key="p.id" class="saved-item">
              <div>
                <strong>{{ p.title }}</strong>
                <div class="muted">{{ p.dps.toLocaleString() }} DPS · {{ p.steps.length }} 步</div>
              </div>
              <div style="display: flex; gap: 4px">
                <button type="button" class="btn btn-sm" @click="store.loadSavedPlan(p)">载入</button>
                <button type="button" class="btn btn-sm btn-danger" @click="store.deleteSavedPlan(p.id)">删</button>
              </div>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.timeline-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.hud-banner {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hud-top-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.hud-cursor-badge {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.hud-metrics {
  display: flex;
  gap: 16px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.hud-bars-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
@media (max-width: 980px) {
  .hud-bars-grid {
    grid-template-columns: 1fr;
  }
}
.hud-box {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.hud-box.stunned {
  border-color: var(--gold);
  background: var(--gold-soft);
}
.hud-box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 12px;
}
.pip-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.reactor-pip {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  border: 1px solid var(--border-strong);
  color: var(--text-muted);
}
.reactor-pip.lit {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
}
.res-mini-grid {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.res-mini-item {
  display: flex;
  align-items: center;
  gap: 6px;
}
.hud-buff-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.timeline-workspace {
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr) 300px;
  gap: 14px;
  align-items: start;
}
@media (max-width: 1200px) {
  .timeline-workspace {
    grid-template-columns: 1fr;
  }
}
.char-picker-tabs {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  margin-bottom: 10px;
}
.toggle-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 10px;
  cursor: pointer;
}
.action-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 430px;
  overflow-y: auto;
}
.action-btn {
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
}
.action-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.action-btn.locked {
  opacity: 0.55;
  cursor: not-allowed;
}
.action-btn-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}
.action-btn-meta {
  display: flex;
  gap: 8px;
  margin-top: 3px;
  font-size: 11px;
}
.lock-reason {
  margin-top: 4px;
  font-size: 11px;
  color: var(--danger);
}
.combo-quick-section {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}
.combo-btn-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}
.toolbar-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.cursor-scrubber {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
}
.tracks-scroll {
  overflow-x: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--bg-canvas);
}
.tracks-canvas {
  position: relative;
}
.ruler-row,
.char-track-row {
  display: flex;
  border-bottom: 1px solid var(--border-subtle);
}
.track-label {
  width: 110px;
  flex-shrink: 0;
  padding: 8px 10px;
  background: var(--bg-surface);
  border-right: 1px solid var(--border-subtle);
  position: sticky;
  left: 0;
  z-index: 5;
}
.track-char-name {
  font-weight: 700;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ruler-area {
  position: relative;
  height: 28px;
  flex: 1;
  cursor: pointer;
}
.ruler-mark {
  position: absolute;
  top: 4px;
  font-size: 11px;
  color: var(--text-muted);
  border-left: 1px solid var(--border-subtle);
  padding-left: 3px;
  height: 24px;
}
.track-lane {
  position: relative;
  height: 52px;
  flex: 1;
  cursor: pointer;
}
.cursor-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--danger);
  z-index: 4;
  pointer-events: none;
}
.action-block {
  position: absolute;
  top: 7px;
  height: 38px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--accent-soft);
  color: var(--text-primary);
  padding: 0 6px;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  overflow: hidden;
  cursor: pointer;
  z-index: 2;
}
.action-block.type-Ultimate {
  background: rgba(183, 121, 31, 0.22);
  border-color: var(--gold);
}
.action-block.type-ChainSkill {
  background: rgba(42, 91, 215, 0.22);
  border-color: var(--accent);
}
.action-block.type-Execution {
  background: rgba(200, 62, 43, 0.22);
  border-color: var(--danger);
}
.action-block.selected {
  outline: 2px solid var(--accent);
  z-index: 3;
}
.action-block.warn {
  border-style: dashed;
  border-color: var(--danger);
}
.res-dot {
  color: var(--gold);
  font-size: 11px;
}
.warnings-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}
.warnings-box ul {
  margin: 4px 0 0;
  padding-left: 18px;
}
.col-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.edit-step-box {
  margin-top: 12px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.saved-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.saved-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px;
  border-radius: 8px;
  background: var(--bg-subtle);
}
</style>
