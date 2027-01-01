import { computed, ref, shallowRef, watch } from 'vue'
import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CHARGE_SEGMENT_MAP,
  CHARGE_SEGMENTS_BY_ACTION,
  CHARACTERS,
  CHARACTER_MAP,
  CYNTHIA_CANDY_BOMB,
  CYNTHIA_CANDY_HOLD,
  cynthiaCandyBombActionId,
  ENEMY_MAP,
  alignCoaxialSwitches,
  analyzeRotationUltimateEfficiency,
  buildVisualTimeline,
  calculationTickFromVisual,
  clearUnsupportedRevelation,
  computeTeamStats,
  createDefaultTeam,
  findCycleStartAction,
  getDefaultEnemy,
  getActionExitTicks,
  getEffectiveDurationTicks,
  isDetachFollowUp,
  getComboActionDurationTicks,
  getFiniteEnemyHp,
  getHudStateAtTick,
  MOTIVE_MAP,
  moveSelectedStepEarlier,
  normalizeRotationSteps,
  pickBestMotiveForProfession,
  prepareInsertionTick,
  rankLoadoutForSlot,
  reanchorCycleStart,
  replayRotation,
  rotationSettingsForObjective,
  summarizeRotation,
  SWITCH_CHARACTER_ACTION_ID,
  configForRotation,
  simulateTimeline,
  mergeChargeSteps,
  toVisualRotationSteps,
} from '@sp-lab/engine'
import type {
  CatalystOptimizationRequest,
  CatalystRecommendation,
  CharacterLoadoutRankingResult,
  OptimizerRequest,
  OptimizerCandidate,
  OptimizerIdleReplacement,
  OptimizerProgress,
  OptimizerResult,
  OptimizerStandings,
  RotationStep,
  RotationImprovementCandidate,
  RotationStatistics,
  RotationSearchMode,
  RotationSearchPolicy,
  RotationEditorObjective,
  RotationObjective,
  RotationSettings,
  TimelineOptimizationRequest,
  TeamMemberBuild,
  TimelineResult,
} from '@sp-lab/engine'
import { storage, type SavedRotationPlan } from '../storage/storageAdapter'
import { callWorker } from '../workers/engineClient'
import type { PlazaRotationItem } from '../storage/plazaAdapter'
import { usePlayerBoxStore } from './usePlayerBoxStore'
import { activePage, setTheme, settingsOpen, theme, workspaceStorageKey, type NavPage } from './workspaceNavigation'

const {
  activeBox, activeBoxId, boxes, detectiveGender, hiddenDetectiveId, formulaConfig, optimizerOptions, optimizerRunning,
  initializePlayerBoxes, migrateBoxesDetective, persistActiveBox,
} = usePlayerBoxStore()
const authorSignatureKey = 'sp-lab-author-signature'

function loadAuthorSignature(): string {
  try {
    return (localStorage.getItem(authorSignatureKey) ?? '').trim().slice(0, 24)
  } catch {
    return ''
  }
}

const authorSignature = ref(loadAuthorSignature())
watch(authorSignature, (signature) => {
  try {
    if (signature) localStorage.setItem(authorSignatureKey, signature)
    else localStorage.removeItem(authorSignatureKey)
  } catch {
    // The signature remains available in this session.
  }
}, { flush: 'sync' })

const strategyModalOpen = ref(false)
const activePlanId = ref<string | null>(null)
let workspaceVersion = 0
const planTitle = ref('')
const planNote = ref('')
const clipboardSteps = ref<RotationStep[]>([])

const team = ref<TeamMemberBuild[]>(createDefaultTeam())
const initialForegroundSlot = computed(() => team.value.find(({ characterId }) => characterId)?.slot)
interface RotationRow {
  slot: number
  entries: { index: number; step: RotationStep }[]
  cycleStartTick?: number
  selectedId?: string
}
interface TeamHistoryEntry {
  teamJson: string
  slotMap?: Map<number, number>
  row?: RotationRow
}

const teamUndoStack = ref<TeamHistoryEntry[]>([])
const teamRedoStack = ref<TeamHistoryEntry[]>([])
let lastCommittedTeamJson = JSON.stringify(team.value)
let teamHistoryTimer: ReturnType<typeof setTimeout> | undefined

function recordTeamEdit(entry: TeamHistoryEntry) {
  teamUndoStack.value.push(entry)
  if (teamUndoStack.value.length > 50) teamUndoStack.value.shift()
  teamRedoStack.value = []
}

function commitPendingTeamEdit() {
  clearTimeout(teamHistoryTimer)
  teamHistoryTimer = undefined
  const currentJson = JSON.stringify(team.value)
  if (currentJson === lastCommittedTeamJson) return
  recordTeamEdit({ teamJson: lastCommittedTeamJson })
  lastCommittedTeamJson = currentJson
}

watch(
  team,
  () => {
    clearTimeout(teamHistoryTimer)
    if (JSON.stringify(team.value) !== lastCommittedTeamJson) {
      teamHistoryTimer = setTimeout(commitPendingTeamEdit, 180)
    }
  },
  { deep: true },
)

const enemyId = ref(getDefaultEnemy().id)

const steps = ref<RotationStep[]>([])
const rotationSettings = ref<RotationSettings>(rotationSettingsForObjective('repeatable'))
const canKillEnemy = computed(() => getFiniteEnemyHp(ENEMY_MAP.get(enemyId.value) ?? getDefaultEnemy()) !== undefined)
function setRotationObjective(objective: RotationObjective, assist = rotationSettings.value.offensiveAssist) {
  rotationSettings.value = rotationSettingsForObjective(objective === 'kill' && canKillEnemy.value ? 'kill' : 'repeatable')
  if (assist) rotationSettings.value.offensiveAssist = true
}
const rotationObjective = computed<RotationObjective>({
  get: () => canKillEnemy.value && rotationSettings.value.stopAtKill ? 'kill' : 'repeatable',
  set: setRotationObjective,
})
watch(canKillEnemy, (canKill) => {
  if (!canKill && rotationSettings.value.stopAtKill) setRotationObjective('repeatable')
})
interface RotationUndoSnapshot {
  steps: RotationStep[]
  settings: RotationSettings
  team?: TeamMemberBuild[]
}
const undoStack = ref<RotationUndoSnapshot[]>([])
const redoStack = ref<RotationUndoSnapshot[]>([])
const cursorTick = ref<number>(0)
const selectedStepId = ref<string | null>(null)
let workspaceRankingInventory: OptimizerCandidate['rankingInventory']
let workspaceReady = false

