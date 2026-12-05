<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ACTION_MAP,
  CHARACTER_MAP,
  ELEMENT_ICON_MAP,
  getAllowedForegroundActionsAtTick,
} from '@sp-lab/engine'
import type { ElementType, TimelineBuffSpan } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import StrategyModal from './StrategyModal.vue'

const store = useLabStore()
const insertSlot = ref(0)
const showUnavailableActions = ref(false)
const showShortcutModal = ref(false)
const saveTitle = ref('假想实验排轴方案')
const compareToast = ref(false)
const pxPerTick = 9 // 0.1s = 9px => 1s = 90px

// Horizontal drag state for action bars
interface DragState {
  stepId: string
  originClientX: number
  originTick: number
  previewTick: number
  moved: boolean
}
const dragState = ref<DragState | null>(null)
const hoveredBuff = ref<{ span: TimelineBuffSpan; x: number; y: number } | null>(null)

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

const visibleActions = computed(() => {
  const list = showUnavailableActions.value
    ? insertableItems.value
    : insertableItems.value.filter((item) => item.allowed)
  // Put combo follow-ups first so the next legal link in the chain jumps right to the top!
  return [...list].sort((a, b) => Number(b.isComboFollowUp) - Number(a.isComboFollowUp))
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

const teamElements = computed<ElementType[]>(() => {
  const set = new Set<ElementType>()
  for (const m of store.team.value) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch) set.add(ch.element)
  }
  return Array.from(set)
})

// Compute NTE-style buff line lanes per character slot
function getBuffLanesForSlot(slot: number): Array<{ span: TimelineBuffSpan; lane: number }> {
  const spans = (store.timelineResult.value.buffSpans ?? []).filter(
    (b) => b.targetSlot === 'team' || b.targetSlot === slot,
  )
  const laneEnds: number[] = []
  return spans.map((span) => {
    let lane = laneEnds.findIndex((end) => end <= span.startTick)
    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(span.endTick)
    } else {
      laneEnds[lane] = span.endTick
    }
    return { span, lane }
  })
}

function getTrackBuffHeight(slot: number): number {
  const items = getBuffLanesForSlot(slot)
  if (!items.length) return 14
  const maxLane = Math.max(...items.map((x) => x.lane))
  return Math.min(48, (maxLane + 1) * 11 + 6)
}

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

// Horizontal drag-to-move on action bars (0.1s snap)
function onBarPointerDown(ev: PointerEvent, stepId: string, startTick: number) {
  if (ev.button !== 0) return
  ev.stopPropagation()
  dragState.value = {
    stepId,
    originClientX: ev.clientX,
    originTick: startTick,
    previewTick: startTick,
    moved: false,
  }
}

function onGlobalPointerMove(ev: PointerEvent) {
  const d = dragState.value
  if (!d) return
  const dx = ev.clientX - d.originClientX
  if (!d.moved && Math.abs(dx) < 4) return
  d.moved = true
  const deltaTicks = Math.round(dx / pxPerTick)
  d.previewTick = Math.max(0, d.originTick + deltaTicks)
  store.cursorTick.value = d.previewTick
}

function onGlobalPointerUp() {
  const d = dragState.value
  if (!d) return
  dragState.value = null
  if (d.moved) {
    store.selectedStepId.value = d.stepId
    if (d.previewTick !== d.originTick) {
      store.moveStepTick(d.stepId, d.previewTick, true)
    }
  } else {
    selectEvent(d.stepId, d.originTick)
  }
}

function getBarStartTick(stepId: string, defaultStartTick: number): number {
  if (dragState.value?.stepId === stepId && dragState.value.moved) {
    return dragState.value.previewTick
  }
  return defaultStartTick
}

function onBuffEnter(ev: MouseEvent, span: TimelineBuffSpan) {
  hoveredBuff.value = { span, x: ev.clientX, y: ev.clientY }
}

function onBuffMove(ev: MouseEvent) {
  if (hoveredBuff.value) {
    hoveredBuff.value.x = ev.clientX
    hoveredBuff.value.y = ev.clientY
  }
}

function onBuffLeave() {
  hoveredBuff.value = null
}

// Keyboard navigation & NTE-style timeline shortcuts
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function selectAdjacentStep(dir: 'w' | 'a' | 's' | 'd') {
  const events = store.timelineResult.value.events
  if (!events.length) return
  const curIdx = events.findIndex((e) => e.stepId === store.selectedStepId.value)
  if (curIdx < 0) {
    selectEvent(events[0].stepId, events[0].startTick)
    return
  }
  const cur = events[curIdx]
  if (dir === 'a') {
    const prev = events[Math.max(0, curIdx - 1)]
    if (prev) selectEvent(prev.stepId, prev.startTick)
  } else if (dir === 'd') {
    const next = events[Math.min(events.length - 1, curIdx + 1)]
    if (next) selectEvent(next.stepId, next.startTick)
  } else {
    const targetSlot = dir === 'w' ? cur.slot - 1 : cur.slot + 1
    const candidates = events.filter((e) => e.slot === targetSlot)
    if (!candidates.length) return
    let best = candidates[0]
    let bestDist = Math.abs(best.startTick - cur.startTick)
    for (const c of candidates) {
      const dist = Math.abs(c.startTick - cur.startTick)
      if (dist < bestDist) {
        best = c
        bestDist = dist
      }
    }
    selectEvent(best.stepId, best.startTick)
  }
}

