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

export type DamagePipeline =
  | 'normal_direct'
  | 'followup_direct'
  | 'element_abnormal'
  | 'abnormal_dot'
  | 'normal_dot'
  | 'true_damage'
  | 'heal'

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
  finalDmgPct: number
  finalDmgFlat: number
  defIgnore: number
  resPen: Partial<Record<ElementType, number>>
  elemDmg: Record<ElementType, number>
  resonanceBurst: number
  resonanceEfficiency?: number
  stunGainRate?: number
  dropletEff: number
  healBonus?: number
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
  auxiliaryName?: string
  auxiliaryMax?: number
  auxiliaryInitial?: number
  auxiliaryRegenPerSec?: number
  auxiliaryBackstageRegenPerSec?: number
}

export type WeaponResourceTrack = 'primary' | 'secondary' | 'auxiliary'

export interface WeaponResourceChange {
  track: WeaponResourceTrack
  min?: number
  max?: number
  delta?: number
  set?: number
  /** When the resource changes, relative to the beginning of the move. */
  tick?: number
}

export interface CharacterDef {
  id: string
  numericId: number
  code: string
  name: string
  element: ElementType
  profession: ProfessionType
  roleTag: CombatRoleTag | ''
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
  ultReactorRefund: number
  normalReactorRefund: number
  weaponResource: WeaponResourceDef
  constellations: Array<{ level: number; name: string; desc: string }>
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
  statsLv80: { hp: number; atk: number }
  rawBase: { hp: number; atk: number }
  refinements: Array<{
    level: number
    name: string
    desc: string
    passiveBonuses: Record<string, number>
  }>
}

export interface SuitThreshold {
  stat: string
  minValue: number
  desc: string
}

export interface SuitDef {
  id: string
  name: string
  iconUrl: string
  effectText: string
  fourPieceBonuses: Record<string, number>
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
  mainStat: { key: string; label: string; value: number }
  substats: RevelationSubstat[]
  passiveText: string
  passiveBonuses: Record<string, number>
}

export interface RevelationAffixDef {
  id: string
  name: string
  description: string
  rarity: number
  characterId: string | null
  attributes: Record<string, number>
  skillLevels: Partial<TeamMemberBuild['skillLevels']>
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
  reactorCost: number
  ultCost: number
  staminaCost: number
  cooldownTicks: number
  reactorGain: number
  ultGain: number
  resonanceGain: number
  stunGain: number
  stunHits?: number[]
  /** DT_DamageInfo per-hit pursuit coefficient, base resonance and damage weight. */
  buildupHits?: Array<[pursuit: number, resonance: number, weight: number]>
  buildupHitTicks?: number[]
  /** Verified hit offsets and per-level scales, ordered like sourceIds. */
  directHitTimings?: Array<{ tick: number; scales: number[] }>
  requiresStunned: boolean
  requiresEnemyAttack?: boolean
  locksForeground?: boolean
  chargeStages?: Array<{ level: number; startTick: number }>
  isComboStarter: boolean
  requiredPrevSkillIds: string[]
  enforceCombo?: boolean
  combatUnavailableReason?: string
  stateGate?: { id: string; name: string; active: boolean }
  inputKey: string
  /** Explain why this action is not the current branch of a shared input. */
  inputBranchReason?: string
  ashleyMode?: 'normal' | 'flare'
  weaponResources?: WeaponResourceChange[]
  ammoDamage?: { bonusPerRound: number; shotScalesLv1To20: number[] }
  suppressRegenTrack?: WeaponResourceTrack
  chargeTicks?: number
  cinematicPauseSec?: number
  timeStopMaskTicks?: number
  foregroundReleaseTicks?: number
  /** Runtime intervals for switching out while the current action continues. End ticks are exclusive. */
  coaxialWindows?: Array<[startTick: number, endTick: number]>
  comboSource: 'dt_command' | 'heuristic'
  iconUrl: string
  sourceIds: string[]
}

export interface CatalystDef {
  id: string
  name: string
  element: ElementType | '通用'
  tags: string[]
  durationSec: number
  desc: string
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
  id: string
  name: string
  category: string
  level: number
  maxHp?: number
  baseDef: number
  def: number
  tenacity: number
  maxStun: number
  /** ParrySuccessBleedValue, shared reactor liquid from a successful parry. */
  parryReactorGain?: number
  /** DEF_Stun_Sub_Rate, normalized to a fraction. */
  stunResistance?: number
  stunVulnerability?: number
  unstunnedDamageReduction?: number
  stunDurationSec: number
  stunRecoverDelaySec: number
  stunRecoveryPerSec?: number
  resonanceThreshold: number
  abnormalRes: number
  critRes: number
  resistances: Record<ElementType, number>
  envTeamAtkPct: number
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
  skillLevels: {
    basic: number
    skill: number
    ultimate: number
    chain: number
  }
  motiveId: string | null
  motiveRefinement: number
  suitId: string | null
  suitPieceCount: number
  revelationId: string | null
  revelationAffixId?: string | null
  revelationStudyLevels: [number, number, number]
  catalystIds?: string[]
  gearIds?: string[]
  /** Legacy saved builds carried manual rolls. */
  substats?: Partial<SubstatAllocation>
  /** Number of unlocked nodes for each talent attribute. */
  talentLevels?: Record<string, number>
  /** Default for attribute counts absent from older builds. */
  enableTalents: boolean
}

