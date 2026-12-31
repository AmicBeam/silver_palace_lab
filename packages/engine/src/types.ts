export type ElementType = '重力' | '辐射' | '燃烧' | '电激' | '凝结' | '纯化' | '腐化'
export type ProfessionType = '英雄' | '护卫' | '凶手' | '亡者' | '救星' | '证人'
export const COMBAT_ROLE_TAGS = [
  '战技输出', '谐振输出',
  '破势压制', '战技压制', '谐振压制',
  '战场支援', '战技支援', '谐振支援',
  '生存治疗', '战技治疗', '谐振治疗',
] as const
export type CombatRoleTag = (typeof COMBAT_ROLE_TAGS)[number]

export type SkillType =
  | 'BasicAttack'
  | 'ChargeAttack'
  | 'SelfSkill'
  | 'Ultimate'
  | 'ChainSkill'
  | 'Execution'
  | 'AssistantAttack'
  | 'Parry'
  | 'Dodge'

export type DamagePipeline =
  | 'normal_direct'
  | 'followup_direct'
  | 'element_abnormal'
  | 'abnormal_dot'
  | 'normal_dot'
  | 'true_damage'
  | 'heal'

export type ResonanceDamagePipeline = Extract<DamagePipeline, 'element_abnormal' | 'abnormal_dot'>

export type GearSlot = '头部' | '项链' | '副武器' | '饰品'

export interface StatMap {
  hp: number
  atk: number
  def: number
  baseHp: number
  baseAtk: number
  baseDef: number
  hpPct: number
  atkPct: number
  defPct: number
  flatHp: number
  flatAtk: number
  flatDef: number
  critRate: number
  critDmg: number
  ampRate: number
  ampMult: number
  stunDmgBonus: number
  ultChargeEff: number
  breakBoost: number
  allDmg: number
  basicDmg: number
  chargeDmg: number
  skillDmg: number
  ultDmg: number
  chainDmg: number
  execDmg: number
  assistantDmg: number
  multiplierBonus: number
  chainMultiplier?: number
  elementDamageDeepening?: Partial<Record<ElementType, number>>
  finalDmgPct: number
  finalDmgFlat: number
  damageDeepening?: number
  resonancePen?: number
  defIgnore: number
  resPen: Partial<Record<ElementType, number>>
  elemDmg: Record<ElementType, number>
  resonanceBurst: number
  resonanceEfficiency?: number
  stunGainRate?: number
  dropletEff: number
  healBonus?: number
  receivedHealBonus?: number
}

export interface WeaponResourceDef {
  mode: string
  name: string
  max: number
  initial: number
  regenPerSec: number
  secondaryName?: string
  secondaryMax?: number
  secondaryInitial?: number
  secondaryRegenPerSec?: number
  reserveName?: string
  reserveMax?: number
  auxiliaryName?: string
  auxiliaryMax?: number
  auxiliaryInitial?: number
  auxiliaryRegenPerSec?: number
  auxiliaryBackstageRegenPerSec?: number
}

export type WeaponResourceTrack = 'primary' | 'secondary' | 'auxiliary' | 'reserve'

export interface WeaponResourceChange {
  track: WeaponResourceTrack
  min?: number
  max?: number
  maxExclusive?: number
  delta?: number
  set?: number
  /** When the resource changes, relative to the beginning of the move. */
  tick?: number
}

export interface CombatAffixRule {
  id: number
  event: 'battle' | 'cast' | 'hit' | 'beforeHit' | 'parry' | 'dodge' | 'heal' | 'shield' | 'resonance' | 'taken' | 'kill' | 'stamina'
  types?: string[]
  skills?: string[]
  damageIds?: number[]
  element?: ElementType
  normal?: boolean
  targetBelow?: number
  scope?: 'self' | 'team' | 'allies' | 'target'
  ticks?: number | null
  layers?: number
  count?: number
  stats: Record<string, number>
}

export interface CombatAffixes {
  static: Record<string, number>
  team: Record<string, number>
  events: CombatAffixRule[]
}

export interface CharacterConstellation {
  level: number
  name: string
  desc: string
  combatAffixes?: CombatAffixes
}

