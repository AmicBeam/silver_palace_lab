import { computed, reactive, ref, shallowRef, watch } from 'vue'
import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CHARGE_SEGMENT_MAP,
  CHARGE_SEGMENTS_BY_ACTION,
  CHARACTERS,
  CHARACTER_MAP,
  DEFAULT_OPTIMIZER_TOP_K,
  ENEMY_MAP,
  alignCoaxialSwitches,
  buildVisualTimeline,
  calculationTickFromVisual,
  clearUnsupportedRevelation,
  computeTeamInvestmentCost,
  computeTeamStats,
  createDefaultFormulaConfig,
  createDefaultTeam,
  createStarterPlayerBox,
  ensureDefaultBoxOwnership,
  getDefaultEnemy,
  getEffectiveDurationTicks,
  getFiniteEnemyHp,
  getHudStateAtTick,
  moveSelectedStepEarlier,
  normalizeRotationSteps,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  prepareInsertionTick,
  rankLoadoutForSlot,
  optimizeTimeline,
  replayRotation,
  rotationSettingsForObjective,
  summarizeRotation,
  mergeChargeSteps,
  toVisualRotationSteps,
  visualEndTickForBattleDuration,
} from '@sp-lab/engine'
import type {
  CatalystOptimizationRequest,
  CatalystRecommendation,
  CharacterLoadoutRankingResult,
  FormulaConfig,
  OptimizerRequest,
  OptimizerCandidate,
  OptimizerIdleReplacement,
  OptimizerProgress,
  OptimizerResult,
  OptimizerStandings,
  PlayerBoxSnapshot,
  RotationStep,
  RotationImprovementCandidate,
  RotationStatistics,
  RotationSearchPolicy,
  RotationObjective,
  RotationSettings,
  TimelineOptimizationRequest,
  TeamMemberBuild,
  TimelineResult,
} from '@sp-lab/engine'
import { storage, type SavedRotationPlan } from '../storage/storageAdapter'
import {
  publishToPlaza,
  recordPlazaImport,
  unpublishPlazaRotation,
  type PlazaRotationItem,
} from '../storage/plazaAdapter'

import { activePage, publishTarget, setTheme, settingsOpen, theme, workspaceStorageKey, type NavPage } from './workspaceNavigation'

const publishModalOpen = computed(() => publishTarget.value !== null)

let workerInstance: Worker | null = null
let workerSeq = 1
interface WorkerUpdates {
  onProgress?: (progress: OptimizerProgress) => void
  onStandings?: (standings: OptimizerStandings) => void
}
const pendingCalls = new Map<number, WorkerUpdates & {
  resolve: (v: any) => void
  reject: (e: any) => void
}>()

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  if (!workerInstance) {
    try {
      const worker = new Worker(new URL('../workers/engine.worker.ts', import.meta.url), {
        type: 'module',
      })
      workerInstance = worker
      worker.onmessage = (ev) => {
        const { id, ok, result, error, progress, standings } = ev.data
        const entry = pendingCalls.get(id)
        if (!entry) return
        if (progress) {
          entry.onProgress?.(progress)
          return
        }
        if (standings) {
          entry.onStandings?.(standings)
          return
        }
        pendingCalls.delete(id)
        if (ok) entry.resolve(result)
        else entry.reject(new Error(error))
      }
      worker.onerror = (event) => {
        const error = new Error(event.message || '计算进程异常结束')
        worker.terminate()
        workerInstance = null
        for (const entry of pendingCalls.values()) entry.reject(error)
        pendingCalls.clear()
      }
    } catch {
      return null
    }
  }
  return workerInstance
}

async function callWorker<T>(
  type: string, payload: unknown, fallback: () => T, updates?: WorkerUpdates,
): Promise<T> {
  const w = getWorker()
  if (!w) return fallback()
  const id = workerSeq++
  const request = JSON.parse(JSON.stringify(payload))
  return new Promise<T>((resolve, reject) => {
    pendingCalls.set(id, { resolve, reject, ...updates })
    try {
      w.postMessage({ id, type, payload: request })
    } catch (error) {
      pendingCalls.delete(id)
      reject(error)
    }
  })
}