function onKeyDown(ev: KeyboardEvent) {
  if (store.activePage.value !== 'timeline') return
  if (store.settingsOpen.value || store.strategyModalOpen.value) return
  if (isEditableTarget(ev.target)) return

  const key = ev.key.toLowerCase()
  const mod = ev.ctrlKey || ev.metaKey

  if (ev.key === '?' || (ev.shiftKey && ev.key === '/')) {
    ev.preventDefault()
    showShortcutModal.value = !showShortcutModal.value
    return
  }
  if (ev.key === 'Escape' && showShortcutModal.value) {
    showShortcutModal.value = false
    return
  }
  if (mod && key === 'z' && !ev.shiftKey) {
    ev.preventDefault()
    store.undo()
    return
  }
  if (mod && (key === 'y' || (key === 'z' && ev.shiftKey))) {
    ev.preventDefault()
    store.redo()
    return
  }
  if (mod && key === 'c') {
    if (store.copySelectedStep()) ev.preventDefault()
    return
  }
  if (mod && key === 'v') {
    if (store.pasteStepAtCursor()) ev.preventDefault()
    return
  }
  if (mod && ev.key === 'Backspace') {
    ev.preventDefault()
    store.compactSteps()
    return
  }
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && store.selectedStepId.value) {
    ev.preventDefault()
    store.deleteStep(store.selectedStepId.value)
    return
  }
  if (mod || ev.altKey) return

  const delta = ev.shiftKey ? 5 : 1
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault()
    const next = store.cursorTick.value + (ev.key === 'ArrowLeft' ? -delta : delta)
    store.cursorTick.value = Math.max(0, Math.min(timelineSpanTicks.value, next))
    return
  }
  if ((key === 'q' || key === 'e') && selectedStep.value) {
    ev.preventDefault()
    const nextTick = Math.max(0, selectedStep.value.startTick + (key === 'q' ? -delta : delta))
    store.moveStepTick(selectedStep.value.id, nextTick, true)
    store.cursorTick.value = nextTick
    return
  }
  if (key === 'w' || key === 'a' || key === 's' || key === 'd') {
    ev.preventDefault()
    selectAdjacentStep(key)
    return
  }
  if (['1', '2', '3', '4'].includes(ev.key)) {
    const idx = Number(ev.key) - 1
    if (store.team.value[idx]?.characterId) {
      ev.preventDefault()
      insertSlot.value = idx
    }
  }
}

onMounted(() => {
  window.addEventListener('pointermove', onGlobalPointerMove)
  window.addEventListener('pointerup', onGlobalPointerUp)
  window.addEventListener('keydown', onKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onGlobalPointerMove)
  window.removeEventListener('pointerup', onGlobalPointerUp)
  window.removeEventListener('keydown', onKeyDown)
})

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

function handleAddCompare() {
  store.addCurrentToCompare(saveTitle.value)
  compareToast.value = true
  setTimeout(() => {
    compareToast.value = false
  }, 1600)
}
</script>