export interface CharacterDef {
  id: string
  numericId: number
  code: string
  name: string
  element: ElementType
  profession: ProfessionType
  roleTag: CombatRoleTag | ''
  roleTags?: CombatRoleTag[]
  title?: string
  rarity: number
  banner?: 'limited' | 'standard'
  avatarUrl: string
  elementIconUrl: string
  professionIconUrl: string
  skillIcons: Record<string, string>
  rawBase: { hp: number; atk: number; def: number }
  statsLv80: {
    hp: number
    atk: number
    def: number
    critRate: number
    critDmg: number
    ampRate: number
    ampMult: number
    stunDmgBonus: number
    ultChargeEff: number
    breakBoost: number
  }
  talentAttributes: Record<string, number[]>
  nonBreakCoefficient: number
  ultMax: number
  weaponResource: WeaponResourceDef
  constellations: CharacterConstellation[]
}

export interface MotiveDef {
  id: string
  name: string
  rarity: number
  profession: ProfessionType
  iconUrl: string
  professionIconUrl: string
  substatKey: string
  substatLabel: string
  motiveType?: number
  substatLevels?: [key: string, values: number[]][]
  statsLv80: { hp: number; atk: number }
  rawBase: { hp: number; atk: number }
  refinements: Array<{
    level: number
    name: string
    desc: string
    passiveBonuses: Record<string, number>
    params?: number[]
    affixIds?: number[]
    combatAffixes?: CombatAffixes
  }>
}

export interface SuitThreshold {
  stat: string
  minValue: number
  inclusive?: boolean
  desc: string
}

export interface SuitDef {
  id: string
  name: string
  iconUrl: string
  effectText: string
  fourPieceBonuses: Record<string, number>
  params?: number[]
  threshold: SuitThreshold | null
}

export interface RevelationSubstat {
  key: string
  label: string
  levels: number[]
}

export interface RevelationDef {
  id: string
  name: string
  iconUrl: string
  level: number
  rarity: number
  familyId: string
  affixId: number
  equipmentAffix?: [key: string, value: number] | null
  enchantmentPools?: number[]
  mainStat: { key: string; label: string; value: number }
  substats: RevelationSubstat[]
  passiveText: string
  passiveBonuses: Record<string, number>
}

export interface RevelationResearchEntry {
  id: string
  level: number
}

export type RevelationResearch = Array<RevelationResearchEntry | null>

export interface ActionHitTiming {
  damageId?: number
  tick: number
  scales: number[]
  reactorGain?: number
  ultGain?: number
  stunGain?: number
  pipeline?: DamagePipeline
  source?: 'attack' | 'defense' | 'maxHp' | 'targetMaxHp'
  flat?: number[]
}

