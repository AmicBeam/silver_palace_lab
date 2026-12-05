import { computed, reactive, ref, watch } from 'vue'
import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  SUBSTAT_UNIT_VALUES,
  compactRotationSteps,
  computeTeamInvestmentCost,
  computeTeamStats,
  createDefaultFormulaConfig,
  createDefaultTeam,
  createStarterPlayerBox,
  ensureDefaultBoxOwnership,
  evaluateTeamStrategies,
  generateDefaultStrategiesForTeam,
  getDefaultEnemy,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  normalizeRotationSteps,
  optimizeFromPlayerBox,
  prepareInsertionTick,
  rankLoadoutForSlot,
  simulateStrategy,
  simulateTimeline,
} from '@sp-lab/engine'
import type {
  CharacterLoadoutRankingResult,
  ElementType,
  FormulaConfig,
  OptimizerRequest,
  OptimizerResult,
  PlayerBoxSnapshot,
  RotationStep,
  StrategySimulationResult,
  SubstatAllocation,
  TeamMemberBuild,
  TeamStrategy,
  TimelineResult,
} from '@sp-lab/engine'
import { storage, type SavedRotationPlan } from '../storage/storageAdapter'
import {
  publishToPlaza,
  recordPlazaImport,
  type PlazaRotationItem,
} from '../storage/plazaAdapter'

export type NavPage = 'build' | 'timeline' | 'plaza' | 'compare' | 'optimizer' | 'catalog'

export interface CompareEntry {
  id: string
  label: string
  createdAt: string
  enemyId: string
  enemyName: string
  team: TeamMemberBuild[]
  steps: RotationStep[]
  summary: {
    dps: number
    totalDamage: number
    directDamage: number
    resonanceDamage: number
    stunWindowDamage: number
    totalSeconds: number
    stunCount: number
    resonanceCount: number
    phaseTransitionActive: boolean
    slotDamage: Record<number, number>
    slotShare: Record<number, number>
  }
}

let workerInstance: Worker | null = null
let workerSeq = 1
const pendingCalls = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>()

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  if (!workerInstance) {
    try {
      workerInstance = new Worker(new URL('../workers/engine.worker.ts', import.meta.url), {
        type: 'module',
      })
      workerInstance.onmessage = (ev) => {
        const { id, ok, result, error } = ev.data
        const entry = pendingCalls.get(id)
        if (!entry) return
        pendingCalls.delete(id)
        if (ok) entry.resolve(result)
        else entry.reject(new Error(error))
      }
    } catch {
      return null
    }
  }
  return workerInstance
}

async function callWorker<T>(type: string, payload: unknown, fallback: () => T): Promise<T> {
  const w = getWorker()
  if (!w) return fallback()
  const id = workerSeq++
  return new Promise<T>((resolve, reject) => {
    pendingCalls.set(id, { resolve, reject })
    w.postMessage({ id, type, payload: JSON.parse(JSON.stringify(payload)) })
  })
}

const activePage = ref<NavPage>('build')
const theme = ref<'light' | 'dark'>(
  typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
)
const detectiveGender = ref<'female' | 'male'>(
  typeof localStorage !== 'undefined' && localStorage.getItem('sp-lab-detective-gender') === 'male'
    ? 'male'
    : 'female',
)
const settingsOpen = ref(false)
const strategyModalOpen = ref(false)
const publishModalOpen = ref(false)
const plazaRefreshVersion = ref(0)
const clipboardStep = ref<RotationStep | null>(null)
const compareEntries = ref<CompareEntry[]>([])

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

// Initialize starter rotation from default strategy so the site has live data immediately on load!
const initialStrategies = generateDefaultStrategiesForTeam(team.value, 45)
const initialSim = initialStrategies[0]
  ? simulateStrategy(team.value, initialStrategies[0], getDefaultEnemy(), formulaConfig.value)
  : null