<template>
  <div class="timeline-shell">
    <!-- COMBAT-FAITHFUL HUD: CENTERED BOSS BAR + 4 CHAR STATUS + TEAM REACTOR BAR DIRECTLY BELOW -->
    <section class="card hud-combat" v-if="store.cursorHud.value">
      <!-- Top Row: Centered Boss Bar (Matching In-Game Battle HUD!) -->
      <div class="boss-hud-stage">
        <div class="boss-hud-side boss-hud-left">
          <div class="timer-pill">
            <span>⏱ 游标时刻</span>
            <strong>t = {{ store.cursorHud.value.timeSec.toFixed(1) }}s</strong>
          </div>
          <div class="hud-quick-stats">
            <span>总伤 <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong></span>
            <span>轴长 <strong>{{ store.timelineResult.value.totalSeconds }}s</strong></span>
            <span>DPS <strong style="color: var(--accent)">{{ store.timelineResult.value.dps.toLocaleString() }}</strong></span>
          </div>
        </div>

        <!-- CENTER: Boss Name + Boss Armor Bar + Break/Stun Bar + Resonance Icons & Multiplier -->
        <div class="boss-bar-center" :class="{ stunned: store.cursorHud.value.enemyStunned }">
          <div class="boss-title-row">
            <span class="boss-ornament">◆</span>
            <strong class="boss-name">{{ store.enemy.value.name }}</strong>
            <span class="boss-ornament">◆</span>
          </div>
          <!-- Decorative Boss HP / Level Frame -->
          <div class="boss-hp-frame">
            <div class="boss-hp-fill" />
            <span class="boss-hp-label">Lv.{{ store.enemy.value.level }} · 防御 {{ store.enemy.value.def }}</span>
          </div>
          <!-- Boss Break / Stun Gauge directly below HP bar -->
          <div class="boss-stun-track">
            <div
              class="boss-stun-fill"
              :class="{ stunned: store.cursorHud.value.enemyStunned }"
              :style="{
                width: `${Math.min(100, (store.cursorHud.value.enemyStun / store.cursorHud.value.enemyMaxStun) * 100)}%`,
              }"
            />
            <span class="boss-stun-text">
              <template v-if="store.cursorHud.value.enemyStunned">
                ⚡ 晕眩处决窗口 · 剩余 {{ store.cursorHud.value.enemyStunRemainSec }}s
              </template>
              <template v-else>
                破韧槽 {{ store.cursorHud.value.enemyStun }} / {{ store.cursorHud.value.enemyMaxStun }}
              </template>
            </span>
          </div>
          <!-- Sub-row: Element Resonance Gauges (Left) & Live Vulnerability / Phase Transition Multiplier (Right) -->
          <div class="boss-sub-row">
            <div class="boss-res-icons">
              <div
                v-for="el in teamElements"
                :key="el"
                class="res-icon-chip"
                :title="`${el}谐振：${Math.round(store.cursorHud.value.enemyResonance[el] ?? 0)} / ${store.cursorHud.value.enemyResonanceThreshold}`"
              >
                <img :src="ELEMENT_ICON_MAP[el]" class="res-elem-img" alt="" />
                <div class="res-mini-bar">
                  <div
                    class="res-mini-fill"
                    :style="{
                      width: `${Math.min(100, ((store.cursorHud.value.enemyResonance[el] ?? 0) / store.cursorHud.value.enemyResonanceThreshold) * 100)}%`,
                    }"
                  />
                </div>
                <span class="res-val">{{ Math.round(store.cursorHud.value.enemyResonance[el] ?? 0) }}</span>
              </div>
            </div>
            <div class="boss-mult-badges">
              <span v-if="store.cursorHud.value.enemyStunned" class="mult-tag mult-stun">×230% 晕眩易伤</span>
              <span v-if="store.cursorHud.value.phaseTransitionActive" class="mult-tag mult-phase">相变 ×142.7%</span>
            </div>
          </div>
        </div>

        <div class="boss-hud-side boss-hud-right">
          <button
            type="button"
            class="btn btn-sm btn-primary"
            @click="store.strategyModalOpen.value = true"
          >
            ⚡ 智能排轴
          </button>
          <button
            type="button"
            class="btn btn-sm"
            @click="store.publishModalOpen.value = true"
          >
            🌐 发布至广场
          </button>
          <button type="button" class="btn btn-sm" @click="handleAddCompare">
            {{ compareToast ? '已加入对比 ✓' : '+ 加入对比' }}
          </button>
          <button type="button" class="btn btn-sm" @click="showShortcutModal = true">? 快捷键</button>
        </div>
      </div>

      <!-- Middle Row: 4-Character Squad Status Strip -->
      <div class="squad-status-grid">
        <button
          v-for="m in store.team.value"
          :key="m.slot"
          type="button"
          class="squad-status-card"
          :class="{
            foreground: store.cursorHud.value.activeSlot === m.slot,
            selected: insertSlot === m.slot,
          }"
          :disabled="!m.characterId"
          @click="m.characterId && (insertSlot = m.slot)"
        >
          <div class="sq-av-wrap">
            <img
              v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
              :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
              class="sq-avatar"
              alt=""
            />
            <span class="sq-key">{{ m.slot + 1 }}</span>
          </div>
          <div v-if="m.characterId && CHARACTER_MAP.get(m.characterId)" class="sq-info">
            <div class="sq-head">
              <strong>{{ CHARACTER_MAP.get(m.characterId)!.name }}</strong>
              <div class="sq-icons">
                <img :src="CHARACTER_MAP.get(m.characterId)!.elementIconUrl" class="sq-mini-icon" alt="" />
                <img :src="CHARACTER_MAP.get(m.characterId)!.professionIconUrl" class="sq-mini-icon" alt="" />
                <span v-if="store.cursorHud.value.activeSlot === m.slot" class="pill pill-accent">前台</span>
              </div>
            </div>
            <!-- Ult Gauge -->
            <div class="sq-gauge-row">
              <span class="sq-gauge-lbl">绝技</span>
              <div class="progress-track" style="flex: 1; height: 6px">
                <div
                  class="progress-fill"
                  :style="{
                    width: `${Math.min(100, ((store.cursorHud.value.slotUlt[m.slot] ?? 0) / (store.cursorHud.value.slotUltMax[m.slot] || 100)) * 100)}%`,
                    background:
                      (store.cursorHud.value.slotUlt[m.slot] ?? 0) + 0.5 >= (store.cursorHud.value.slotUltMax[m.slot] || 100)
                        ? 'var(--gold)'
                        : 'var(--accent)',
                  }"
                />
              </div>
              <span class="sq-gauge-num">
                {{ Math.round(store.cursorHud.value.slotUlt[m.slot] ?? 0) }}/{{ store.cursorHud.value.slotUltMax[m.slot] }}
              </span>
            </div>
            <!-- Weapon Resource Gauge -->
            <div class="sq-gauge-row">
              <span class="sq-gauge-lbl">{{ CHARACTER_MAP.get(m.characterId)!.weaponResource.name.slice(0, 4) }}</span>
              <div class="progress-track" style="flex: 1; height: 5px">
                <div
                  class="progress-fill"
                  :style="{
                    width: `${Math.min(100, ((store.cursorHud.value.slotResource[m.slot] ?? 0) / (store.cursorHud.value.slotResourceMax[m.slot] || 100)) * 100)}%`,
                    background: '#0891b2',
                  }"
                />
              </div>
              <span class="sq-gauge-num">
                {{ Math.round(store.cursorHud.value.slotResource[m.slot] ?? 0) }}/{{ store.cursorHud.value.slotResourceMax[m.slot] }}
              </span>
            </div>
          </div>
          <div v-else class="muted" style="font-size: 12px">空槽位 {{ m.slot + 1 }}</div>
        </button>
      </div>

      <!-- Bottom Row (Directly below the 4 Characters!): Full-Width Team Reactor Status Bar + Stamina -->
      <div class="reactor-bar-row">
        <div class="reactor-pips-box">
          <span class="reactor-title">全队反应釜</span>
          <div class="pip-row">
            <span
              v-for="(roman, idx) in ['I', 'II', 'III']"
              :key="roman"
              class="reactor-pip"
              :class="{ lit: store.cursorHud.value.reactorPips >= idx + 1 }"
            >
              {{ roman }}
            </span>
          </div>
        </div>
        <div class="reactor-track-wrap">
          <div class="reactor-track">
            <div
              class="reactor-fill"
              :style="{ width: `${(store.cursorHud.value.reactorEnergy / store.cursorHud.value.reactorMax) * 100}%` }"
            />
            <div class="reactor-divider" style="left: 33.33%" />
            <div class="reactor-divider" style="left: 66.67%" />
          </div>
        </div>
        <div class="reactor-numbers">
          <strong>{{ store.cursorHud.value.reactorEnergy.toFixed(1) }}</strong>
          <span class="muted">/ {{ store.cursorHud.value.reactorMax }}</span>
          <span class="stamina-chip">体力 {{ Math.round(store.cursorHud.value.teamStamina) }}/100</span>
        </div>
      </div>

      <!-- Active Buffs Summary Strip at Cursor -->
      <div class="hud-buff-strip" v-if="store.cursorHud.value.activeBuffs.length">
        <span class="muted">当前生效增益：</span>
        <span v-for="b in store.cursorHud.value.activeBuffs" :key="`${b.id}_${b.sourceSlot}`" class="pill pill-success">
          {{ b.name }}（{{ b.summary }} · 剩 {{ ((b.endTick - store.cursorTick.value) / 10).toFixed(1) }}s）
        </span>
      </div>
    </section>

    <!-- MAIN 3-COLUMN EDITOR -->
    <div class="timeline-workspace">
      <!-- Left: Smart Foreground Action Insert Library (Strictly combo-chain & state gated!) -->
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
            class="char-tab-btn"
            :class="{ active: insertSlot === m.slot }"
            :disabled="!m.characterId"
            @click="insertSlot = m.slot"
          >
            <img
              v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
              :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
              class="tab-av"
              alt=""
            />
            <span>{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空${m.slot + 1}` }}</span>
          </button>
        </div>

        <label class="toggle-line">
          <input v-model="showUnavailableActions" type="checkbox" />
          <span>显示不可插入动作（含前置连段/能量原因）</span>
        </label>

        <div class="action-list">
          <button
            v-for="item in visibleActions"
            :key="item.action.id"
            type="button"
            class="action-btn"
            :class="{ locked: !item.allowed, followup: item.isComboFollowUp }"
            :disabled="!item.allowed"
            @click="store.insertActionAtCursor(insertSlot, item.action.id)"
          >
            <div class="action-btn-row">
              <div class="action-icon-wrap">
                <img v-if="item.action.iconUrl" :src="item.action.iconUrl" class="action-icon" alt="" />
                <span v-else class="action-icon-fallback">{{ item.action.shortName }}</span>
              </div>
              <div class="action-btn-body">
                <div class="action-btn-head">
                  <strong>{{ item.action.name }}</strong>
                  <div style="display: flex; gap: 4px; align-items: center">
                    <span v-if="item.isComboFollowUp" class="pill pill-gold">连段可接</span>
                    <span class="keycap">{{ item.action.inputKey }}</span>
                    <span class="pill">{{ (item.durationTicks / 10).toFixed(1) }}s</span>
                  </div>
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
              </div>
            </div>
          </button>
        </div>
      </aside>

      <!-- Center: 0.1s Multi-Track No-Mask Timeline with NTE-style Buff Lines & Drag-Move -->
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
              class="btn btn-sm"
              :disabled="!store.selectedStepId.value"
              @click="store.copySelectedStep()"
            >
              复制
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="!store.clipboardStep.value"
              @click="store.pasteStepAtCursor()"
            >
              粘贴
            </button>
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
            <input v-model="saveTitle" class="field-input" style="width: 145px" placeholder="方案标题" />
            <button type="button" class="btn btn-sm btn-primary" @click="handleSavePlan">本地保存</button>
            <button type="button" class="btn btn-sm" @click="exportCsv">导出 CSV</button>
          </div>
        </div>

        <div class="cursor-scrubber">
          <span class="muted">游标（支持拖拽动作块、←/→移游标、Q/E移选中动作、按 ? 看快捷键）：</span>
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
          <div class="tracks-canvas" :style="{ width: `${timelineSpanTicks * pxPerTick + 140}px` }">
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

            <!-- 4 Character Tracks (with NTE-style Buff Lines above Action Bars!) -->
            <div
              v-for="m in store.team.value"
              :key="m.slot"
              class="track-row"
              :style="{ minHeight: `${getTrackBuffHeight(m.slot) + 52}px` }"
            >
              <div class="track-label" @click="m.characterId && (insertSlot = m.slot)">
                <img
                  v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
                  :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
                  class="track-avatar"
                  alt=""
                />
                <div class="track-char-meta">
                  <div style="display: flex; align-items: center; gap: 4px">
                    <strong>{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空位${m.slot + 1}` }}</strong>
                    <img
                      v-if="m.characterId && CHARACTER_MAP.get(m.characterId)?.elementIconUrl"
                      :src="CHARACTER_MAP.get(m.characterId)!.elementIconUrl"
                      class="track-elem-icon"
                      alt=""
                    />
                  </div>
                  <span class="muted">占比 {{ store.timelineResult.value.slotShare[m.slot] ?? 0 }}%</span>
                </div>
              </div>

              <div class="track-lane" @click="onRulerClick">
                <!-- NTE-style Horizontal Buff Lines -->
                <div
                  v-for="item in getBuffLanesForSlot(m.slot)"
                  :key="`${item.span.id}_${item.span.sourceSlot}_${item.span.startTick}`"
                  class="sp-buff-line"
                  :style="{
                    left: `${item.span.startTick * pxPerTick}px`,
                    top: `${4 + item.lane * 11}px`,
                    width: `${Math.max(18, (item.span.endTick - item.span.startTick) * pxPerTick)}px`,
                    '--buff-color': item.span.color,
                  }"
                  @mouseenter="onBuffEnter($event, item.span)"
                  @mousemove="onBuffMove"
                  @mouseleave="onBuffLeave"
                  @click.stop
                />

                <!-- Draggable Action Bars -->
                <button
                  v-for="ev in store.timelineResult.value.events.filter((e) => e.slot === m.slot)"
                  :key="ev.stepId"
                  type="button"
                  class="action-bar"
                  :class="[
                    `bar-${ev.skillType}`,
                    {
                      selected: store.selectedStepId.value === ev.stepId,
                      stunnedHit: ev.isStunnedHit,
                      dragging: dragState?.stepId === ev.stepId && dragState?.moved,
                    },
                  ]"
                  :style="{
                    left: `${getBarStartTick(ev.stepId, ev.startTick) * pxPerTick}px`,
                    top: `${getTrackBuffHeight(m.slot) + 4}px`,
                    width: `${Math.max(30, ev.durationTicks * pxPerTick - 2)}px`,
                  }"
                  :title="`${ev.actionName} (${(ev.startTick / 10).toFixed(1)}s~${(ev.endTick / 10).toFixed(1)}s) · 伤害 ${ev.damage.toLocaleString()} · 拖拽可调整时刻`"
                  @pointerdown="onBarPointerDown($event, ev.stepId, ev.startTick)"
                  @click.stop
                >
                  <img
                    v-if="ACTION_MAP.get(ev.actionId)?.iconUrl"
                    :src="ACTION_MAP.get(ev.actionId)!.iconUrl"
                    class="bar-skill-icon"
                    alt=""
                  />
                  <span class="bar-name">{{ ev.shortName }}</span>
                  <span v-if="ev.triggeredResonance" class="bar-res-dot" :title="ev.triggeredResonance.effectName">⚡</span>
                </button>

                <div class="cursor-line" :style="{ left: `${store.cursorTick.value * pxPerTick}px` }" />
              </div>
            </div>
          </div>
        </div>

        <!-- Warnings & Saved Plans -->
        <div v-if="store.timelineResult.value.warnings.length" class="warn-box">
          <strong>排轴校验提醒（{{ store.timelineResult.value.warnings.length }}）</strong>
          <ul>
            <li v-for="(w, i) in store.timelineResult.value.warnings.slice(0, 6)" :key="i">
              t={{ (w.tick / 10).toFixed(1) }}s · {{ w.message }}
            </li>
          </ul>
        </div>

        <div v-if="store.savedPlans.value.length" class="saved-box">
          <div class="muted" style="font-weight: 600; margin-bottom: 6px">本地已保存方案（IndexedDB）</div>
          <div class="saved-list">
            <div v-for="p in store.savedPlans.value" :key="p.id" class="saved-item">
              <div>
                <strong>{{ p.title }}</strong>
                <span class="muted"> · {{ p.dps.toLocaleString() }} DPS · {{ p.steps.length }} 步</span>
              </div>
              <div style="display: flex; gap: 6px">
                <button type="button" class="btn btn-sm" @click="store.loadSavedPlan(p)">载入</button>
                <button type="button" class="btn btn-sm btn-danger" @click="store.deleteSavedPlan(p.id)">删</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Action Inspector (Real-time 4-layer breakdown & duration calibration) -->
      <aside class="card inspector-panel">
        <h2 class="card-title">动作详情与乘区拆解</h2>
        <div v-if="selectedEvent && selectedStep" class="inspector-body">
          <div class="ins-head">
            <div style="display: flex; align-items: center; gap: 8px">
              <img
                v-if="ACTION_MAP.get(selectedEvent.actionId)?.iconUrl"
                :src="ACTION_MAP.get(selectedEvent.actionId)!.iconUrl"
                class="action-icon"
                alt=""
              />
              <strong>{{ selectedEvent.characterName }} · {{ selectedEvent.actionName }}</strong>
            </div>
            <span class="pill" :class="`elem-${selectedEvent.element}`">{{ selectedEvent.element }}</span>
          </div>

          <div class="ins-edit-row">
            <label>
              <span class="muted">开始时刻(s)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                class="field-input"
                :value="(selectedStep.startTick / 10).toFixed(1)"
                @change="
                  store.updateStep(selectedStep.id, {
                    startTick: Math.max(0, Math.round(Number(($event.target as HTMLInputElement).value) * 10)),
                  })
                "
              />
            </label>
            <label>
              <span class="muted">自定义耗时(s)</span>
              <input
                type="number"
                step="0.1"
                min="0.2"
                class="field-input"
                :value="(selectedEvent.durationTicks / 10).toFixed(1)"
                @change="
                  store.updateStep(selectedStep.id, {
                    durationTicksOverride: Math.max(2, Math.round(Number(($event.target as HTMLInputElement).value) * 10)),
                  })
                "
              />
            </label>
          </div>

          <div class="stat-grid">
            <div class="stat-tile">
              <span>动作期望伤害</span>
              <strong style="color: var(--accent)">{{ selectedEvent.damage.toLocaleString() }}</strong>
            </div>
            <div class="stat-tile">
              <span>暴击 / 非暴击</span>
              <strong>
                {{ selectedEvent.breakdown.critDamage.toLocaleString() }} /
                {{ selectedEvent.breakdown.nonCritDamage.toLocaleString() }}
              </strong>
            </div>
            <div class="stat-tile">
              <span>防御承伤比</span>
              <strong>{{ (selectedEvent.breakdown.defenseRatio * 100).toFixed(2) }}%</strong>
            </div>
            <div class="stat-tile">
              <span>有效倍率</span>
              <strong>{{ (selectedEvent.breakdown.effectiveScale * 100).toFixed(1) }}%</strong>
            </div>
            <div class="stat-tile">
              <span>通用池 × 元素池</span>
              <strong>
                {{ selectedEvent.breakdown.generalDmgMult.toFixed(2) }}× ·
                {{ selectedEvent.breakdown.elemDmgMult.toFixed(2) }}×
              </strong>
            </div>
            <div class="stat-tile">
              <span>抗性净区 × 终伤</span>
              <strong>
                {{ selectedEvent.breakdown.resNetMult.toFixed(2) }}× ·
                {{ selectedEvent.breakdown.stage3FinalMult.toFixed(3) }}×
              </strong>
            </div>
          </div>

          <div v-if="selectedEvent.triggeredResonance" class="res-trigger-box">
            ⚡ 触发 5 级谐振「{{ selectedEvent.triggeredResonance.effectName }}」：+{{
              selectedEvent.triggeredResonance.damage.toLocaleString()
            }}
          </div>

          <div class="ins-meta muted">
            <div>反应釜：{{ selectedEvent.reactorBefore }} → {{ selectedEvent.reactorAfter }}</div>
            <div>绝技条：{{ selectedEvent.ultBefore }} → {{ selectedEvent.ultAfter }}</div>
            <div>敌人破韧：{{ selectedEvent.stunBefore }} → {{ selectedEvent.stunAfter }}</div>
            <div v-if="selectedEvent.matchedRuleLabel">策略来源：{{ selectedEvent.matchedRuleLabel }}</div>
          </div>

          <div v-if="selectedEvent.activeBuffs.length">
            <div class="muted" style="font-weight: 600; margin-bottom: 4px">命中瞬间生效 Buff</div>
            <div style="display: flex; flex-wrap: wrap; gap: 4px">
              <span v-for="b in selectedEvent.activeBuffs" :key="`${b.id}_${b.sourceSlot}`" class="pill pill-success">
                {{ b.name }}（{{ b.summary }}）
              </span>
            </div>
          </div>
        </div>
        <div v-else class="muted">点击时间轴上的任意动作块查看四层乘区与资源变化。</div>
      </aside>
    </div>

    <!-- Floating NTE-style Buff Line Hover Tooltip -->
    <div
      v-if="hoveredBuff"
      class="buff-float-tooltip"
      :style="{ left: `${hoveredBuff.x + 12}px`, top: `${hoveredBuff.y + 14}px` }"
    >
      <div class="buff-tt-head">
        <span class="buff-tt-dot" :style="{ background: hoveredBuff.span.color }" />
        <strong>{{ hoveredBuff.span.name }}</strong>
      </div>
      <div class="buff-tt-row">效果：{{ hoveredBuff.span.summary }}</div>
      <div class="buff-tt-row muted">
        来源：{{ hoveredBuff.span.sourceName }} · 范围：{{ hoveredBuff.span.targetSlot === 'team' ? '全队' : '自身' }}
      </div>
      <div class="buff-tt-row muted">
        持续：{{ (hoveredBuff.span.startTick / 10).toFixed(1) }}s ～ {{ (hoveredBuff.span.endTick / 10).toFixed(1) }}s（{{ ((hoveredBuff.span.endTick - hoveredBuff.span.startTick) / 10).toFixed(1) }}s）
      </div>
    </div>

    <!-- Smart Strategy Modal (Top Action Button) -->
    <StrategyModal />

    <!-- Keyboard Shortcuts Cheat-Sheet Modal -->
    <div v-if="showShortcutModal" class="modal-backdrop" @click.self="showShortcutModal = false">
      <div class="modal-panel" style="max-width: 520px">
        <div class="card-title">
          <span>排轴快捷键与拖拽操作说明</span>
          <button type="button" class="btn btn-sm" @click="showShortcutModal = false">关闭</button>
        </div>
        <table class="data-table">
          <tbody>
            <tr><td><strong>鼠标拖拽动作块</strong></td><td>沿时间轴水平移动动作起始时刻（0.1s 对齐）</td></tr>
            <tr><td><strong>← / →</strong>（+ Shift）</td><td>移动时间游标 ±0.1s（按住 Shift ±0.5s）</td></tr>
            <tr><td><strong>Q / E</strong>（+ Shift）</td><td>微调选中动作时刻 ±0.1s（按住 Shift ±0.5s）</td></tr>
            <tr><td><strong>W / A / S / D</strong></td><td>跨轨道 / 按时间快速切换选中的动作块</td></tr>
            <tr><td><strong>1 / 2 / 3 / 4</strong></td><td>切换左侧动作库目标角色</td></tr>
            <tr><td><strong>Delete / Backspace</strong></td><td>删除当前选中的动作</td></tr>
            <tr><td><strong>Ctrl / Cmd + Backspace</strong></td><td>前移紧缩（消除时间轴空隙）</td></tr>
            <tr><td><strong>Ctrl / Cmd + C / V</strong></td><td>复制 / 在当前游标处粘贴选中动作</td></tr>
            <tr><td><strong>Ctrl / Cmd + Z / Y</strong></td><td>撤销 / 重做排轴操作</td></tr>
            <tr><td><strong>?</strong></td><td>打开 / 关闭本快捷键面板</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.timeline-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* Combat-faithful HUD */