const detectiveGender = ref<'female' | 'male'>(
  typeof localStorage !== 'undefined' && localStorage.getItem('sp-lab-detective-gender') === 'male'
    ? 'male'
    : 'female',
)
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
const ownedPublications = ref<PlazaRotationItem[]>([])
const planTitle = ref('')
const planNote = ref('')
const plazaRefreshVersion = ref(0)
const clipboardSteps = ref<RotationStep[]>([])

const team = ref<TeamMemberBuild[]>(createDefaultTeam())
const teamUndoStack = ref<string[]>([])
const teamRedoStack = ref<string[]>([])
let lastCommittedTeamJson = JSON.stringify(team.value)
let suppressTeamHistory = false
let teamHistoryTimer: ReturnType<typeof setTimeout> | null = null

watch(
  team,
  (val) => {
    if (suppressTeamHistory) return
    const nextJson = JSON.stringify(val)
    if (nextJson === lastCommittedTeamJson) return
    if (teamHistoryTimer) clearTimeout(teamHistoryTimer)
    const snapshotBefore = lastCommittedTeamJson
    teamHistoryTimer = setTimeout(() => {
      const currentJson = JSON.stringify(team.value)
      if (currentJson === snapshotBefore) return
      teamUndoStack.value.push(snapshotBefore)
      if (teamUndoStack.value.length > 50) teamUndoStack.value.shift()
      teamRedoStack.value = []
      lastCommittedTeamJson = currentJson
    }, 180)
  },
  { deep: true },
)

const enemyId = ref<string>('thought_exp_max')
const formulaConfig = ref<FormulaConfig>(createDefaultFormulaConfig())