function availableSteps(steps: RotationStep[]): RotationStep[] {
  return steps.filter(({ actionId }) => ACTION_MAP.has(actionId))
}

function editorActionId(actionId: string): string {
  return actionId === CYNTHIA_CANDY_BOMB ? cynthiaCandyBombActionId(CYNTHIA_CANDY_HOLD.default) : actionId
}

function prepareLoadedSteps(imported: RotationStep[]) {
  const config = formulaConfig.value
  const visual = toVisualRotationSteps(mergeChargeSteps(availableSteps(imported)), config)
  return { ...alignCoaxialSwitches(visual, config, initialForegroundSlot.value), visual }
}

function loadRotationSteps(imported: RotationStep[], settings?: RotationSettings) {
  const { steps: aligned, visual } = prepareLoadedSteps(imported)
  steps.value = aligned
  rotationSettings.value = reanchorCycleStart({ mode: 'repeatable', ...settings }, visual, aligned)
}

function persistWorkspace() {
  if (!workspaceReady) return
  try {
    localStorage.setItem(workspaceStorageKey, JSON.stringify({
      planId: activePlanId.value, title: planTitle.value, note: planNote.value, enemyId: enemyId.value,
      team: team.value, steps: steps.value, rotationSettings: rotationSettings.value, cursor: cursorTick.value, selected: selectedStepId.value,
      previewNames: team.value.flatMap(({ characterId }) => {
        const character = CHARACTER_MAP.get(characterId ?? '')
        return character ? [character.name] : []
      }),
      rankingInventory: workspaceRankingInventory,
    }))
  } catch {
    // The workspace remains available for the current session.
  }
}
watch([activePlanId, planTitle, planNote, enemyId, team, steps, rotationSettings, cursorTick, selectedStepId],
  persistWorkspace, { deep: true, flush: 'post' })

function restoreWorkspace() {
  try {
    const saved = JSON.parse(localStorage.getItem(workspaceStorageKey) ?? 'null')
    if (!saved || !Array.isArray(saved.team) || !Array.isArray(saved.steps) || !ENEMY_MAP.has(saved.enemyId)) return
    const rankingInventory = saved.rankingInventory
    if (typeof rankingInventory?.boxId === 'string') {
      workspaceRankingInventory = { boxId: rankingInventory.boxId }
    }
    activePlanId.value = savedPlans.value.some(({ id }) => id === saved.planId) ? saved.planId : null
    planTitle.value = typeof saved.title === 'string' ? saved.title : ''
    planNote.value = typeof saved.note === 'string' ? saved.note : ''
    enemyId.value = saved.enemyId
    team.value = saved.team.map(clearUnsupportedRevelation)
    lastCommittedTeamJson = JSON.stringify(team.value)
    loadRotationSteps(saved.steps, saved.rotationSettings)
    selectedStepId.value = steps.value.find(({ id }) => id === saved.selected)?.id ?? steps.value[0]?.id ?? null
    const cursorWasAtSelection = saved.steps.find((step: RotationStep) => step.id === saved.selected)?.startTick === saved.cursor
    cursorTick.value = cursorWasAtSelection ? steps.value.find(({ id }) => id === saved.selected)?.startTick ?? 0
      : Number.isFinite(saved.cursor) ? Math.max(0, saved.cursor) : 0
  } catch {
    // A fresh workspace starts with no rotation.
  }
}

interface ComparisonSnapshot {
  savedAt: number
  statistics: RotationStatistics
}

const comparisonStorageKey = 'sp-lab-rotation-comparison-v1'
const baselineSnapshot = ref<ComparisonSnapshot | null>(null)
try {
  const saved = JSON.parse(localStorage.getItem(comparisonStorageKey) ?? 'null') as ComparisonSnapshot | null
  if (saved && Number.isFinite(saved.savedAt) && Array.isArray(saved.statistics?.members)) {
    baselineSnapshot.value = saved
  }
} catch {
  // The comparison can still be used in memory.
}
const ignoreStunWindowForEfficiency = ref(true)

// Strategy state
const strategyResults = ref<ReturnType<typeof import('../../../../packages/engine/src/optimizer').optimizeTimeline> | null>(null)
const strategyRunning = ref<boolean>(false)
let strategyVersion = 0
watch([team, steps, formulaConfig, enemyId, rotationSettings], () => {
  strategyResults.value = null
  strategyVersion += 1
}, { deep: true, flush: 'sync' })

// Local Player Box & Optimizer state
const savedPlans = ref<SavedRotationPlan[]>([])
const optimizerProgress = ref<OptimizerProgress | null>(null)
const optimizerError = ref('')
const optimizerResult = ref<OptimizerResult | null>(null)
const optimizerStandings = shallowRef<OptimizerStandings | null>(null)
let simulationVersion = 0
watch([enemyId, rotationObjective, formulaConfig, activeBox, optimizerOptions], () => {
  optimizerResult.value = null
  optimizerStandings.value = null
  optimizerError.value = ''
  simulationVersion += 1
}, { deep: true, flush: 'sync' })

const initialized = ref(false)