const steps = ref<RotationStep[]>(initialSim?.steps ?? [])
const undoStack = ref<RotationStep[][]>([])
const redoStack = ref<RotationStep[][]>([])
const cursorTick = ref<number>(0)
const selectedStepId = ref<string | null>(steps.value[0]?.id ?? null)

// Snapshot comparison baseline
const baselineSnapshot = ref<{ label: string; dps: number; totalDamage: number } | null>(null)

// Strategy state
const strategyTargetSec = ref<number>(60)
const strategies = ref<TeamStrategy[]>(generateDefaultStrategiesForTeam(team.value, 60))
const activeStrategyIndex = ref<number>(0)
const strategyResults = ref<StrategySimulationResult[]>([])
const strategyRunning = ref<boolean>(false)

// Local Player Box & Optimizer state
const boxes = ref<PlayerBoxSnapshot[]>([createStarterPlayerBox()])
const activeBoxId = ref<string>('box_default')
const savedPlans = ref<SavedRotationPlan[]>([])
const optimizerRunning = ref<boolean>(false)
const optimizerResult = ref<OptimizerResult | null>(null)
const optimizerOptions = reactive({
  lockedCharacterIds: [] as string[],
  bannedCharacterIds: [] as string[],
  targetDurationSec: 45,
  enforceUniqueGear: true,
  topK: 6,
})

const initialized = ref(false)