export interface ActionDef {
  id: string
  skillId: string
  characterId: string
  name: string
  shortName: string
  skillType: SkillType
  pipeline: DamagePipeline
  element: ElementType
  isAssistantAttack: boolean
  hitCount: number
  scalesLv1To20: number[]
  durationTicks: number
  baseValidHitTimeSec: number
  hitstopSec: number
  durationSource: 'unpacked_estimate' | 'unpacked_clock' | 'placeholder' | 'measured'
  durationTimingEstimated?: boolean
  reactorCost: number
  ultCost: number
  staminaCost: number
  /** Delay before a stamina refund, measured in battle ticks. */
  staminaRecoveryTick?: number
  /** Input tick for a dodge built into this action, relative to its start. */
  dodgeStaminaSpendTick?: number
  /** Minimum stamina checked separately from the amount spent. */
  staminaThreshold?: number
  cooldownTicks: number
  reactorGain: number
  ultGain: number
  resonanceGain: number
  resonanceByHitLevel?: number[][]
  stunGain: number
  stunHits?: number[]
  /** DT_DamageInfo per-hit pursuit coefficient, base resonance and damage weight. */
  buildupHits?: Array<[pursuit: number, resonance: number, weight: number]>
  buildupHitTicks?: number[]
  /** Verified hit offsets, per-level scales and hit grants, ordered like sourceIds. */
  directHitTimings?: ActionHitTiming[]
  /** Known hit packets with unknown offsets, distributed over the action's battle duration. */
  /** When already launched packets survive an interruption, these are their launch offsets. */
  hitSpawnTicks?: number[]
  estimatedDirectHits?: Array<Omit<ActionHitTiming, 'tick'>>
  /** Cinematic hit offsets have already been converted to the battle clock. */
  hitTimingClock?: 'battle'
  /** Hit times assume the modeled target stays in range for the attack's expected scans. */
  hitTimingEstimated?: boolean
  /** A lingering attack can hit after the caster's action ends. */
  hitsContinueAfterAction?: boolean
  teamBuff?: {
    name: string
    durationTicks: number
    summary: string
    effects: { damageDeepening?: number; elemDmg?: Partial<Record<ElementType, number>> }
    afterLastHit?: boolean
  }
  teamShield?: { name: string; durationTicks: number; summary: string }
  requiresStunned: boolean
  requiresEnemyAttack?: boolean
  locksForeground?: boolean
  canWeaveIntoBasic?: boolean
  chargeStages?: Array<{ level: number; startTick: number }>
  isComboStarter: boolean
  requiredPrevSkillIds: string[]
  /** Alternative predecessors distinguished by action ID when they share a game skill ID. */
  requiredPrevActionIds?: string[]
  requiredConstellation?: number
  enforceCombo?: boolean
  /** Follow-up input window relative to the previous action's start, in timeline ticks. */
  followUpWindows?: Record<string, { start: number; end: number; preferred: number }>
  combatUnavailableReason?: string
  stateGate?: { id: string; name: string; active: boolean }
  inputKey: string
  /** Alternative actions resolved together when their displayed inputs differ. */
  inputGroup?: string
  /** Explain why this action is not the current branch of a shared input. */
  inputBranchReason?: string
  ashleyMode?: 'normal' | 'flare'
  weaponResources?: WeaponResourceChange[]
  gunaPractice?: boolean
  /** Input window for converting Study Preview into Research Results. */
  gunaPracticeWindow?: { startTick: number; endTick: number; enthusiasm?: number }
  suppressRegenTrack?: WeaponResourceTrack
  chargeTicks?: number
  /** Battle-clock speed during the visual hold. Releases and already-running actions keep their normal timing. */
  slowChargeRate?: number
  cinematicPauseSec?: number
  /** Maximum number of ticks a teammate's ongoing action can advance during this pause. */
  timeStopMaskTicks?: number
  foregroundReleaseTicks?: number
  /** Confirmed initial switch lock for an ordinary action, in action ticks. */
  foregroundSwitchLockTicks?: number
  /** Runtime intervals for switching out while the current action continues. End ticks are exclusive. */
  coaxialWindows?: Array<[startTick: number, endTick: number]>
  switchTimingEstimated?: boolean
  comboSource: 'dt_command' | 'heuristic'
  iconUrl: string
  sourceIds: string[]
}

export interface CatalystDef {
  id: string
  name: string
  iconUrl?: string
  element: ElementType | '通用'
  tags: string[]
  durationSec: number
  desc: string
  simulationNote?: string
  effects: {
    allDmg?: number
    atkPct?: number
    critRate?: number
    ampRate?: number
    defIgnore?: number
    allResPen?: number
    reactorRefundPct?: number
    reactorGainOnHit?: number
    reactorGainOnResonance?: number
    resonanceRateBonus?: number
    blockStunAndResonance?: boolean
  }
}

export interface EnemyDef {
  /** Synchronized targets. HP, stun and resonance thresholds below are per enemy. */
  targetCount?: 1 | 2
  id: string
  name: string
  category: string
  level: number
  maxHp?: number
  baseDef: number
  def: number
  maxStun: number
  /** ParrySuccessBleedValue, reactor liquid from a successful parry. */
  parryReactorGain?: number
  /** DEF_Stun_Sub_Rate, normalized to a fraction. */
  stunResistance?: number
  stunVulnerability?: number
  unstunnedDamageReduction?: number
  stunDurationSec: number
  /** The damage window that follows the initial stun on supported enemies. */
  weakDurationSec?: number
  stunRecoverDelaySec: number
  /** Time after an execution before the entire team can execute again. */
  executionCooldownSec?: number
  executionStunReductionSec?: number
  executionKillReductionSec?: number
  resonanceThreshold: number
  abnormalRes: number
  critRes: number
  resistances: Record<ElementType, number>
  envTeamAtkPct: number
  envChainDamageBuff?: { amount: number; durationSec: number }
  initialFullUlt?: boolean
  note: string
}