.hud-combat {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-top: 3px solid var(--accent);
}
.boss-hud-stage {
  display: grid;
  grid-template-columns: 1fr minmax(360px, 1.8fr) 1fr;
  gap: 12px;
  align-items: center;
}
@media (max-width: 1100px) {
  .boss-hud-stage {
    grid-template-columns: 1fr;
  }
}
.boss-hud-left {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.timer-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  width: fit-content;
  font-size: 12px;
}
.hud-quick-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
.boss-hud-right {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}

/* Centered Boss Bar */
.boss-bar-center {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-strong);
}
.boss-bar-center.stunned {
  border-color: var(--gold);
  box-shadow: 0 0 0 2px rgba(217, 119, 6, 0.22);
}
.boss-title-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
}
.boss-ornament {
  font-size: 10px;
  color: var(--gold);
}
.boss-hp-frame {
  position: relative;
  height: 16px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.14);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
}
.boss-hp-fill {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, #b91c1c, #dc2626 65%, #ef4444);
  opacity: 0.85;
}
.boss-hp-label {
  position: relative;
  z-index: 2;
  display: block;
  text-align: center;
  font-size: 10px;
  line-height: 15px;
  color: #fff;
  font-weight: 600;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
}
.boss-stun-track {
  position: relative;
  height: 15px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.16);
  overflow: hidden;
}
.boss-stun-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, #d97706, #f59e0b);
  transition: width 0.15s ease;
}
.boss-stun-fill.stunned {
  background: linear-gradient(90deg, #f59e0b, #fbbf24);
}
.boss-stun-text {
  position: relative;
  z-index: 2;
  display: block;
  text-align: center;
  font-size: 10px;
  line-height: 15px;
  font-weight: 700;
  color: var(--text-primary);
}
.boss-sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
  flex-wrap: wrap;
}
.boss-res-icons {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.res-icon-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 10px;
}
.res-elem-img {
  width: 15px;
  height: 15px;
  object-fit: contain;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.8);
  padding: 1px;
}
.res-mini-bar {
  width: 34px;
  height: 5px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}