export function useLabStore() {
  const enemy = computed(() => ENEMY_MAP.get(enemyId.value) ?? getDefaultEnemy())

  const teamStats = computed(() => computeTeamStats(team.value, enemy.value, { withStatSources: true }))

  const timelineResult = computed<TimelineResult>(() =>
    replayRotation(team.value, steps.value, enemy.value,
      activePage.value === 'timeline' ? { ...formulaConfig.value, captureActionDetails: true } : formulaConfig.value,
      0, rotationSettings.value),
  )
  const rotationStatistics = computed(() => {
    const timeline = timelineResult.value
    const efficiencies = analyzeRotationUltimateEfficiency(team.value, steps.value, enemy.value,
      formulaConfig.value, 0, rotationSettings.value, timeline)
    return summarizeRotation(team.value, timeline, efficiencies)
  })

  function setComparisonSnapshot(snapshot: ComparisonSnapshot | null) {
    baselineSnapshot.value = snapshot
    try {
      if (snapshot) localStorage.setItem(comparisonStorageKey, JSON.stringify(snapshot))
      else localStorage.removeItem(comparisonStorageKey)
    } catch {
      // The current in-memory snapshot remains available.
    }
  }

  function saveComparisonSnapshot() {
    setComparisonSnapshot({ savedAt: Date.now(), statistics: rotationStatistics.value })
  }

  function clearComparisonSnapshot() {
    setComparisonSnapshot(null)
  }

  const cursorHud = computed(() => getHudStateAtTick(timelineResult.value,
    calculationTickFromVisual(cursorTick.value, timelineResult.value.timeStopIntervals), cursorTick.value))

  const activeDetectiveId = computed(() => (detectiveGender.value === 'male' ? '1002' : '1001'))
  const visibleCharacters = computed(() => CHARACTERS.filter((c) => c.id !== hiddenDetectiveId.value))

  function remapDetectiveActionId(actionId: string, oldCharId: string, newCharId: string): string {
    const segment = CHARGE_SEGMENT_MAP.get(actionId)
    const oldAct = segment?.source ?? ACTION_MAP.get(actionId)
    if (!oldAct || oldAct.characterId !== oldCharId) return actionId
    const targetActs = ACTIONS_BY_CHAR.get(newCharId) ?? []
    const matched =
      targetActs.find((a) => a.skillType === oldAct.skillType && a.name === oldAct.name) ??
      targetActs.find((a) => a.skillType === oldAct.skillType && a.shortName === oldAct.shortName) ??
      targetActs.find((a) => a.skillType === oldAct.skillType)
    if (!matched) return actionId
    return segment ? CHARGE_SEGMENTS_BY_ACTION.get(matched.id)?.[segment.index]?.action.id ?? actionId : matched.id
  }

  async function setDetectiveGender(next: 'female' | 'male') {
    const oldId = next === 'male' ? '1001' : '1002'
    const newId = next === 'male' ? '1002' : '1001'
    detectiveGender.value = next
    try {
      localStorage.setItem('sp-lab-detective-gender', next)
    } catch {
      // ignore
    }
    // Migrate current team
    for (const m of team.value) {
      if (m.characterId === oldId) {
        m.characterId = newId
      }
    }
    // Migrate current rotation steps
    if (steps.value.some((s) => ACTION_MAP.get(s.actionId)?.characterId === oldId)) {
      steps.value = steps.value.map((s) => ({
        ...s,
        actionId: remapDetectiveActionId(s.actionId, oldId, newId),
      }))
    }
    await initializePlayerBoxes()
    await migrateBoxesDetective(oldId, newId)
    // Migrate optimizer locked/banned lists
    optimizerOptions.lockedCharacterIds = optimizerOptions.lockedCharacterIds.map((id) =>
      id === oldId ? newId : id,
    )
    optimizerOptions.bannedCharacterIds = optimizerOptions.bannedCharacterIds.map((id) =>
      id === oldId ? newId : id,
    )
  }

  function snapshotRotation(includeTeam = false): RotationUndoSnapshot {
    return {
      steps: JSON.parse(JSON.stringify(steps.value)) as RotationStep[],
      settings: JSON.parse(JSON.stringify(rotationSettings.value)) as RotationSettings,
      ...(includeTeam && { team: JSON.parse(JSON.stringify(team.value)) as TeamMemberBuild[] }),
    }
  }

  function pushUndo(includeTeam = false) {
    undoStack.value.push(snapshotRotation(includeTeam))
    if (undoStack.value.length > 40) undoStack.value.shift()
    redoStack.value = []
  }

  const editorRotationObjective = computed<RotationEditorObjective>({
    get: () => rotationSettings.value.mode === 'opening_cycle' ? 'opening_cycle' : rotationObjective.value,
    set: (objective) => {
      if (objective === editorRotationObjective.value) return
      pushUndo()
      if (objective === 'opening_cycle') {
        rotationSettings.value = { mode: 'opening_cycle', offensiveAssist: rotationSettings.value.offensiveAssist }
      } else setRotationObjective(objective)
    },
  })

  function setCycleStartTick(tick?: number) {
    if (rotationSettings.value.mode !== 'opening_cycle' || tick === rotationSettings.value.cycleStartTick) return
    if (tick !== undefined && !steps.value.some((step) => step.startTick === tick && step.actionId !== SWITCH_CHARACTER_ACTION_ID)) return
    pushUndo()
    rotationSettings.value = { ...rotationSettings.value, cycleStartTick: tick }
  }

  function applyEditedSteps(next: RotationStep[]) {
    rotationSettings.value = reanchorCycleStart(rotationSettings.value, steps.value, next)
    steps.value = next
  }

  function undo() {
    const prev = undoStack.value.pop()
    if (!prev) return
    redoStack.value.push(snapshotRotation(Boolean(prev.team)))
    if (prev.team) team.value = prev.team
    steps.value = prev.steps
    rotationSettings.value = prev.settings
  }

  function redo() {
    const next = redoStack.value.pop()
    if (!next) return
    undoStack.value.push(snapshotRotation(Boolean(next.team)))
    if (next.team) team.value = next.team
    steps.value = next.steps
    rotationSettings.value = next.settings
  }

  function updateLineupHistory(update: (snapshot: RotationUndoSnapshot) => void) {
    // Each team snapshot marks the boundary of the current lineup's timeline history.
    for (const history of [undoStack.value, redoStack.value]) {
      for (let index = history.length - 1; index >= 0; index--) {
        const snapshot = history[index]
        if (snapshot.team) break
        update(snapshot)
      }
    }
  }

  function remapRotationSlots(slotMap: Map<number, number>) {
    const remap = (entries: RotationStep[]) => entries.map((step) => {
      const slot = slotMap.get(step.slot)
      return slot === undefined || slot === step.slot ? step : { ...step, slot }
    })
    steps.value = remap(steps.value)
    clipboardSteps.value = remap(clipboardSteps.value)
    updateLineupHistory((snapshot) => { snapshot.steps = remap(snapshot.steps) })
  }

  function captureRow(slot: number): RotationRow {
    const entries = steps.value.flatMap((step, index) => step.slot === slot ? [{ index, step }] : [])
    const cycleStart = findCycleStartAction(steps.value, rotationSettings.value.cycleStartTick)
    return {
      slot, entries,
      cycleStartTick: cycleStart?.slot === slot ? cycleStart.startTick : undefined,
      selectedId: entries.find(({ step }) => step.id === selectedStepId.value)?.step.id,
    }
  }

  // Team undo owns this row. Timeline undo must never put the outgoing character's actions back.
  function replaceRow(row: RotationRow) {
    const withoutRow = (step: RotationStep) => step.slot !== row.slot
    const replace = (before: RotationStep[]) => {
      const next = before.filter(withoutRow)
      // Retain input order for simultaneous actions, even after edits to other rows.
      for (const { index, step } of row.entries) next.splice(index, 0, step)
      return row.entries.length ? next.sort((a, b) => a.startTick - b.startTick) : next
    }
    applyEditedSteps(replace(steps.value))
    if (row.cycleStartTick !== undefined && rotationSettings.value.mode === 'opening_cycle' &&
        rotationSettings.value.cycleStartTick === undefined) {
      rotationSettings.value.cycleStartTick = row.cycleStartTick
    }
    if (!steps.value.some(({ id }) => id === selectedStepId.value)) selectedStepId.value = row.selectedId ?? null
    clipboardSteps.value = clipboardSteps.value.filter(withoutRow)
    updateLineupHistory((snapshot) => {
      const next = replace(snapshot.steps)
      snapshot.settings = reanchorCycleStart(snapshot.settings, snapshot.steps, next)
      snapshot.steps = next
    })
  }

  function replaceTeamCharacter(slot: number, nextId: string | null) {
    const member = team.value[slot]
    if (!member || member.characterId === nextId) return
    const character = nextId && CHARACTER_MAP.get(nextId)
    if (nextId && !character) return
    commitPendingTeamEdit()
    recordTeamEdit({ teamJson: lastCommittedTeamJson, row: captureRow(slot) })
    member.characterId = nextId
    if (character) {
      delete member.talentLevels
      delete member.talentNodeIds
      delete member.breakStage
      if (MOTIVE_MAP.get(member.motiveId ?? '')?.profession !== character.profession) {
        member.motiveId = pickBestMotiveForProfession(character.profession)?.id ?? null
        delete member.motiveBreakStage
      }
    }
    lastCommittedTeamJson = JSON.stringify(team.value)
    replaceRow({ slot, entries: [] })
  }

  function reorderTeamMember(fromSlot: number, toSlot: number): boolean {
    const ordered = [...team.value]
    const from = ordered.findIndex(({ slot }) => slot === fromSlot)
    const to = ordered.findIndex(({ slot }) => slot === toSlot)
    if (from < 0 || to < 0 || from === to) return false
    commitPendingTeamEdit()
    const [member] = ordered.splice(from, 1)
    ordered.splice(to, 0, member)
    const slotMap = new Map(ordered.map(({ slot }, index) => [slot, index]))
    recordTeamEdit({ teamJson: lastCommittedTeamJson, slotMap: invertSlotMap(slotMap) })
    team.value = ordered.map((build, slot) => ({ ...build, slot }))
    lastCommittedTeamJson = JSON.stringify(team.value)
    remapRotationSlots(slotMap)
    return true
  }

  function invertSlotMap(slotMap: Map<number, number>) {
    return new Map(Array.from(slotMap, ([from, to]) => [to, from]))
  }

  function restoreTeamEdit(entry: TeamHistoryEntry, destination: TeamHistoryEntry[]) {
    destination.push({
      teamJson: lastCommittedTeamJson,
      slotMap: entry.slotMap && invertSlotMap(entry.slotMap),
      row: entry.row && captureRow(entry.row.slot),
    })
    team.value = JSON.parse(entry.teamJson)
    lastCommittedTeamJson = entry.teamJson
    if (entry.slotMap) remapRotationSlots(entry.slotMap)
    if (entry.row) replaceRow(entry.row)
  }

  function undoTeam(): boolean {
    commitPendingTeamEdit()
    const entry = teamUndoStack.value.pop()
    if (!entry) return false
    restoreTeamEdit(entry, teamRedoStack.value)
    return true
  }

  function redoTeam(): boolean {
    commitPendingTeamEdit()
    const entry = teamRedoStack.value.pop()
    if (!entry) return false
    restoreTeamEdit(entry, teamUndoStack.value)
    return true
  }

  function insertActionAtCursor(slot: number, requestedActionId: string, afterUltimateId?: string, interrupt?: { stepId: string; ticks: number }) {
    const actionId = editorActionId(requestedActionId)
    const act = ACTION_MAP.get(actionId)
    if (!act) return
    pushUndo()
    const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const cursor = cursorTick.value
    let existing = interrupt ? steps.value.map((step) => step.id === interrupt.stepId
      ? { ...step, detachAtRelease: undefined, interruptAtTicks: interrupt.ticks }
      : step) : steps.value
    if (act.gunaPractice || act.id === '1505_15051051_BasicAttack') {
      const previous = [...existing].sort((a, b) => b.startTick - a.startTick).find((step) => step.startTick < cursor)
      const window = previous && ACTION_MAP.get(previous.actionId)?.gunaPracticeWindow
      const releaseRoll = act.id === '1505_15051051_BasicAttack' && previous?.actionId === '1505_15051041_BasicAttack'
      if (previous?.slot === slot && (window || releaseRoll)) {
        const offset = cursor - previous.startTick
        const span = buildVisualTimeline(existing, formulaConfig.value).spans.get(previous.id)
        const canShorten = releaseRoll || (act.gunaPractice && window && offset >= window.startTick && offset < window.endTick)
        if (canShorten && span && cursor < span.endTick) {
          existing = existing.map((step) => step.id === previous.id ? { ...step, durationTicksOverride: offset } : step)
        }
      }
    }
    const insertBeforeTail = Boolean(afterUltimateId || interrupt)
    const insertionPrefix = insertBeforeTail
      ? existing.filter((step) => step.id === afterUltimateId || step.startTick < cursor)
      : existing
    const startTick = prepareInsertionTick(insertionPrefix, formulaConfig.value, slot, cursor, actionId, initialForegroundSlot.value)
    const inserted = { id, slot, actionId, startTick, timeBasis: 'display' as const }
    const normalized = normalizeRotationSteps(
      insertBeforeTail
        ? [...insertionPrefix, inserted, ...existing.filter((step) => !insertionPrefix.includes(step))]
        : [...existing, inserted],
      formulaConfig.value,
      [id],
      initialForegroundSlot.value,
      insertBeforeTail,
    )
    applyEditedSteps(normalized)
    selectedStepId.value = id
    cursorTick.value = buildVisualTimeline(normalized, formulaConfig.value).spans.get(id)?.endTick ?? startTick
  }

  function insertComboAtCursor(slot: number, requestedActionIds: string[]) {
    if (!requestedActionIds.length) return
    const actionIds = requestedActionIds.map(editorActionId)
    pushUndo()
    let tick = prepareInsertionTick(steps.value, formulaConfig.value, slot, cursorTick.value, actionIds[0], initialForegroundSlot.value)
    const added: RotationStep[] = []
    for (const [index, actionId] of actionIds.entries()) {
      const act = ACTION_MAP.get(actionId)
      if (!act) continue
      const dur = getComboActionDurationTicks(act, formulaConfig.value, ACTION_MAP.get(actionIds[index + 1]))
      const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      added.push({ id, slot, actionId, startTick: tick, timeBasis: 'display' })
      tick += dur
    }
    const addedIds = added.map((a) => a.id)
    const normalized = normalizeRotationSteps([...steps.value, ...added], formulaConfig.value, addedIds, initialForegroundSlot.value)
    applyEditedSteps(normalized)
    if (added.length) {
      selectedStepId.value = added[added.length - 1].id
      cursorTick.value = buildVisualTimeline(normalized, formulaConfig.value).spans.get(selectedStepId.value)?.endTick ?? tick
    }
  }

  function manualSwitchWarning(slot: number, tick: number): string | undefined {
    if (!team.value[slot]?.characterId) return '该位置没有角色'
    if (steps.value.some((step) => step.startTick === tick && step.slot !== slot)) {
      return '该刻度已有其他角色的输入'
    }
    const marker: RotationStep = { id: 'manual_switch_preview', slot, actionId: SWITCH_CHARACTER_ACTION_ID,
      startTick: tick, timeBasis: 'display' }
    const before = steps.value.filter((step) => step.startTick < tick)
    const sim = simulateTimeline(team.value, [...before, marker], enemy.value,
      configForRotation(formulaConfig.value, rotationSettings.value))
    return sim.events.at(-1)?.warnings[0]
  }

  function insertManualSwitch(slot: number, tick: number) {
    if (manualSwitchWarning(slot, tick) || steps.value.some((step) =>
      step.slot === slot && step.startTick === tick && step.actionId === SWITCH_CHARACTER_ACTION_ID)) return
    pushUndo()
    const marker: RotationStep = { id: `switch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, slot, actionId: SWITCH_CHARACTER_ACTION_ID,
      startTick: tick, timeBasis: 'display' }
    const insertion = steps.value.findIndex((step) => step.startTick >= tick)
    const next = [...steps.value]
    next.splice(insertion < 0 ? next.length : insertion, 0, marker)
    applyEditedSteps(alignCoaxialSwitches(next, formulaConfig.value, initialForegroundSlot.value).steps)
    cursorTick.value = tick
  }

  function deleteSteps(stepIds: readonly string[]) {
    if (!stepIds.length) return
    const removed = new Set(stepIds)
    pushUndo()
    const aligned = alignCoaxialSwitches(steps.value.filter((s) => !removed.has(s.id)), formulaConfig.value, initialForegroundSlot.value)
    applyEditedSteps(aligned.steps)
    if (selectedStepId.value !== null && removed.has(selectedStepId.value)) selectedStepId.value = steps.value[0]?.id ?? null
  }

  function updateStep(stepId: string, patch: Partial<RotationStep>) {
    pushUndo()
    const position = steps.value.findIndex((step) => step.id === stepId)
    const step = steps.value[position]
    const followUpIndex = steps.value.findIndex(({ slot }, index) => index > position && slot === step?.slot)
    const next = steps.value[followUpIndex]
    const action = step && ACTION_MAP.get(step.actionId)
    const updatedStep = step && { ...step, ...patch }
    const updatedExit = updatedStep && (patch.interruptAtTicks ?? (patch.actionId !== undefined && step.detachAtRelease
      ? getActionExitTicks(ACTION_MAP.get(updatedStep.actionId), formulaConfig.value, updatedStep) : undefined))
    const priorEnd = action && step.startTick +
      (getActionExitTicks(action, formulaConfig.value, step) ?? getEffectiveDurationTicks(action, formulaConfig.value, step.durationTicksOverride))
    const followUpStart = step && next?.slot === step.slot && next.startTick === priorEnd &&
      updatedExit !== undefined && isDetachFollowUp(ACTION_MAP.get(next.actionId))
      ? step.startTick + updatedExit : undefined
    applyEditedSteps(normalizeRotationSteps(
      steps.value.map((s, index) => {
        if (s.id === stepId) return { ...s, ...patch }
        if (followUpStart !== undefined && (s.id === next?.id ||
            (index > followUpIndex && s.startTick < followUpStart))) return { ...s, startTick: followUpStart }
        return s
      }),
      formulaConfig.value,
      [stepId],
      initialForegroundSlot.value,
    ))
  }

  function previewStepMove(stepIds: readonly string[], delta: number): RotationStep[] | undefined {
    const selected = new Set(stepIds)
    const moving = steps.value.filter((step) => selected.has(step.id))
    if (!moving.length) return
    const shift = Math.max(Math.round(delta), -Math.min(...moving.map(({ startTick }) => startTick)))
    if (shift === 0) return steps.value
    const translated = steps.value.map((step) => selected.has(step.id) ? { ...step, startTick: step.startTick + shift } : step)
    return normalizeRotationSteps(translated, formulaConfig.value, [...stepIds], initialForegroundSlot.value, moving.length > 1)
  }

  function moveSelectedSteps(stepIds: readonly string[], delta: number, anchorId = stepIds[0]): boolean {
    const moved = previewStepMove(stepIds, delta)
    if (!moved) return false
    if (moved === steps.value) return true
    pushUndo()
    applyEditedSteps(moved)
    cursorTick.value = moved.find(({ id }) => id === anchorId)?.startTick ?? cursorTick.value
    return true
  }

  function copySteps(stepIds: readonly string[]): boolean {
    const selected = new Set(stepIds)
    const found = steps.value.filter((step) => selected.has(step.id)).sort((a, b) => a.startTick - b.startTick)
    if (!found.length) return false
    clipboardSteps.value = found.map((step) => ({ ...step }))
    return true
  }

  function pasteStepsAtCursor(): boolean {
    const [first] = clipboardSteps.value
    if (!first) return false
    pushUndo()
    const startTick = prepareInsertionTick(
      steps.value,
      formulaConfig.value,
      first.slot,
      cursorTick.value,
      first.actionId,
      initialForegroundSlot.value,
    )
    const prefix = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const pasted = mergeChargeSteps(clipboardSteps.value).map((step, index): RotationStep => ({
      ...step, id: `${prefix}_${index}`, startTick: startTick + step.startTick - first.startTick, timeBasis: 'display',
    }))
    const normalized = normalizeRotationSteps([...steps.value, ...pasted], formulaConfig.value,
      pasted.map(({ id }) => id), initialForegroundSlot.value)
    const id = pasted.at(-1)!.id
    applyEditedSteps(normalized)
    selectedStepId.value = id
    cursorTick.value = buildVisualTimeline(normalized, formulaConfig.value).spans.get(id)?.endTick ?? startTick
    return true
  }

  async function runLoadoutRankingForSlot(slot: number): Promise<CharacterLoadoutRankingResult | null> {
    const { id, mode, availableSuitIds, exactGears, motives, revelations, revelationResearchLevel } = activeBox.value
    const inventory = workspaceRankingInventory?.boxId === id ? workspaceRankingInventory : undefined
    const request = {
      team: team.value,
      slot,
      steps: steps.value,
      endTick: 0,
      rotationSettings: rotationSettings.value,
      formulaConfig: formulaConfig.value,
      ownedMotives: motives,
      ownedRevelations: revelations,
      warehouseResearchLevel: inventory ? revelationResearchLevel ?? null : undefined,
      suitInventory: { mode, availableSuitIds, exactGears },
    }
    return callWorker<CharacterLoadoutRankingResult | null>(
      'rank_loadout',
      { ...request, enemyId: enemyId.value },
      () => rankLoadoutForSlot({ ...request, enemy: enemy.value }),
    )
  }

  function importPlazaRotation(item: PlazaRotationItem, goTo: NavPage = 'timeline', sourcePlanId?: string) {
    const wantDet = activeDetectiveId.value
    const otherDet = hiddenDetectiveId.value
    workspaceVersion += 1
    workspaceRankingInventory = undefined
    activePlanId.value = savedPlans.value.find(({ id }) => id === sourcePlanId)?.id ?? null
    planTitle.value = item.title
    planNote.value = item.description
    enemyId.value = item.enemyId
    const importedTeam: TeamMemberBuild[] = JSON.parse(JSON.stringify(item.team))
    for (const m of importedTeam) {
      if (m.characterId === otherDet) m.characterId = wantDet
    }
    team.value = importedTeam.map(clearUnsupportedRevelation)
    pushUndo()
    const importedSteps: RotationStep[] = JSON.parse(JSON.stringify(item.steps))
    loadRotationSteps(importedSteps.map((s) => ({
      ...s,
      actionId: remapDetectiveActionId(s.actionId, otherDet, wantDet),
    })), item.rotationSettings)
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
  }

  function compactSteps(): boolean {
    const result = moveSelectedStepEarlier(steps.value, formulaConfig.value, selectedStepId.value, initialForegroundSlot.value)
    if (!result) return false
    pushUndo()
    applyEditedSteps(result.steps)
    cursorTick.value = result.startTick
    return true
  }

  function disableOffensiveAssist() {
    pushUndo()
    rotationSettings.value = { ...rotationSettings.value, offensiveAssist: undefined }
  }

  function clearSteps() {
    pushUndo()
    steps.value = []
    rotationSettings.value = { ...rotationSettings.value, offensiveAssist: undefined, cycleStartTick: undefined }
    cursorTick.value = 0
    selectedStepId.value = null
  }

  async function runCatalystOptimizer(): Promise<CatalystRecommendation | null> {
    const request: CatalystOptimizationRequest = JSON.parse(JSON.stringify({
      team: team.value, steps: steps.value, enemy: enemy.value,
      formulaConfig: formulaConfig.value, endTick: 0, rotationSettings: rotationSettings.value,
    }))
    const version = workspaceVersion
    const result = await callWorker<CatalystRecommendation>('optimize_catalysts', request, async () => {
      const { optimizeTeamCatalysts } = await import('../../../../packages/engine/src/catalystOptimizer')
      return optimizeTeamCatalysts(request)
    })
    if (workspaceVersion !== version || JSON.stringify(request) !== JSON.stringify({
      team: team.value, steps: steps.value, enemy: enemy.value,
      formulaConfig: formulaConfig.value, endTick: 0, rotationSettings: rotationSettings.value,
    })) return null
    team.value = team.value.map((member, index) => ({ ...member, catalystIds: result.idsByMember[index] }))
    return result
  }

  function openStrategySettings() {
    strategyResults.value = null
    strategyVersion++
    strategyModalOpen.value = true
  }

  async function runAllStrategies(
    preferredPolicy: RotationSearchPolicy, holdResourcesForStun: boolean, allowComboResumes: boolean, searchMode: RotationSearchMode,
  ) {
    if (strategyRunning.value) return
    strategyRunning.value = true
    strategyResults.value = null
    const version = strategyVersion
    const request: TimelineOptimizationRequest = {
      team: team.value, enemy: enemy.value, formulaConfig: formulaConfig.value,
      objective: rotationObjective.value, steps: steps.value, endTick: 0,
      preferredPolicy, holdResourcesForStun, allowComboResumes, searchMode,
      currentOffensiveAssist: rotationSettings.value.offensiveAssist,
      loadoutInventory: {
        box: activeBox.value,
        enforceUniqueGear: false,
        disallowDuplicateMotives: optimizerOptions.disallowDuplicateMotives,
      },
    }
    try {
      const res = await callWorker<ReturnType<typeof import('../../../../packages/engine/src/optimizer').optimizeTimeline>>(
        'evaluate_strategies',
        request,
        async () => {
          const { optimizeTimeline } = await import('../../../../packages/engine/src/optimizer')
          return optimizeTimeline(request)
        },
      )
      if (version === strategyVersion) strategyResults.value = res
    } finally {
      strategyRunning.value = false
    }
  }

  function applyStrategyToManualTimeline(sim: RotationImprovementCandidate, destination: 'build' | 'timeline' = 'timeline') {
    if (!strategyResults.value?.candidates.includes(sim)) return
    pushUndo(Boolean(sim.team))
    if (sim.team) {
      const builds: TeamMemberBuild[] = JSON.parse(JSON.stringify(sim.team))
      team.value = builds.map(clearUnsupportedRevelation)
    }
    const aligned = prepareLoadedSteps(sim.steps)
    steps.value = aligned.steps
    setRotationObjective(sim.rotationSettings?.stopAtKill ? 'kill' : 'repeatable', Boolean(sim.rotationSettings?.offensiveAssist))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    strategyModalOpen.value = false
    activePage.value = destination
  }

  async function runBoxOptimizer(searchScope: NonNullable<OptimizerRequest['searchScope']> = 'templates') {
    if (optimizerRunning.value || (searchScope === 'other' && !optimizerResult.value?.canSearchMore)) return
    optimizerRunning.value = true
    optimizerResult.value = null
    optimizerStandings.value = null
    optimizerError.value = ''
    optimizerProgress.value = null
    const version = simulationVersion
    const updateProgress = (progress: OptimizerProgress) => {
      optimizerProgress.value = progress
    }
    const updateStandings = (standings: OptimizerStandings) => {
      if (version === simulationVersion) optimizerStandings.value = standings
    }
    try {
      const req: OptimizerRequest = {
        box: activeBox.value,
        enemyId: enemyId.value,
        lockedCharacterIds: optimizerOptions.lockedCharacterIds,
        bannedCharacterIds: optimizerOptions.bannedCharacterIds,
        duration: rotationObjective.value,
        enforceUniqueGear: false,
        disallowDuplicateMotives: optimizerOptions.disallowDuplicateMotives,
        twoTeams: optimizerOptions.twoTeams,
        requireSurvivalSlot: optimizerOptions.requireSurvivalSlot,
        searchScope,
        rotationPolicy: optimizerOptions.rotationPolicy,
        searchMode: optimizerOptions.searchMode,
        holdResourcesForStun: optimizerOptions.holdResourcesForStun,
        allowComboResumes: optimizerOptions.allowComboResumes,
        topK: optimizerOptions.topK,
        formulaConfig: formulaConfig.value,
      }
      const result = await callWorker<OptimizerResult>('optimize_box', req,
        async () => {
          const { optimizeFromPlayerBox } = await import('../../../../packages/engine/src/optimizer')
          return optimizeFromPlayerBox(req, updateProgress, updateStandings)
        },
        { onProgress: updateProgress, onStandings: updateStandings })
      if (version === simulationVersion) {
        optimizerResult.value = result
        optimizerStandings.value = null
      }
    } catch {
      if (version === simulationVersion) optimizerError.value = '寻优计算中断，请重新开始寻优。'
    } finally {
      optimizerProgress.value = null
      optimizerRunning.value = false
    }
  }

  function loadCandidateIntoWorkspace(
    cand: OptimizerCandidate, goTo: 'build' | 'timeline' = 'timeline', replacement?: OptimizerIdleReplacement,
  ) {
    workspaceVersion += 1
    workspaceRankingInventory = cand.rankingInventory
    activePlanId.value = null
    const roster = replacement
      ? cand.team.map((member) => member.slot === replacement.member.slot ? replacement.member : member)
      : cand.team
    planTitle.value = roster.map(({ characterId }) => CHARACTER_MAP.get(characterId ?? '')?.name ?? '-').join(' / ')
    planNote.value = ''
    team.value = JSON.parse(JSON.stringify(roster.map(clearUnsupportedRevelation)))
    pushUndo()
    const aligned = prepareLoadedSteps(replacement?.steps ?? cand.steps)
    steps.value = aligned.steps
    setRotationObjective(cand.rotationSettings?.stopAtKill ? 'kill' : 'repeatable', Boolean(cand.rotationSettings?.offensiveAssist))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
  }

  function snapshotWorkspace(title: string, note: string): SavedRotationPlan {
    const newId = () => {
      const suffix = crypto.getRandomValues(new Uint32Array(2)).join('-')
      return `plan_${Date.now()}_${suffix}`
    }
    const tags = savedPlans.value.find(({ id }) => id === activePlanId.value)?.tags
    return {
      id: activePlanId.value || newId(),
      title: title.trim() || '未命名排轴方案',
      note: note.trim(),
      tags,
      enemyId: enemyId.value,
      team: JSON.parse(JSON.stringify(team.value)),
      steps: JSON.parse(JSON.stringify(steps.value)),
      dps: timelineResult.value.dps,
      totalDamage: timelineResult.value.totalDamage,
      rotationSettings: JSON.parse(JSON.stringify(rotationSettings.value)),
      updatedAt: new Date().toISOString(),
    }
  }

  async function saveCurrentPlan(title: string, note = '') {
    const version = workspaceVersion
    const plan = snapshotWorkspace(title, note)
    await storage.savePlan(plan)
    savedPlans.value = await storage.loadPlans()
    if (workspaceVersion === version) {
      activePlanId.value = plan.id
      if (planTitle.value === title) planTitle.value = plan.title
      if (planNote.value.trim() === note.trim()) planNote.value = plan.note
    }
  }

  async function savePublicationPlan(plan: SavedRotationPlan, fromWorkspace: boolean) {
    const version = workspaceVersion
    const old = savedPlans.value.find(p => p.id === plan.id)
    await storage.savePlan(plan)
    savedPlans.value = await storage.loadPlans()
    if (version !== workspaceVersion) return
    if (fromWorkspace) activePlanId.value = plan.id
    if (activePlanId.value === plan.id) {
      if (fromWorkspace || planTitle.value === old?.title) planTitle.value = plan.title
      if (fromWorkspace || planNote.value === old?.note) planNote.value = plan.note
    }
  }

  function loadSavedPlan(plan: SavedRotationPlan, destination: 'build' | 'timeline' = 'timeline') {
    workspaceVersion += 1
    workspaceRankingInventory = undefined
    activePlanId.value = plan.id
    planTitle.value = plan.title
    planNote.value = plan.note
    enemyId.value = plan.enemyId
    team.value = JSON.parse(JSON.stringify(plan.team.map(clearUnsupportedRevelation)))
    pushUndo()
    loadRotationSteps(plan.steps, plan.rotationSettings)
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = destination
  }

  async function deleteSavedPlan(id: string) {
    await storage.deletePlan(id)
    if (activePlanId.value === id) {
      activePlanId.value = null
      workspaceVersion += 1
    }
    savedPlans.value = await storage.loadPlans()
  }

  async function persistFormulaConfig() {
    await storage.saveFormulaConfig(formulaConfig.value)
  }

  async function initFromIndexedDb() {
    if (initialized.value) return
    initialized.value = true
    const version = workspaceVersion
    const [loadedPlans] = await Promise.all([storage.loadPlans(), initializePlayerBoxes()])
    savedPlans.value = loadedPlans
    if (workspaceVersion === version && !steps.value.length) restoreWorkspace()
    workspaceReady = true
    // Sync Detective gender preference on startup (e.g. if user chose Male Detective)
    if (detectiveGender.value === 'male') {
      await setDetectiveGender('male')
    }
    persistWorkspace()
  }

  return {
    activePage,
    theme,
    setTheme,
    detectiveGender,
    activeDetectiveId,
    hiddenDetectiveId,
    visibleCharacters,
    setDetectiveGender,
    settingsOpen,
    authorSignature,
    strategyModalOpen,
    activePlanId,
    planTitle,
    planNote,
    clipboardSteps,
    runLoadoutRankingForSlot,
    importPlazaRotation,
    team,
    teamUndoStack,
    teamRedoStack,
    replaceTeamCharacter,
    reorderTeamMember,
    undoTeam,
    redoTeam,
    enemyId,
    enemy,
    formulaConfig,
    teamStats,
    steps,
    undoStack,
    redoStack,
    undo,
    redo,
    cursorTick,
    selectedStepId,
    initialForegroundSlot,
    timelineResult,
    rotationSettings,
    rotationObjective,
    editorRotationObjective,
    setCycleStartTick,
    canKillEnemy,
    cursorHud,
    baselineSnapshot,
    rotationStatistics,
    ignoreStunWindowForEfficiency,
    saveComparisonSnapshot,
    clearComparisonSnapshot,
    insertActionAtCursor,
    insertComboAtCursor,
    deleteSteps,
    manualSwitchWarning,
    insertManualSwitch,
    updateStep,
    moveSelectedSteps,
    previewStepMove,
    copySteps,
    pasteStepsAtCursor,
    compactSteps,
    clearSteps,
    disableOffensiveAssist,
    runCatalystOptimizer,
    strategyResults,
    strategyRunning,
    openStrategySettings,
    runAllStrategies,
    applyStrategyToManualTimeline,
    boxes,
    activeBoxId,
    activeBox,
    persistActiveBox,
    savedPlans,
    saveCurrentPlan,
    snapshotWorkspace,
    savePublicationPlan,
    loadSavedPlan,
    deleteSavedPlan,
    optimizerOptions,
    optimizerRunning,
    optimizerProgress,
    optimizerError,
    optimizerResult,
    optimizerStandings,
    runBoxOptimizer,
    loadCandidateIntoWorkspace,
    persistFormulaConfig,
    initFromIndexedDb,
    CHARACTER_MAP,
  }
}