export interface SubstatAllocation {
  critRate: number
  critDmg: number
  atkPct: number
  flatAtk: number
  hpPct: number
  defPct: number
  elemDmg: number
  allDmg: number
  ampRate: number
  ampMult: number
  ultChargeEff: number
  stunDmgBonus: number
  breakBoost: number
}

export interface TeamMemberBuild {
  slot: number
  characterId: string | null
  level: number
  constellation: number
  breakStage?: number
  skillLevels: {
    basic: number
    skill: number
    ultimate: number
    chain: number
  }
  motiveId: string | null
  motiveRefinement: number
  motiveLevel?: number
  motiveBreakStage?: number
  suitId: string | null
  suitPieceCount: number
  revelationId: string | null
  revelationResearch?: RevelationResearch
  revelationStudyLevels: [number, number, number]
  catalystIds?: string[]
  gearIds?: string[]
  gearRefinements?: Partial<Record<GearSlot, number>>
  /** Legacy saved builds carried manual rolls. */
  substats?: Partial<SubstatAllocation>
  /** Number of unlocked nodes for each talent attribute. */
  talentLevels?: Record<string, number>
  talentNodeIds?: number[]
  /** Default for attribute counts absent from older builds. */
  enableTalents: boolean
}

export interface FormulaConfig {
  offensiveAssist?: boolean
  offFieldUltShareRatio: number
  useEnhancedAmplitude: boolean
  includeHitstopInDuration: boolean
  /** Legacy opening charge for the first occupied slot. Per-character values take precedence. */
  initialReactorEnergy?: number
  initialRotationResources?: RotationStartResources
  /** Battle-clock ticks at which the active character takes an enemy hit. */
  incomingHitTicks?: number[]
  /** Optional fraction of maximum HP lost per scheduled hit, before named talent mitigation. */
  incomingHitHpFraction?: number
  maxTeamCatalystPower?: number
  /** Record per-action inspection data for an interactive timeline replay. */
  captureActionDetails?: boolean
}

export type RotationMode = 'single' | 'repeatable' | 'cycle' | 'opening_cycle'
export type RotationResource = 'ultimate' | 'reactor' | WeaponResourceTrack
export type RotationStartResources = Record<string, Partial<Record<RotationResource, number>>>
export type RotationResourceState = Array<Record<RotationResource, number>>

export interface RotationSettings {
  offensiveAssist?: boolean
  mode: RotationMode
  /** Display-clock position separating the opening from the repeated section. */
  cycleStartTick?: number
  startResources?: RotationStartResources
  stopAtKill?: boolean
  /** Saved share durations use the battle clock after execution pauses. */
  executionClock?: true
}

export interface RotationResourceBalance {
  characterId: string
  slot: number
  resource: RotationResource
  start: number
  end: number
}

export interface RotationStep {
  id: string
  slot: number
  actionId: string
  startTick: number
  timeBasis?: 'visual' | 'display' | 'battle'
  durationTicksOverride?: number
  detachAtRelease?: boolean
  interruptAtTicks?: number
  matchedRuleId?: string
  matchedRuleLabel?: string
  comboId?: string
}

export interface DamageBreakdown {
  targetCount?: 2
  pipeline: DamagePipeline
  sourceStat: number
  defenseRatio: number
  postDefBase: number
  effectiveScale: number
  generalDmgMult: number
  elemDmgMult: number
  resNetMult: number
  critOrAmpMult: number
  stage2Mult: number
  stage3FinalMult: number
  expectedDamage: number
  nonCritDamage: number
  critDamage: number
  nonBreakDamage?: number
}

export interface ActiveBuffInfo {
  id: string
  name: string
  sourceSlot: number
  sourceName: string
  endTick: number
  summary: string
}

export interface TimelineDirectHit {
  pipeline: DamagePipeline
  sourceSlot?: number
  sourceName?: string
  sourceElement?: ElementType
  /** Damage from a lingering effect, independent of the initiating action's own hits. */
  backgroundEffect?: string
  resonanceGain?: number
  tick: number
  visualTick: number
  damage: number
  effectiveScale: number
  nonCritDamage: number
  critDamage: number
  isStunned: boolean
  calculation?: ActionDamageCalculation
}

export interface ActionDamageCalculation {
  stats: StatMap
  buffs: ActiveBuffInfo[]
  breakdown: DamageBreakdown
  baseScale: number
  flatSkillDamage: number
  targetDamageTakenPct: number
}