.res-mini-fill {
  height: 100%;
  background: var(--accent);
}
.res-val {
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
.boss-mult-badges {
  display: flex;
  gap: 5px;
}
.mult-tag {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
}
.mult-stun {
  background: rgba(217, 119, 6, 0.18);
  color: #b45309;
}
.mult-phase {
  background: var(--accent-soft);
  color: var(--accent);
}

/* 4-Char Squad Status Strip */
.squad-status-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 960px) {
  .squad-status-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.squad-status-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}
.squad-status-card.foreground {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
  background: var(--accent-soft);
}
.squad-status-card.selected {
  outline: 2px solid var(--border-strong);
}
.sq-av-wrap {
  position: relative;
  flex-shrink: 0;
}
.sq-avatar {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid var(--border-strong);
}
.sq-key {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  background: var(--text-primary);
  color: var(--bg-surface);
  font-size: 9px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.sq-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sq-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 12px;
}
.sq-icons {
  display: flex;
  align-items: center;
  gap: 3px;
}
.sq-mini-icon {
  width: 15px;
  height: 15px;
  object-fit: contain;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.78);
  padding: 1px;
}
.sq-gauge-row {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
}
.sq-gauge-lbl {
  width: 34px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
}
.sq-gauge-num {
  width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

/* Team Reactor Bar directly below the 4 Characters */
.reactor-bar-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}
.reactor-pips-box {
  display: flex;
  align-items: center;
  gap: 8px;
}
.reactor-title {
  font-size: 12px;
  font-weight: 700;
}
.pip-row {
  display: flex;
  align-items: center;
  gap: 5px;
}
.reactor-pip {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  border: 1px solid var(--border-strong);
  color: var(--text-muted);
  background: var(--bg-surface);
}
.reactor-pip.lit {
  background: linear-gradient(135deg, #2563eb, #06b6d4);
  border-color: #0284c7;
  color: #fff;
  box-shadow: 0 0 8px rgba(6, 182, 212, 0.45);
}
.reactor-track-wrap {
  flex: 1;
  min-width: 180px;
}
.reactor-track {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.14);
  overflow: hidden;
}
.reactor-fill {
  height: 100%;
  background: linear-gradient(90deg, #2563eb, #06b6d4);
  transition: width 0.15s ease;
}
.reactor-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--bg-surface);
  opacity: 0.85;
}
.reactor-numbers {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.stamina-chip {
  margin-left: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
  color: var(--text-secondary);
}
.hud-buff-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px dashed var(--border-subtle);
  font-size: 12px;
}