const steps = ref<RotationStep[]>([])
const rotationEndTick = ref(0)
const rotationSettings = ref<RotationSettings>(rotationSettingsForObjective('repeatable'))
const canKillEnemy = computed(() => getFiniteEnemyHp(ENEMY_MAP.get(enemyId.value) ?? getDefaultEnemy()) !== undefined)
function setRotationObjective(objective: RotationObjective) {
  rotationSettings.value = rotationSettingsForObjective(objective === 'kill' && canKillEnemy.value ? 'kill' : 'repeatable')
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
  endTick: number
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

function prepareLoadedSteps(imported: RotationStep[]) {
  const config = formulaConfig.value
  const visual = toVisualRotationSteps(mergeChargeSteps(availableSteps(imported)), config)
  if (visual.some(({ actionId }) => ACTION_MAP.get(actionId)?.locksForeground)) {
    let lockedUntil = 0
    for (const { step, endTick } of buildVisualTimeline(visual, config).spans.values()) {
      if (step.startTick < lockedUntil) return alignCoaxialSwitches(normalizeRotationSteps(visual, config), config)
      if (ACTION_MAP.get(step.actionId)?.locksForeground) lockedUntil = endTick
    }
  }
  return alignCoaxialSwitches(visual, config)
}

function persistWorkspace() {
  if (!workspaceReady) return
  try {
    localStorage.setItem(workspaceStorageKey, JSON.stringify({
      planId: activePlanId.value, title: planTitle.value, note: planNote.value, enemyId: enemyId.value,
      team: team.value, steps: steps.value, endTick: rotationEndTick.value, rotationSettings: rotationSettings.value, cursor: cursorTick.value, selected: selectedStepId.value,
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
watch([activePlanId, planTitle, planNote, enemyId, team, steps, rotationEndTick, rotationSettings, cursorTick, selectedStepId],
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
    const imported = availableSteps(saved.steps)
    const merged = mergeChargeSteps(imported)
    const needsTimingUpdate = merged === imported && imported.some(({ actionId }) => ACTION_MAP.get(actionId)?.locksForeground)
    const aligned = needsTimingUpdate ? prepareLoadedSteps(merged) : alignCoaxialSwitches(merged, formulaConfig.value)
    steps.value = aligned.steps
    setRotationObjective(saved.rotationSettings?.stopAtKill ? 'kill' : 'repeatable')
    rotationEndTick.value = Number.isFinite(saved.endTick) && saved.endTick > 0 ? saved.endTick + aligned.delay : 0
    selectedStepId.value = steps.value.find(({ id }) => id === saved.selected)?.id ?? steps.value[0]?.id ?? null
    const cursorWasAtSelection = merged.find(({ id }) => id === saved.selected)?.startTick === saved.cursor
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
const strategyResults = ref<ReturnType<typeof optimizeTimeline> | null>(null)
const strategyRunning = ref<boolean>(false)
let strategyVersion = 0
watch([team, steps, rotationEndTick, formulaConfig, enemyId, rotationObjective], () => {
  strategyResults.value = null
  strategyVersion += 1
}, { deep: true, flush: 'sync' })

// Local Player Box & Optimizer state
const boxes = ref<PlayerBoxSnapshot[]>([createStarterPlayerBox(detectiveGender.value === 'male' ? '1002' : '1001')])
const activeBoxId = ref<string>('box_default')
const activeBox = computed<PlayerBoxSnapshot>(
  () => boxes.value.find((b) => b.id === activeBoxId.value) ?? boxes.value[0],
)
const savedPlans = ref<SavedRotationPlan[]>([])
const optimizerRunning = ref<boolean>(false)
const optimizerProgress = ref<OptimizerProgress | null>(null)
const optimizerError = ref('')
const optimizerResult = ref<OptimizerResult | null>(null)
const optimizerStandings = shallowRef<OptimizerStandings | null>(null)
const optimizerOptions = reactive({
  lockedCharacterIds: [] as string[],
  bannedCharacterIds: [] as string[],
  disallowDuplicateMotives: true,
  twoTeams: false,
  requireSurvivalSlot: true,
  rotationPolicy: 'damage' as RotationSearchPolicy,
  topK: DEFAULT_OPTIMIZER_TOP_K,
})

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
      rotationEndTick.value, rotationSettings.value),
  )
  const rotationStatistics = computed(() => summarizeRotation(team.value, timelineResult.value))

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
  const hiddenDetectiveId = computed(() => (detectiveGender.value === 'male' ? '1001' : '1002'))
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
    // Migrate player boxes (deduplicating if both 1001 & 1002 existed)
    for (const box of boxes.value) {
      const hasNew = box.characters.some((c) => c.characterId === newId)
      let boxChanged = false
      if (hasNew) {
        const before = box.characters.length
        box.characters = box.characters.filter((c) => c.characterId !== oldId)
        if (box.characters.length !== before) boxChanged = true
      } else {
        for (const c of box.characters) {
          if (c.characterId === oldId) {
            c.characterId = newId
            boxChanged = true
          }
        }
      }
      if (boxChanged) await storage.saveBox(box)
    }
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
      endTick: rotationEndTick.value,
      settings: JSON.parse(JSON.stringify(rotationSettings.value)) as RotationSettings,
      ...(includeTeam && { team: JSON.parse(JSON.stringify(team.value)) as TeamMemberBuild[] }),
    }
  }

  function pushUndo(includeTeam = false) {
    undoStack.value.push(snapshotRotation(includeTeam))
    if (undoStack.value.length > 40) undoStack.value.shift()
    redoStack.value = []
  }

  function undo() {
    const prev = undoStack.value.pop()
    if (!prev) return
    redoStack.value.push(snapshotRotation(Boolean(prev.team)))
    if (prev.team) team.value = prev.team
    steps.value = prev.steps
    rotationEndTick.value = prev.endTick
    rotationSettings.value = prev.settings
  }

  function redo() {
    const next = redoStack.value.pop()
    if (!next) return
    undoStack.value.push(snapshotRotation(Boolean(next.team)))
    if (next.team) team.value = next.team
    steps.value = next.steps
    rotationEndTick.value = next.endTick
    rotationSettings.value = next.settings
  }

  function undoTeam(): boolean {
    if (teamHistoryTimer) {
      clearTimeout(teamHistoryTimer)
      teamHistoryTimer = null
      const cur = JSON.stringify(team.value)
      if (cur !== lastCommittedTeamJson) {
        teamUndoStack.value.push(lastCommittedTeamJson)
        lastCommittedTeamJson = cur
      }
    }
    const prevJson = teamUndoStack.value.pop()
    if (!prevJson) return false
    teamRedoStack.value.push(JSON.stringify(team.value))
    suppressTeamHistory = true
    team.value = JSON.parse(prevJson)
    lastCommittedTeamJson = prevJson
    setTimeout(() => {
      suppressTeamHistory = false
    }, 0)
    return true
  }

  function redoTeam(): boolean {
    const nextJson = teamRedoStack.value.pop()
    if (!nextJson) return false
    teamUndoStack.value.push(JSON.stringify(team.value))
    suppressTeamHistory = true
    team.value = JSON.parse(nextJson)
    lastCommittedTeamJson = nextJson
    setTimeout(() => {
      suppressTeamHistory = false
    }, 0)
    return true
  }

  function insertActionAtCursor(slot: number, actionId: string) {
    const act = ACTION_MAP.get(actionId)
    if (!act) return
    pushUndo()
    const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const cursor = cursorTick.value
    let existing = steps.value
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
    const startTick = prepareInsertionTick(existing, formulaConfig.value, slot, cursor)
    const normalized = normalizeRotationSteps(
      [...existing, { id, slot, actionId, startTick, timeBasis: 'display' }],
      formulaConfig.value,
      [id],
    )
    steps.value = normalized
    selectedStepId.value = id
    cursorTick.value = buildVisualTimeline(normalized, formulaConfig.value).spans.get(id)?.endTick ?? startTick
  }

  function insertComboAtCursor(slot: number, actionIds: string[]) {
    if (!actionIds.length) return
    pushUndo()
    let tick = prepareInsertionTick(steps.value, formulaConfig.value, slot, cursorTick.value)
    const added: RotationStep[] = []
    for (const actionId of actionIds) {
      const act = ACTION_MAP.get(actionId)
      if (!act) continue
      const dur = getEffectiveDurationTicks(act, formulaConfig.value)
      const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      added.push({ id, slot, actionId, startTick: tick, timeBasis: 'display' })
      tick += dur
    }
    const addedIds = added.map((a) => a.id)
    const normalized = normalizeRotationSteps([...steps.value, ...added], formulaConfig.value, addedIds)
    steps.value = normalized
    if (added.length) {
      selectedStepId.value = added[added.length - 1].id
      cursorTick.value = buildVisualTimeline(normalized, formulaConfig.value).spans.get(selectedStepId.value)?.endTick ?? tick
    }
  }

  function deleteSteps(stepIds: readonly string[]) {
    if (!stepIds.length) return
    const removed = new Set(stepIds)
    pushUndo()
    steps.value = steps.value.filter((s) => !removed.has(s.id))
    if (selectedStepId.value !== null && removed.has(selectedStepId.value)) selectedStepId.value = steps.value[0]?.id ?? null
  }

  function updateStep(stepId: string, patch: Partial<RotationStep>) {
    pushUndo()
    steps.value = normalizeRotationSteps(
      steps.value.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
      formulaConfig.value,
      [stepId],
    )
  }

  function moveStepTick(stepId: string, nextTick: number, recordUndo = true) {
    const clamped = Math.max(0, Math.round(nextTick))
    if (recordUndo) pushUndo()
    steps.value = normalizeRotationSteps(
      steps.value.map((s) => (s.id === stepId ? { ...s, startTick: clamped } : s)),
      formulaConfig.value,
      [stepId],
    )
    cursorTick.value = steps.value.find((step) => step.id === stepId)?.startTick ?? clamped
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
    )
    const prefix = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const pasted = mergeChargeSteps(clipboardSteps.value).map((step, index): RotationStep => ({
      ...step, id: `${prefix}_${index}`, startTick: startTick + step.startTick - first.startTick, timeBasis: 'display',
    }))
    const normalized = normalizeRotationSteps([...steps.value, ...pasted], formulaConfig.value, pasted.map(({ id }) => id))
    const id = pasted.at(-1)!.id
    steps.value = normalized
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
      endTick: rotationEndTick.value,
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

  function getPlanPublication(planId: string | null) {
    return planId ? ownedPublications.value.find((item) => item.sourcePlanId === planId) : undefined
  }

  function rememberPlazaPublications(items: PlazaRotationItem[], sharedLoaded: boolean) {
    const owned = items.filter((item) => item.isOwner)
    if (!sharedLoaded) {
      const known = new Set(owned.map((item) => item.id))
      owned.push(...ownedPublications.value.filter((item) => !item.id.startsWith('plaza_local_') && !known.has(item.id)))
    }
    ownedPublications.value = owned
  }

  function openSavedPlanPublish(plan: SavedRotationPlan) {
    if (plan.steps.length) publishTarget.value = { plan, fromWorkspace: false }
  }

  function openWorkspacePublish() {
    if (steps.value.length) publishTarget.value = { plan: snapshotWorkspace(planTitle.value, planNote.value), fromWorkspace: true }
  }

  function closePublishDialog() {
    publishTarget.value = null
  }

  async function publishCurrentToPlaza(meta: {
    title: string
    description: string
    authorName: string
    tags: string[]
  }): Promise<{ item: PlazaRotationItem; backendMode: 'sqlite' | 'local' }> {
    const target = publishTarget.value
    if (!target) throw new Error('请选择要上传的本地排轴。')
    const plan = { ...target.plan, team: target.plan.team.map(clearUnsupportedRevelation), title: meta.title, note: meta.description }
    const enemy = ENEMY_MAP.get(plan.enemyId) ?? getDefaultEnemy()
    const res = replayRotation(plan.team, plan.steps, enemy, formulaConfig.value, plan.endTick, plan.rotationSettings)
    plan.dps = res.dps
    plan.totalDamage = res.totalDamage
    plan.updatedAt = new Date().toISOString()
    await storage.savePlan(plan)
    savedPlans.value = await storage.loadPlans()
    if (target.fromWorkspace && publishTarget.value === target) {
      activePlanId.value = plan.id
      planTitle.value = plan.title
      planNote.value = plan.note
    } else if (activePlanId.value === plan.id) {
      if (planTitle.value === target.plan.title) planTitle.value = plan.title
      if (planNote.value === target.plan.note) planNote.value = plan.note
    }
    target.plan = plan

    const inv = computeTeamInvestmentCost(plan.team)
    const charIds = plan.team.flatMap((member) => member.characterId ?? [])
    const out = await publishToPlaza({
      ...meta,
      enemyId: enemy.id,
      enemyName: enemy.name,
      team: plan.team,
      steps: plan.steps,
      rotationSettings: plan.rotationSettings,
      charIds,
      elements: res.distinctElements,
      goldCost: inv.goldCost,
      maxConstellation: inv.maxConstellation,
      dps: res.dps,
      totalDamage: res.totalDamage,
      directDamage: res.directDamage,
      resonanceDamage: res.resonanceDamage,
      stunWindowDamage: res.stunWindowDamage,
      totalSeconds: res.totalSeconds,
      stunCount: res.stunCount,
      resonanceCount: res.resonanceCount,
      slotShare: { ...res.slotShare },
    }, plan.id)
    ownedPublications.value = [out.item, ...ownedPublications.value.filter((item) => item.id !== out.item.id)]
    plazaRefreshVersion.value += 1
    return out
  }

  async function unpublishRotation(id: string) {
    await unpublishPlazaRotation(id)
    ownedPublications.value = ownedPublications.value.filter((item) => item.id !== id)
    plazaRefreshVersion.value += 1
  }

  async function importPlazaRotation(item: PlazaRotationItem, goTo: NavPage = 'timeline') {
    const wantDet = activeDetectiveId.value
    const otherDet = hiddenDetectiveId.value
    workspaceVersion += 1
    workspaceRankingInventory = undefined
    activePlanId.value = null
    planTitle.value = item.title
    planNote.value = item.description
    enemyId.value = item.enemyId
    const importedTeam: TeamMemberBuild[] = JSON.parse(JSON.stringify(item.team))
    for (const m of importedTeam) {
      if (m.characterId === otherDet) m.characterId = wantDet
    }
    team.value = importedTeam.map(clearUnsupportedRevelation)
    pushUndo()
    setRotationObjective(item.rotationSettings?.stopAtKill ? 'kill' : 'repeatable')
    const importedSteps: RotationStep[] = JSON.parse(JSON.stringify(item.steps))
    const aligned = prepareLoadedSteps(importedSteps.map((s) => ({
      ...s,
      actionId: remapDetectiveActionId(s.actionId, otherDet, wantDet),
    })))
    steps.value = aligned.steps
    rotationEndTick.value = visualEndTickForBattleDuration(steps.value, formulaConfig.value, Math.round(item.totalSeconds * 10)) + aligned.delay
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
    if (!item.id.startsWith('share_')) {
      await recordPlazaImport(item.id)
      plazaRefreshVersion.value += 1
    }
  }

  function compactSteps(): boolean {
    const result = moveSelectedStepEarlier(steps.value, formulaConfig.value, selectedStepId.value)
    if (!result) return false
    pushUndo()
    const selected = steps.value.find((step) => step.id === selectedStepId.value)!
    if (rotationEndTick.value >= selected.startTick) rotationEndTick.value += result.endShift
    steps.value = result.steps
    cursorTick.value = result.startTick
    return true
  }

  function clearSteps() {
    pushUndo()
    steps.value = []
    rotationEndTick.value = 0
    cursorTick.value = 0
    selectedStepId.value = null
  }

  async function runCatalystOptimizer(): Promise<CatalystRecommendation | null> {
    const request: CatalystOptimizationRequest = JSON.parse(JSON.stringify({
      team: team.value, steps: steps.value, enemy: enemy.value,
      formulaConfig: formulaConfig.value, endTick: rotationEndTick.value, rotationSettings: rotationSettings.value,
    }))
    const version = workspaceVersion
    const result = await callWorker<CatalystRecommendation>('optimize_catalysts', request, () => optimizeTeamCatalysts(request))
    if (workspaceVersion !== version || JSON.stringify(request) !== JSON.stringify({
      team: team.value, steps: steps.value, enemy: enemy.value,
      formulaConfig: formulaConfig.value, endTick: rotationEndTick.value, rotationSettings: rotationSettings.value,
    })) return null
    team.value = team.value.map((member, index) => ({ ...member, catalystIds: result.idsByMember[index] }))
    return result
  }

  function openStrategySettings() {
    strategyResults.value = null
    strategyVersion++
    strategyModalOpen.value = true
  }

  async function runAllStrategies(preferredPolicy: RotationSearchPolicy, considerLoadout: boolean) {
    if (strategyRunning.value) return
    strategyRunning.value = true
    strategyResults.value = null
    const version = strategyVersion
    const request: TimelineOptimizationRequest = {
      team: team.value, enemy: enemy.value, formulaConfig: formulaConfig.value,
      objective: rotationObjective.value, steps: steps.value, endTick: rotationEndTick.value,
      preferredPolicy,
      loadoutInventory: considerLoadout
        ? { box: activeBox.value, enforceUniqueGear: false }
        : undefined,
    }
    try {
      const res = await callWorker<ReturnType<typeof optimizeTimeline>>(
        'evaluate_strategies',
        request,
        () => optimizeTimeline(request),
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
    steps.value = toVisualRotationSteps(mergeChargeSteps(sim.steps), formulaConfig.value)
    setRotationObjective(sim.rotationSettings?.stopAtKill ? 'kill' : 'repeatable')
    rotationEndTick.value = visualEndTickForBattleDuration(steps.value, formulaConfig.value, sim.timeline.totalTicks)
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
        topK: optimizerOptions.topK,
        formulaConfig: formulaConfig.value,
      }
      const result = await callWorker<OptimizerResult>('optimize_box', req,
        () => optimizeFromPlayerBox(req, updateProgress, updateStandings),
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
    steps.value = toVisualRotationSteps(mergeChargeSteps(replacement?.steps ?? cand.steps), formulaConfig.value)
    setRotationObjective(cand.rotationSettings?.stopAtKill ? 'kill' : 'repeatable')
    rotationEndTick.value = visualEndTickForBattleDuration(steps.value, formulaConfig.value,
      replacement?.totalTicks ?? cand.timeline.totalTicks)
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
  }

  async function persistActiveBox() {
    const box = activeBox.value
    if (!box) return
    box.updatedAt = new Date().toISOString()
    await storage.saveBox(box)
  }

  function snapshotWorkspace(title: string, note: string): SavedRotationPlan {
    const newId = () => {
      const suffix = crypto.getRandomValues(new Uint32Array(2)).join('-')
      return `plan_${Date.now()}_${suffix}`
    }
    return {
      id: activePlanId.value || newId(),
      title: title.trim() || '未命名排轴方案',
      note: note.trim(),
      enemyId: enemyId.value,
      team: JSON.parse(JSON.stringify(team.value)),
      steps: JSON.parse(JSON.stringify(steps.value)),
      endTick: rotationEndTick.value,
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

  function loadSavedPlan(plan: SavedRotationPlan, destination: 'build' | 'timeline' = 'timeline') {
    workspaceVersion += 1
    workspaceRankingInventory = undefined
    activePlanId.value = plan.id
    planTitle.value = plan.title
    planNote.value = plan.note
    enemyId.value = plan.enemyId
    team.value = JSON.parse(JSON.stringify(plan.team.map(clearUnsupportedRevelation)))
    pushUndo()
    setRotationObjective(plan.rotationSettings?.stopAtKill ? 'kill' : 'repeatable')
    const aligned = prepareLoadedSteps(plan.steps)
    steps.value = aligned.steps
    const visualSteps = availableSteps(plan.steps).filter((step) => step.timeBasis)
    const battleEnd = calculationTickFromVisual(plan.endTick ?? 0, buildVisualTimeline(visualSteps, formulaConfig.value).intervals)
    rotationEndTick.value = battleEnd > 0 ? visualEndTickForBattleDuration(steps.value, formulaConfig.value, battleEnd) + aligned.delay : 0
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
    const [loadedBoxes, loadedPlans, loadedCfg] = await Promise.all([
      storage.loadBoxes(),
      storage.loadPlans(),
      storage.loadFormulaConfig(),
    ])
    if (loadedBoxes.length > 0) {
      const upgraded = loadedBoxes.map((b) => ensureDefaultBoxOwnership(b))
      boxes.value = upgraded
      activeBoxId.value = upgraded[0].id
      for (let i = 0; i < upgraded.length; i++) {
        if ((loadedBoxes[i].schemaVersion ?? 1) < (upgraded[i].schemaVersion ?? 1)) {
          await storage.saveBox(upgraded[i])
        }
      }
    } else {
      await storage.saveBox(boxes.value[0]).catch(() => undefined)
    }
    savedPlans.value = loadedPlans
    if (loadedCfg) {
      const defaults = createDefaultFormulaConfig()
      formulaConfig.value = {
        ...defaults,
        ...loadedCfg,
        offFieldUltShareRatio: defaults.offFieldUltShareRatio,
        includeHitstopInDuration: true,
        initialReactorEnergy: 0,
      }
    }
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
    publishModalOpen,
    publishTarget,
    activePlanId,
    getPlanPublication,
    rememberPlazaPublications,
    openSavedPlanPublish,
    openWorkspacePublish,
    closePublishDialog,
    unpublishRotation,
    planTitle,
    planNote,
    plazaRefreshVersion,
    clipboardSteps,
    runLoadoutRankingForSlot,
    publishCurrentToPlaza,
    importPlazaRotation,
    team,
    teamUndoStack,
    teamRedoStack,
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
    timelineResult,
    rotationSettings,
    rotationObjective,
    canKillEnemy,
    rotationEndTick,
    cursorHud,
    baselineSnapshot,
    rotationStatistics,
    ignoreStunWindowForEfficiency,
    saveComparisonSnapshot,
    clearComparisonSnapshot,
    insertActionAtCursor,
    insertComboAtCursor,
    deleteSteps,
    updateStep,
    moveStepTick,
    copySteps,
    pasteStepsAtCursor,
    compactSteps,
    clearSteps,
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
