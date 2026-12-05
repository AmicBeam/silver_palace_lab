import { ACTION_MAP } from './catalog'
import { getAllowedForegroundActionsAtTick, prepareInsertionTick, simulateTimeline } from './timeline'
import type { EnemyDef, FormulaConfig, RotationStep, StrategySimulationResult, TeamMemberBuild } from './types'

/** The demonstrated CBT2 team: detective builds reactor energy; Ashley takes execution windows. */
export function simulateBurningRotation(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig, targetDurationSec: number,
): StrategySimulationResult | null {
  const detective = team.find((member) => member.characterId === '1001' || member.characterId === '1002')
  const alf = team.find((member) => member.characterId === '1004')
  const rosy = team.find((member) => member.characterId === '1504')
  const ashley = team.find((member) => member.characterId === '1501')
  if (!detective || !alf || !rosy || !ashley) return null

  const targetTick = Math.round(targetDurationSec * 10)
  const steps: RotationStep[] = []
  let nextTick = 0
  let releaseTick = 0

  function cast(member: TeamMemberBuild, id: string, label: string, release = false, waitForTail = false): boolean {
    const actionId = `${member.characterId}_${id}`
    const last = steps.at(-1)
    const proposedTick = last?.slot === member.slot || waitForTail ? nextTick : releaseTick
    const startTick = prepareInsertionTick(steps, config, member.slot, proposedTick)
    if (startTick >= targetTick) return false
    const item = getAllowedForegroundActionsAtTick(team, steps, enemy, config, member.slot, startTick)
      .find((entry) => entry.action.id === actionId && entry.allowed)
    if (!item || startTick + item.durationTicks > targetTick) return false
    steps.push({ id: `fire_${steps.length + 1}`, slot: member.slot, actionId, startTick, matchedRuleLabel: label })
    nextTick = startTick + item.durationTicks
    releaseTick = release && item.action.foregroundReleaseTicks !== undefined
      ? Math.min(nextTick, startTick + item.action.foregroundReleaseTicks)
      : nextTick
    return true
  }

  function alfFollowUp(member: TeamMemberBuild) {
    if (!cast(member, '10044001_SelfSkill', '阿芙战技')) return false
    cast(member, '10044004_ChargeAttack', '阿芙第二段战技')
    return cast(member, '10042001_ChargeAttack', '阿芙派生重击脱手', true)
  }

  function basicChain(member: TeamMemberBuild, skillIds: string[], label: string) {
    for (const skillId of skillIds) {
      if (!cast(member, `${skillId}_BasicAttack`, label)) break
    }
  }

  function tryExecution(member: TeamMemberBuild) {
    return cast(member, '15015001_Execution', '厄什栗负责处决', false, true)
  }

  const detectiveBasic = detective.characterId === '1001' ? '1001' : '1002'
  for (let cycle = 0; nextTick < targetTick; cycle++) {
    const before = nextTick
    if (cycle > 0) cast(rosy, '15042101_ChainSkill', '反应釜够一格时切红蔷薇')
    if (cast(rosy, '15042002_ChargeAttack', '红蔷薇战技')) {
      cast(rosy, '15042003_SelfSkill', '红蔷薇强化脱手', true)
    }
    alfFollowUp(alf)
    tryExecution(ashley)
    cast(rosy, '15041005_Ultimate', '切回红蔷薇开绝技')
    tryExecution(ashley)
    if (!cast(alf, '10044002_Ultimate', '切回阿芙开绝技')) {
      basicChain(alf, ['10041011', '10041021', '10041031'], '阿芙普攻接头槌')
    }
    tryExecution(ashley)
    alfFollowUp(alf)
    tryExecution(ashley)

    cast(ashley, '15014002_SelfSkill', '厄什栗机枪扫射')
    const ashleyBurst = cast(ashley, '15013001_Ultimate', '扫射后进入淬火')
    for (let loop = 0; loop < (ashleyBurst ? 3 : 1); loop++) {
      tryExecution(ashley)
      if (loop < 2 && !cast(ashley, '15014102_ChargeAttack', '厄什栗消耗热能打强化重击')) {
        cast(ashley, '15012001_ChargeAttack', '厄什栗重击')
      }
      basicChain(ashley, ashleyBurst ? ['15011111', '15011121', '15011131', '15011141']
        : ['15011011', '15011021', '15011031', '15011041', '15011051'], '厄什栗普攻连段')
    }

    for (let loop = 0; loop < 2; loop++) {
      cast(detective, `${detectiveBasic}4001_SelfSkill`, '侦探战技补反应釜')
      basicChain(detective, ['1011', '1021', '1031', '1041'].map((id) => detectiveBasic + id), '侦探普攻衔接')
    }
    cast(detective, `${detectiveBasic}3001_Ultimate`, '侦探绝技补充资源')
    tryExecution(ashley)
    if (nextTick <= before) break
  }

  if (!steps.some((step) => ACTION_MAP.get(step.actionId)?.skillType === 'BasicAttack')) return null
  return {
    strategy: {
      id: 'cbt2_burning_rotation', name: '燃烧队 · 视频手法', archetype: 'custom',
      description: '红蔷薇与阿芙脱手交接，厄什栗扫射接淬火、重击和普攻，侦探补反应釜。',
      targetDurationSec, rules: [],
    },
    steps, timeline: simulateTimeline(team, steps, enemy, config), ruleHits: {},
  }
}