export function useLabStore() {
  const enemy = computed(() => ENEMY_MAP.get(enemyId.value) ?? getDefaultEnemy())

  const teamStats = computed(() => computeTeamStats(team.value, enemy.value))

  const timelineResult = computed<TimelineResult>(() =>
    simulateTimeline(team.value, steps.value, enemy.value, formulaConfig.value),
  )

  const cursorHud = computed(() => getHudStateAtTick(timelineResult.value, cursorTick.value))

  const activeBox = computed<PlayerBoxSnapshot>(
    () => boxes.value.find((b) => b.id === activeBoxId.value) ?? boxes.value[0],
  )

  const activeStrategy = computed<TeamStrategy | null>(
    () => strategies.value[activeStrategyIndex.value] ?? strategies.value[0] ?? null,
  )

  const activeDetectiveId = computed(() => (detectiveGender.value === 'male' ? '1002' : '1001'))
  const hiddenDetectiveId = computed(() => (detectiveGender.value === 'male' ? '1001' : '1002'))
  const visibleCharacters = computed(() => CHARACTERS.filter((c) => c.id !== hiddenDetectiveId.value))

  function remapDetectiveActionId(actionId: string, oldCharId: string, newCharId: string): string {
    const oldAct = ACTION_MAP.get(actionId)
    if (!oldAct || oldAct.characterId !== oldCharId) return actionId
    const targetActs = ACTIONS_BY_CHAR.get(newCharId) ?? []
    const matched =
      targetActs.find((a) => a.skillType === oldAct.skillType && a.name === oldAct.name) ??
      targetActs.find((a) => a.skillType === oldAct.skillType && a.shortName === oldAct.shortName) ??
      targetActs.find((a) => a.skillType === oldAct.skillType)
    return matched ? matched.id : actionId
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
    let teamChanged = false
    for (const m of team.value) {
      if (m.characterId === oldId) {
        m.characterId = newId
        teamChanged = true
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
    if (teamChanged) refreshStrategiesForCurrentTeam()
  }

  function setTheme(next: 'light' | 'dark') {
    theme.value = next
    document.documentElement.dataset.theme = next
    document.documentElement.style.colorScheme = next
    try {
      localStorage.setItem('sp-lab-theme', next)
    } catch {
      // ignore
    }
  }

  function pushUndo() {
    undoStack.value.push(JSON.parse(JSON.stringify(steps.value)))
    if (undoStack.value.length > 40) undoStack.value.shift()
    redoStack.value = []
  }

  function undo() {
    const prev = undoStack.value.pop()
    if (!prev) return
    redoStack.value.push(JSON.parse(JSON.stringify(steps.value)))
    steps.value = prev
  }

  function redo() {
    const next = redoStack.value.pop()
    if (!next) return
    undoStack.value.push(JSON.parse(JSON.stringify(steps.value)))
    steps.value = next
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
    const dur = getEffectiveDurationTicks(act, formulaConfig.value)
    const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const startTick = prepareInsertionTick(steps.value, formulaConfig.value, slot, cursorTick.value)
    const normalized = normalizeRotationSteps(
      [...steps.value, { id, slot, actionId, startTick }],
      formulaConfig.value,
      [id],
    )
    steps.value = normalized
    const placed = normalized.find((s) => s.id === id)
    selectedStepId.value = id
    cursorTick.value = (placed?.startTick ?? startTick) + dur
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
      added.push({ id, slot, actionId, startTick: tick })
      tick += dur
    }
    const addedIds = added.map((a) => a.id)
    const normalized = normalizeRotationSteps([...steps.value, ...added], formulaConfig.value, addedIds)
    steps.value = normalized
    if (added.length) {
      const last = normalized.find((s) => s.id === added[added.length - 1].id)
      const lastAct = ACTION_MAP.get(added[added.length - 1].actionId)
      const lastDur = lastAct ? getEffectiveDurationTicks(lastAct, formulaConfig.value) : 10
      selectedStepId.value = added[added.length - 1].id
      cursorTick.value = (last?.startTick ?? tick) + lastDur
    }
  }

  function deleteStep(stepId: string) {
    pushUndo()
    steps.value = steps.value.filter((s) => s.id !== stepId)
    if (selectedStepId.value === stepId) selectedStepId.value = steps.value[0]?.id ?? null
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
  }

  function copySelectedStep(): boolean {
    if (!selectedStepId.value) return false
    const found = steps.value.find((s) => s.id === selectedStepId.value)
    if (!found) return false
    clipboardStep.value = JSON.parse(JSON.stringify(found))
    return true
  }

  function pasteStepAtCursor(): boolean {
    if (!clipboardStep.value) return false
    const act = ACTION_MAP.get(clipboardStep.value.actionId)
    if (!act) return false
    pushUndo()
    const startTick = prepareInsertionTick(
      steps.value,
      formulaConfig.value,
      clipboardStep.value.slot,
      cursorTick.value,
    )
    const dur = getEffectiveDurationTicks(act, formulaConfig.value, clipboardStep.value.durationTicksOverride)
    const id = `step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const next: RotationStep = {
      ...JSON.parse(JSON.stringify(clipboardStep.value)),
      id,
      startTick,
    }
    const normalized = normalizeRotationSteps([...steps.value, next], formulaConfig.value, [id])
    steps.value = normalized
    const placed = normalized.find((s) => s.id === id)
    selectedStepId.value = id
    cursorTick.value = (placed?.startTick ?? startTick) + dur
    return true
  }

  function addCurrentToCompare(customLabel?: string) {
    const res = timelineResult.value
    const names = team.value
      .map((m) => (m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : null))
      .filter(Boolean)
      .join(' / ')
    const entry: CompareEntry = {
      id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      label: customLabel?.trim() || `${names}（${res.dps.toLocaleString()} DPS）`,
      createdAt: new Date().toLocaleTimeString(),
      enemyId: enemyId.value,
      enemyName: enemy.value.name,
      team: JSON.parse(JSON.stringify(team.value)),
      steps: JSON.parse(JSON.stringify(steps.value)),
      summary: {
        dps: res.dps,
        totalDamage: res.totalDamage,
        directDamage: res.directDamage,
        resonanceDamage: res.resonanceDamage,
        stunWindowDamage: res.stunWindowDamage,
        totalSeconds: res.totalSeconds,
        stunCount: res.stunCount,
        resonanceCount: res.resonanceCount,
        phaseTransitionActive: res.phaseTransitionActive,
        slotDamage: { ...res.slotDamage },
        slotShare: { ...res.slotShare },
      },
    }
    compareEntries.value = [entry, ...compareEntries.value].slice(0, 12)
  }

  function removeCompareEntry(id: string) {
    compareEntries.value = compareEntries.value.filter((c) => c.id !== id)
  }

  function loadCompareEntry(id: string, goTo: NavPage = 'build') {
    const found = compareEntries.value.find((c) => c.id === id)
    if (!found) return
    enemyId.value = found.enemyId
    team.value = JSON.parse(JSON.stringify(found.team))
    pushUndo()
    steps.value = JSON.parse(JSON.stringify(found.steps))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
  }

  function clearCompareEntries() {
    compareEntries.value = []
  }

  async function runLoadoutRankingForSlot(slot: number): Promise<CharacterLoadoutRankingResult | null> {
    return callWorker<CharacterLoadoutRankingResult | null>(
      'rank_loadout',
      {
        team: team.value,
        slot,
        steps: steps.value,
        enemyId: enemyId.value,
        formulaConfig: formulaConfig.value,
      },
      () =>
        rankLoadoutForSlot({
          team: team.value,
          slot,
          steps: steps.value,
          enemy: enemy.value,
          formulaConfig: formulaConfig.value,
        }),
    )
  }

  async function publishCurrentToPlaza(meta: {
    title: string
    description: string
    authorName: string
    tags: string[]
  }): Promise<{ item: PlazaRotationItem; backendMode: 'sqlite' | 'local' }> {
    const res = timelineResult.value
    const inv = computeTeamInvestmentCost(team.value)
    const charIds = team.value.map((m) => m.characterId).filter((id): id is string => Boolean(id))
    const elements = Array.from(
      new Set(
        charIds
          .map((id) => CHARACTER_MAP.get(id)?.element)
          .filter((e): e is ElementType => Boolean(e)),
      ),
    )
    const out = await publishToPlaza({
      title: meta.title,
      description: meta.description,
      authorName: meta.authorName || '匿名侦探',
      tags: meta.tags,
      enemyId: enemyId.value,
      enemyName: enemy.value.name,
      team: JSON.parse(JSON.stringify(team.value)),
      steps: JSON.parse(JSON.stringify(steps.value)),
      charIds,
      elements,
      phaseTransition: res.phaseTransitionActive,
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
    })
    plazaRefreshVersion.value += 1
    return out
  }

  async function importPlazaRotation(item: PlazaRotationItem, goTo: NavPage = 'timeline') {
    const wantDet = activeDetectiveId.value
    const otherDet = hiddenDetectiveId.value
    enemyId.value = item.enemyId
    const importedTeam: TeamMemberBuild[] = JSON.parse(JSON.stringify(item.team))
    for (const m of importedTeam) {
      if (m.characterId === otherDet) m.characterId = wantDet
    }
    team.value = importedTeam
    pushUndo()
    const importedSteps: RotationStep[] = JSON.parse(JSON.stringify(item.steps))
    steps.value = importedSteps.map((s) => ({
      ...s,
      actionId: remapDetectiveActionId(s.actionId, otherDet, wantDet),
    }))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    activePage.value = goTo
    await recordPlazaImport(item.id)
    plazaRefreshVersion.value += 1
  }

  function addPlazaToCompare(item: PlazaRotationItem) {
    const entry: CompareEntry = {
      id: `cmp_plaza_${item.id}_${Date.now()}`,
      label: `[广场] ${item.title}`,
      createdAt: item.authorName,
      enemyId: item.enemyId,
      enemyName: item.enemyName,
      team: JSON.parse(JSON.stringify(item.team)),
      steps: JSON.parse(JSON.stringify(item.steps)),
      summary: {
        dps: item.dps,
        totalDamage: item.totalDamage,
        directDamage: item.directDamage,
        resonanceDamage: item.resonanceDamage,
        stunWindowDamage: item.stunWindowDamage,
        totalSeconds: item.totalSeconds,
        stunCount: item.stunCount,
        resonanceCount: item.resonanceCount,
        phaseTransitionActive: item.phaseTransition,
        slotDamage: {},
        slotShare: { ...item.slotShare },
      },
    }
    compareEntries.value = [entry, ...compareEntries.value].slice(0, 12)
  }

  function compactSteps() {
    pushUndo()
    steps.value = compactRotationSteps(steps.value, formulaConfig.value)
  }

  function clearSteps() {
    pushUndo()
    steps.value = []
    cursorTick.value = 0
    selectedStepId.value = null
  }

  function refreshStrategiesForCurrentTeam() {
    strategies.value = generateDefaultStrategiesForTeam(team.value, strategyTargetSec.value)
    activeStrategyIndex.value = 0
  }

  async function runAllStrategies() {
    strategyRunning.value = true
    try {
      const res = await callWorker<StrategySimulationResult[]>(
        'evaluate_strategies',
        {
          team: team.value,
          enemyId: enemyId.value,
          formulaConfig: formulaConfig.value,
          targetDurationSec: strategyTargetSec.value,
        },
        () => evaluateTeamStrategies(team.value, enemy.value, formulaConfig.value, strategyTargetSec.value),
      )
      strategyResults.value = res
      strategies.value = res.map((r) => r.strategy)
      activeStrategyIndex.value = 0
    } finally {
      strategyRunning.value = false
    }
  }

  async function runActiveStrategy() {
    if (!activeStrategy.value) return
    strategyRunning.value = true
    try {
      const strat = activeStrategy.value
      const res = await callWorker<StrategySimulationResult>(
        'simulate_strategy',
        {
          team: team.value,
          strategy: strat,
          enemyId: enemyId.value,
          formulaConfig: formulaConfig.value,
        },
        () => simulateStrategy(team.value, strat, enemy.value, formulaConfig.value),
      )
      const list = [...strategyResults.value]
      const idx = list.findIndex((r) => r.strategy.id === strat.id)
      if (idx >= 0) list[idx] = res
      else list.unshift(res)
      strategyResults.value = list
    } finally {
      strategyRunning.value = false
    }
  }

  function applyStrategyToManualTimeline(sim: StrategySimulationResult) {
    pushUndo()
    steps.value = JSON.parse(JSON.stringify(sim.steps))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    strategyModalOpen.value = false
    activePage.value = 'timeline'
  }

  async function runBoxOptimizer() {
    optimizerRunning.value = true
    try {
      const req: OptimizerRequest = {
        box: activeBox.value,
        enemyId: enemyId.value,
        lockedCharacterIds: optimizerOptions.lockedCharacterIds,
        bannedCharacterIds: optimizerOptions.bannedCharacterIds,
        targetDurationSec: optimizerOptions.targetDurationSec,
        enforceUniqueGear: optimizerOptions.enforceUniqueGear,
        topK: optimizerOptions.topK,
        formulaConfig: formulaConfig.value,
      }
      optimizerResult.value = await callWorker<OptimizerResult>('optimize_box', req, () =>
        optimizeFromPlayerBox(req),
      )
    } finally {
      optimizerRunning.value = false
    }
  }

  function loadCandidateIntoWorkspace(candidateIndex: number, goTo: 'build' | 'timeline' = 'timeline') {
    const cand = optimizerResult.value?.candidates[candidateIndex]
    if (!cand) return
    team.value = JSON.parse(JSON.stringify(cand.team))
    pushUndo()
    steps.value = JSON.parse(JSON.stringify(cand.steps))
    cursorTick.value = 0
    selectedStepId.value = steps.value[0]?.id ?? null
    strategies.value = generateDefaultStrategiesForTeam(team.value, strategyTargetSec.value)
    activePage.value = goTo
  }

  function computeSlotSubstatWeights(slot: number): Array<{
    key: keyof SubstatAllocation
    label: string
    dpsGain: number
    normalized: number
  }> {
    const baseDps = timelineResult.value.dps
    if (baseDps <= 0) return []
    const items: Array<{ key: keyof SubstatAllocation; label: string; dpsGain: number; normalized: number }> = []
    for (const key of Object.keys(SUBSTAT_UNIT_VALUES) as Array<keyof SubstatAllocation>) {
      const cloned = team.value.map((m) =>
        m.slot === slot ? { ...m, substats: { ...m.substats, [key]: (m.substats[key] ?? 0) + 3 } } : m,
      )
      const sim = simulateTimeline(cloned, steps.value, enemy.value, formulaConfig.value)
      const gain = Math.max(0, sim.dps - baseDps)
      items.push({ key, label: SUBSTAT_UNIT_VALUES[key].label, dpsGain: gain, normalized: 0 })
    }
    const maxGain = Math.max(...items.map((i) => i.dpsGain), 0)
    return items
      .map((i) => ({ ...i, normalized: maxGain > 0 ? Number(((i.dpsGain / maxGain) * 100).toFixed(1)) : 0 }))
      .sort((a, b) => b.dpsGain - a.dpsGain)
  }

  async function persistActiveBox() {
    const box = activeBox.value
    if (!box) return
    box.updatedAt = new Date().toISOString()
    await storage.saveBox(box)
  }

  async function saveCurrentPlan(title: string, note = '') {
    const plan: SavedRotationPlan = {
      id: `plan_${Date.now()}`,
      title: title.trim() || '未命名排轴方案',
      note,
      enemyId: enemyId.value,
      team: JSON.parse(JSON.stringify(team.value)),
      steps: JSON.parse(JSON.stringify(steps.value)),
      dps: timelineResult.value.dps,
      totalDamage: timelineResult.value.totalDamage,
      updatedAt: new Date().toISOString(),
    }
    await storage.savePlan(plan)
    savedPlans.value = await storage.loadPlans()
  }

  function loadSavedPlan(plan: SavedRotationPlan) {
    enemyId.value = plan.enemyId
    team.value = JSON.parse(JSON.stringify(plan.team))
    pushUndo()
    steps.value = JSON.parse(JSON.stringify(plan.steps))
    cursorTick.value = 0
    activePage.value = 'timeline'
  }

  async function deleteSavedPlan(id: string) {
    await storage.deletePlan(id)
    savedPlans.value = await storage.loadPlans()
  }

  async function persistFormulaConfig() {
    await storage.saveFormulaConfig(formulaConfig.value)
  }

  async function initFromIndexedDb() {
    if (initialized.value) return
    initialized.value = true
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
      await storage.saveBox(boxes.value[0])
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
    // Sync Detective gender preference on startup (e.g. if user chose Male Detective)
    if (detectiveGender.value === 'male') {
      await setDetectiveGender('male')
    }
    // Pre-populate initial strategy comparison
    strategyResults.value = evaluateTeamStrategies(
      team.value,
      enemy.value,
      formulaConfig.value,
      strategyTargetSec.value,
    )
  }

  // Keep strategy templates synced when team character composition changes
  watch(
    () => team.value.map((m) => m.characterId).join(','),
    () => {
      refreshStrategiesForCurrentTeam()
    },
  )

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
    strategyModalOpen,
    publishModalOpen,
    plazaRefreshVersion,
    clipboardStep,
    compareEntries,
    addCurrentToCompare,
    removeCompareEntry,
    loadCompareEntry,
    clearCompareEntries,
    runLoadoutRankingForSlot,
    publishCurrentToPlaza,
    importPlazaRotation,
    addPlazaToCompare,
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
    cursorHud,
    baselineSnapshot,
    insertActionAtCursor,
    insertComboAtCursor,
    deleteStep,
    updateStep,
    moveStepTick,
    copySelectedStep,
    pasteStepAtCursor,
    compactSteps,
    clearSteps,
    strategyTargetSec,
    strategies,
    activeStrategyIndex,
    activeStrategy,
    strategyResults,
    strategyRunning,
    runAllStrategies,
    runActiveStrategy,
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
    optimizerResult,
    runBoxOptimizer,
    loadCandidateIntoWorkspace,
    computeSlotSubstatWeights,
    persistFormulaConfig,
    initFromIndexedDb,
    CHARACTER_MAP,
  }
}