/* Main 3-Column Editor */
.timeline-workspace {
  display: grid;
  grid-template-columns: 295px minmax(0, 1fr) 295px;
  gap: 14px;
  align-items: start;
}
@media (max-width: 1280px) {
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
.char-tab-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}
.char-tab-btn.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  font-weight: 700;
}
.tab-av {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  object-fit: cover;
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
  gap: 7px;
  max-height: 490px;
  overflow-y: auto;
}
.action-btn {
  width: 100%;
  text-align: left;
  padding: 7px 9px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-primary);
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.action-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.action-btn.followup {
  border-color: var(--gold);
  background: rgba(217, 119, 6, 0.08);
}
.action-btn.locked {
  opacity: 0.52;
  cursor: not-allowed;
}
.action-btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.action-icon-wrap {
  width: 32px;
  height: 32px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}
.action-icon {
  width: 28px;
  height: 28px;
  object-fit: contain;
}
.action-icon-fallback {
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}
.action-btn-body {
  flex: 1;
  min-width: 0;
}
.action-btn-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}
.keycap {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-strong);
  color: var(--text-secondary);
}
.action-btn-meta {
  display: flex;
  gap: 7px;
  margin-top: 3px;
  font-size: 11px;
}
.lock-reason {
  margin-top: 3px;
  font-size: 11px;
  color: var(--danger);
}