export interface FormulaConfig {
  offFieldUltShareRatio: number
  useEnhancedAmplitude: boolean
  includeHitstopInDuration: boolean
  initialReactorEnergy?: number
  initialRotationResources?: RotationStartResources
  maxTeamCatalystPower?: number
  durationOverrides: Record<string, number>
}

export type RotationMode = 'single' | 'repeatable' | 'cycle'
export type RotationResource = 'ultimate' | WeaponResourceTrack
export type RotationStartResources = Record<string, Partial<Record<RotationResource, number>>>
export type RotationResourceState = Array<Record<RotationResource, number>>

export interface RotationSettings {
  mode: RotationMode
  startResources?: RotationStartResources
  stopAtKill?: boolean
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
  timeBasis?: 'visual' | 'display'
  durationTicksOverride?: number
  matchedRuleId?: string
  matchedRuleLabel?: string
  comboId?: string
}

export interface DamageBreakdown {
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
  tick: number
  visualTick: number
  damage: number
  effectiveScale: number
  nonCritDamage: number
  critDamage: number
  isStunned: boolean
}

export interface TimelineEventResult {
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
  damage: number
  breakdown: DamageBreakdown
  directHits?: TimelineDirectHit[]
  isStunnedHit: boolean
  reactorBefore: number
  reactorAfter: number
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
  id: string
  stepId: string
  slot: number
  element: ElementType
  effectName: string
  triggerTick: number
  visualTick: number
  damage: number
  hits: TimelineResonanceHit[]
  panel: {
    attack: number
    teamAvgResonanceBurst: number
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
    overflowMult: number
  }
  activeBuffs: ActiveBuffInfo[]
}

export interface CursorHudState {
  tick: number
  visualTick?: number
  timeSec: number
  activeSlot: number
  enemyStun: number
  enemyMaxStun: number
  enemyStunned: boolean
  enemyStunLocked?: boolean
  enemyStunStartTick: number
  enemyStunEndTick: number
  enemyStunRecoveryEndTick: number
  enemyStunRecovering: boolean
  enemyExecutionAvailable: boolean
  enemyExecutionUsed: boolean
  enemyStunLockEndTick: number
  enemyStunRemainSec: number
  enemyStunRecoveryRemainSec: number
  /** Estimated direct-hit vulnerability for the active member (100 at neutral). */
  enemyVulnerabilityPct: number
  enemyResonance: Record<ElementType, number>
  enemyResonanceThreshold: number
  reactorEnergy: number
  reactorMax: number
  reactorPips: number
  phaseTransitionActive: boolean
  distinctElements: ElementType[]
  teamStamina: number
  teamStaminaMax: number
  slotUlt: number[]
  slotUltMax: number[]
  slotResource: number[]
  slotResourceMax: number[]
  slotSecondaryResource: number[]
  slotSecondaryResourceMax: number[]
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
  startTick: number
  endTick: number
  summary: string
  color: string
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
  phaseTransitionActive: boolean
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
  initialCooldowns?: Array<Partial<Record<SkillType, number>>>
  rotationBalance?: {
    resources: RotationResourceBalance[]
    sustainable: boolean
    carryoverStable?: boolean
    repeatability?: { rounds: number; warnings: TimelineResult['warnings'] }
  }
}

export interface TimeStopInterval {
  stepId: string
  startTick: number
  endTick: number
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
  stunCycleCompleted?: boolean
  rotationSettings?: RotationSettings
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
  affixId?: string | null
}

export interface OwnedSuitGearItem {
  uid: string
  gearId?: string
  suitId?: string
  slot?: GearSlot
  qualityTier?: 'starter' | 'standard' | 'endgame'
  substats?: Partial<SubstatAllocation>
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
  maxCharacterLevel?: number
  quickSubstatTier?: 'starter' | 'standard' | 'endgame'
  characters: OwnedCharacterItem[]
  motives: OwnedMotiveItem[]
  revelations: OwnedRevelationItem[]
  availableSuitIds: string[]
  availableCatalystIds?: string[]
  exactGears: OwnedSuitGearItem[]
}

export type RotationObjective = 'repeatable' | 'kill'
export type RotationSearchDuration = RotationObjective | number | 'stun_cycle'
export type RotationSearchPolicy = 'damage' | 'break' | 'swap'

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
  twoTeams?: boolean
  rotationPolicy?: RotationSearchPolicy
  topK: number
  formulaConfig: FormulaConfig
}

export interface OptimizerUpgradeHint {
  title: string
  detail: string
  estimatedGainPct: number
}

export interface OptimizerIdleReplacement {
  member: TeamMemberBuild
  dps: number
  totalTicks: number
  phaseTransitionActive: boolean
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
  phaseTransitionActive: boolean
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

export interface OptimizerResult {
  evaluatedTeams: number
  evaluatedStrategies: number
  elapsedMs: number
  candidates: OptimizerCandidate[]
  pairs?: Array<{ rank: number; harmonicDps: number; teams: [OptimizerCandidate, OptimizerCandidate] }>
  message?: string
}