export interface TimelineHealthChange {
  kind: 'cost' | 'heal'
  tick: number
  visualTick: number
  targetSlot: number
  targetName: string
  before: number
  after: number
  maxHp: number
  overheal: number
}

export interface TimelineEventResult {
  healthChanges?: TimelineHealthChange[]
  stepId: string
  slot: number
  characterId: string
  characterName: string
  actionId: string
  actionName: string
  shortName: string
  skillType: SkillType
  element: ElementType
  startTick: number
  endTick: number
  durationTicks: number
  visualStartTick?: number
  visualEndTick?: number
  detachDurationTicks?: number
  interruptDurationTicks?: number
  pendingDetachFollowUp?: boolean
  damage: number
  chargePreparation?: boolean
  resumedComboFrom?: string
  breakdown: DamageBreakdown
  calculation?: ActionDamageCalculation
  directHits?: TimelineDirectHit[]
  isStunnedHit: boolean
  reactorBefore: number
  reactorAfter: number
  reactorPayment?: { slot: number; characterName: string; before: number; after: number }
  ultBefore: number
  ultAfter: number
  stunBefore: number
  stunAfter: number
  stunApplied: number
  stunPotentialWhileStunned: number
  resonanceBuildup?: {
    before: number
    hits: Array<{ visualTick: number; gain: number; after: number }>
  }
  triggeredResonance?: {
    element: ElementType
    effectName: string
    damage: number
    hits?: Array<{ tick: number; damage: number; isStunned: boolean }>
  }
  warnings: string[]
  weaponResourceBlocked?: boolean
  selfCheckNote?: string
  matchedRuleId?: string
  matchedRuleLabel?: string
  activeBuffs: ActiveBuffInfo[]
  ammoSpent?: number
  ashleyQuenchEndTick?: number
}

export interface TimelineResonanceHit {
  tick: number
  visualTick: number
  damage: number
  effectiveScale: number
  isStunned: boolean
}

export interface TimelineResonanceEvent {
  targetCount?: 2
  absorbedPoints?: number
  id: string
  stepId: string
  slot: number
  element: ElementType
  effectName: string
  pipeline: ResonanceDamagePipeline
  triggerTick: number
  visualTick: number
  damage: number
  hits: TimelineResonanceHit[]
  panel: {
    attack: number
    contributors: Array<{ slot: number; points: number }>
    ampRate: number
    ampMult: number
    effectiveAmpRate: number
    expectedAmpMult: number
    generalDmgMult: number
    elemDmgMult: number
    resNetMult: number
    abnormalResMult: number
    finalDmgMult: number
    finalDmgFlat: number
    targetDamageTakenPct: number
    stunVulnerability: number
    unstunnedDamageReduction: number
    overflowResonance: number
  }
  activeBuffs: ActiveBuffInfo[]
}

export interface CursorHudState {
  tick: number
  visualTick?: number
  timeSec: number
  activeSlot: number
  /** Earliest battle tick for another ordinary switch. */
  switchReadyTick?: number
  morganeFlowerSlots?: number[]
  enemyStun: number
  enemyMaxStun: number
  enemyStunned: boolean
  enemyStunLocked?: boolean
  enemyStunStartTick: number
  enemyStunPhaseEndTick: number
  enemyWeakened: boolean
  enemyStunEndTick: number
  enemyStunDurationTicks: number
  enemyExecutionAvailable: boolean
  enemyExecutionUsed: boolean
  enemyDefeated?: boolean
  executionReadyTick: number
  enemyStunLockEndTick: number
  enemyStunRemainSec: number
  /** Estimated direct-hit vulnerability for the active member (100 at neutral). */
  enemyVulnerabilityPct: number
  enemyResonance: Record<ElementType, number>
  enemyResonanceThreshold: number
  /** The active character's reactor. Use slotReactor for a specific character. */
  reactorEnergy: number
  reactorMax: number
  reactorPips: number
  slotReactor: number[]
  slotHealthRatio: number[]
  distinctElements: ElementType[]
  teamStamina: number
  teamStaminaMax: number
  staminaResumeTick: number
  slotUlt: number[]
  slotUltMax: number[]
  slotResource: number[]
  slotResourceMax: number[]
  slotSecondaryResource: number[]
  slotSecondaryResourceMax: number[]
  slotReserveResource: number[]
  slotReserveResourceMax: number[]
  slotAuxiliaryResource: number[]
  slotAuxiliaryResourceMax: number[]
  slotResourceRates: Record<WeaponResourceTrack, number[]>
  activeBuffs: ActiveBuffInfo[]
}