/* Tracks & NTE-style Buff Lines */
.toolbar {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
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
  font-size: 12px;
}
.tracks-scroll {
  overflow-x: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--bg-subtle);
}
.tracks-canvas {
  min-width: 100%;
}
.ruler-row,
.track-row {
  display: flex;
  border-bottom: 1px solid var(--border-subtle);
}
.track-row:last-child {
  border-bottom: none;
}
.track-label {
  width: 136px;
  flex-shrink: 0;
  padding: 8px;
  display: flex;
  align-items: center;
  gap: 7px;
  background: var(--bg-surface);
  border-right: 1px solid var(--border-subtle);
  font-size: 12px;
  cursor: pointer;
}
.track-avatar {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  object-fit: cover;
}
.track-elem-icon {
  width: 14px;
  height: 14px;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.78);
  padding: 1px;
}
.track-char-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.ruler-area {
  position: relative;
  flex: 1;
  height: 28px;
  cursor: pointer;
}
.ruler-mark {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1px dashed var(--border-strong);
  padding-left: 4px;
  font-size: 10px;
  line-height: 28px;
  color: var(--text-muted);
  pointer-events: none;
}
.track-lane {
  position: relative;
  flex: 1;
  cursor: pointer;
}

/* NTE-style Buff Line (.shaft-buff-trigger-line aesthetic) */
.sp-buff-line {
  position: absolute;
  z-index: 6;
  height: 10px;
  border-radius: 999px;
  cursor: help;
  background:
    radial-gradient(circle, var(--buff-color) 0 3px, transparent 3.5px) left 1px center / 8px 8px no-repeat,
    radial-gradient(circle, var(--buff-color) 0 3px, transparent 3.5px) right 1px center / 8px 8px no-repeat;
  transition: filter 0.12s ease;
}
.sp-buff-line::before {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  top: 4px;
  height: 2px;
  border-radius: 999px;
  background: var(--buff-color);
  opacity: 0.85;
  box-shadow: 0 0 6px var(--buff-color);
}
.sp-buff-line:hover {
  z-index: 25;
  filter: brightness(1.2);
}

.action-bar {
  position: absolute;
  height: 36px;
  border-radius: 7px;
  border: 1px solid rgba(0, 0, 0, 0.14);
  padding: 0 6px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  cursor: grab;
  overflow: hidden;
  white-space: nowrap;
  z-index: 8;
  user-select: none;
}
.action-bar:active,
.action-bar.dragging {
  cursor: grabbing;
  opacity: 0.88;
  z-index: 20;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
}
.action-bar.selected {
  outline: 2px solid var(--text-primary);
  z-index: 12;
}
.action-bar.stunnedHit {
  box-shadow: 0 0 0 2px var(--gold);
}
.bar-skill-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  flex-shrink: 0;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.28);
}
.bar-BasicAttack { background: #3b6ca8; }
.bar-ChargeAttack { background: #5a54b5; }
.bar-SelfSkill { background: #0f8a6c; }
.bar-ChainSkill { background: #d47a1f; }
.bar-Ultimate { background: #c53445; }
.bar-Execution { background: #a86b08; }
.bar-AssistantAttack { background: #6b7280; }
.bar-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar-res-dot {
  font-size: 11px;
  margin-left: auto;
}
.cursor-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: #e11d48;
  pointer-events: none;
  z-index: 15;
}

/* Floating Buff Tooltip */
.buff-float-tooltip {
  position: fixed;
  z-index: 120;
  pointer-events: none;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 8px 10px;
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.24);
  font-size: 12px;
  max-width: 260px;
}
.buff-tt-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}
.buff-tt-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}
.buff-tt-row {
  font-size: 11px;
  line-height: 1.45;
}

.warn-box {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(209, 59, 59, 0.08);
  border: 1px solid rgba(209, 59, 59, 0.25);
  font-size: 12px;
}
.warn-box ul {
  margin: 6px 0 0 18px;
  padding: 0;
}
.saved-box {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}
.saved-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.saved-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--bg-subtle);
  font-size: 12px;
}
.inspector-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ins-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ins-edit-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.ins-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.res-trigger-box {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(183, 121, 31, 0.14);
  color: var(--gold);
  font-weight: 600;
  font-size: 12px;
}
</style>