export interface TimelineBuffSpan {
  id: string
  name: string
  sourceSlot: number
  sourceName: string
  targetSlot: number | 'team'
  sharedAcrossSources?: boolean
  startTick: number
  endTick: number
  summary: string
  color: string
}

export type UltimateEnergyChange =
  | { cost: number }
  | { gain: number; efficiencyBonus?: number }

export interface UltimateEnergyTrace {
  opening: number
  capacity: number
  currentEfficiency: number
  changes: UltimateEnergyChange[]
}

export interface RotationSegmentMetrics {
  dps: number
  totalSeconds: number
  totalDamage: number
  directDamage: number
  resonanceDamage: number
  slotDamage: Record<number, number>
}

export interface TimelineResult {
  totalTicks: number
  visualTotalTicks?: number
  timeStopIntervals?: TimeStopInterval[]
  totalSeconds: number
  totalDamage: number
  directDamage: number
  resonanceDamage: number
  stunWindowDamage: number
  dps: number
  distinctElements: ElementType[]
  stunCount: number
  resonanceCount: number
  slotDamage: Record<number, number>
  slotShare: Record<number, number>
  events: TimelineEventResult[]
  resonances: TimelineResonanceEvent[]
  buffSpans: TimelineBuffSpan[]
  snapshots: CursorHudState[]
  warnings: Array<{ tick: number; stepId?: string; message: string }>
  enemyKill?: { maxHp: number; tick: number | null }
  executionKillReductionTicks?: number
  initialCooldowns?: Array<Partial<Record<SkillType, number>>>
  ultimateEnergyTraces?: Record<number, UltimateEnergyTrace>
  rotationSegments?: { opening: RotationSegmentMetrics; cycle: RotationSegmentMetrics }
  rotationBalance?: {
    resources: RotationResourceBalance[]
    sustainable: boolean
    carryoverStable?: boolean
    repeatability?: { rounds: number; warnings: TimelineResult['warnings']; resourceNotes?: string[] }
  }
}

export interface TimeStopInterval {
  stepId: string
  startTick: number
  endTick: number
  execution?: true
  /** A paused slice of a slow hold on the 0.1 s battle-clock grid. */
  slowRate?: number
}

export interface ComboStepRef {
  skillType: SkillType
  index?: number
  actionId?: string
  label: string
}

export interface CharacterComboDef {
  id: string
  characterId: string
  name: string
  roleTag: 'burst' | 'loop' | 'opener' | 'stun' | 'execute'
  description: string
  steps: ComboStepRef[]
}

export type RulePhase = 'opening' | 'stun_window' | 'normal' | 'fallback'

export type RuleConditionType =
  | 'always'
  | 'enemy_stunned'
  | 'enemy_stun_ratio_below'
  | 'reactor_pips_at_least'
  | 'ult_ready'
  | 'skill_cd_ready'
  | 'buff_missing_or_expiring'
  | 'time_below'

export interface StrategyCondition {
  type: RuleConditionType
  value?: number
  buffId?: string
}

export interface StrategyRule {
  id: string
  priority: number
  enabled: boolean
  phase: RulePhase
  slot: number
  conditions: StrategyCondition[]
  comboId?: string
  actionId?: string
  cancelPolicy: 'finish_action' | 'immediate_switch'
  note: string
}

export interface TeamStrategy {
  id: string
  name: string
  archetype: 'stun_burst' | 'quickswap_chain' | 'hypercarry_loop' | 'custom'
  description: string
  targetDurationSec: number
  rules: StrategyRule[]
}

export interface StrategySimulationResult {
  strategy: TeamStrategy
  steps: RotationStep[]
  timeline: TimelineResult
  ruleHits: Record<string, number>
  holdResourcesForStun?: boolean
  allowComboResumes?: boolean
  stunCycleCompleted?: boolean
  rotationSettings?: RotationSettings
  searchLimitTicks?: number
}

export interface OwnedCharacterItem {
  characterId: string
  level: number
  constellation: number
  skillLevel: number
}

export interface OwnedMotiveItem {
  uid: string
  motiveId: string
  refinement: number
}

export interface OwnedRevelationItem {
  uid: string
  revelationId: string
  studyLevels: [number, number, number]
  research?: RevelationResearch
  /** An individually recorded copy keeps its own rarity and study levels. */
  fixedRarity?: boolean
}

export interface OwnedSuitGearItem {
  uid: string
  gearId?: string
  refinement?: number
  suitId?: string
  slot?: GearSlot
  qualityTier?: 'starter' | 'standard' | 'endgame'
  substats?: Partial<SubstatAllocation>
}

export interface WarehouseLoadoutMember {
  characterId: string
  motiveId: string
  revelationUid: string
  suitId: string
  catalystIds: string[]
}

export interface PlayerBoxSnapshot {
  id: string
  name: string
  schemaVersion: number
  importSource: 'manual' | 'json' | 'future_api'
  mode: 'quick' | 'exact'
  updatedAt: string
  quickGearRarity?: number
  quickGearLevel?: number
  quickGearRefinement?: number
  revelationResearchLevel?: number | null
  maxCharacterLevel?: number
  quickSubstatTier?: 'starter' | 'standard' | 'endgame'
  characters: OwnedCharacterItem[]
  motives: OwnedMotiveItem[]
  revelations: OwnedRevelationItem[]
  availableSuitIds: string[]
  availableCatalystIds?: string[]
  exactGears: OwnedSuitGearItem[]
  loadoutPresets?: WarehouseLoadoutMember[][]
}

export type RotationObjective = 'repeatable' | 'kill'
export type RotationEditorObjective = RotationObjective | 'opening_cycle'
export type RotationSearchDuration = RotationObjective | number | 'stun_cycle'
export type RotationSearchPolicy = 'assist' | 'standard' | 'damage' | 'break' | 'swap'
export type RotationSearchMode = 'quick' | 'deep'

export interface OptimizerRequest {
  box: PlayerBoxSnapshot
  enemyId: string
  lockedCharacterIds: string[]
  bannedCharacterIds: string[]
  duration?: RotationSearchDuration
  rotationSettings?: RotationSettings
  /** Fixed duration used by existing callers that omit duration. */
  targetDurationSec?: number
  enforceUniqueGear: boolean
  /** Reserve each motive type across the recommended lineup or pair of lineups. */
  disallowDuplicateMotives?: boolean
  twoTeams?: boolean
  /** Each team must contain exactly one character with a healing combat tag. */
  requireSurvivalSlot?: boolean
  /** Existing callers that omit the scope retain automatic fallback. */
  searchScope?: 'templates' | 'other'
  rotationPolicy?: RotationSearchPolicy
  searchMode?: RotationSearchMode
  holdResourcesForStun?: boolean
  allowComboResumes?: boolean
  topK: number
  formulaConfig: FormulaConfig
}

export type OptimizerProgress = { expandedBreakerSearch?: true } & (
  | { phase: 'matching' | 'screening' | 'refining'; unit: 'teams' | 'pairs'; completed: number; total: number }
  | { phase: 'ranking'; completed: number; total: number }
)

export interface OptimizerUpgradeHint {
  title: string
  detail: string
  estimatedGainPct: number
}

export interface OptimizerIdleReplacement {
  member: TeamMemberBuild
  dps: number
  totalTicks: number
  sustainable?: boolean
  steps?: RotationStep[]
}

export interface OptimizerCandidate {
  rank: number
  team: TeamMemberBuild[]
  strategy: TeamStrategy
  steps: RotationStep[]
  timeline: TimelineResult
  rotationSettings?: RotationSettings
  stunCycleCompleted?: boolean
  rankingInventory?: { boxId: string }
  gearAssignments: Array<{
    slot: number
    characterName: string
    motiveName: string
    suitName: string
    revelationName: string
  }>
  upgradeHints: OptimizerUpgradeHint[]
  idleReplacements?: OptimizerIdleReplacement[]
}

export interface OptimizerStandings {
  candidates: OptimizerCandidate[]
  draft?: OptimizerCandidate
  pairs?: Array<{ rank: number; harmonicDps: number; teams: [OptimizerCandidate, OptimizerCandidate] }>
}

export interface OptimizerResult extends OptimizerStandings {
  evaluatedTeams: number
  evaluatedStrategies: number
  elapsedMs: number
  canSearchMore?: boolean
  message?: string
}
