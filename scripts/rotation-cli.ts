import { readFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import {
  ACTION_MAP, CHARACTER_MAP, ENEMY_MAP, OLD_ASHLEY_PURSUIT_STEP, alignCoaxialSwitches, buildVisualTimeline,
  canRecommendRotation, createDefaultFormulaConfig, firstAssistInputIssue, getCharacterCatalogComboGuides, getEffectiveDurationTicks,
  getForegroundReleaseTicks, reanchorCycleStart, replayRotation, searchRotationCandidates, toVisualRotationSteps,
} from '../packages/engine/src'
import { isAssistControl } from '../packages/engine/src/offensiveAssist'
import { appendVisualStep, getEarliestVisualStart } from '../packages/engine/src/timelineTiming'
import type {
  FormulaConfig, RotationSettings, RotationStep, TeamMemberBuild,
} from '../packages/engine/src'

interface Snapshot {
  title: string
  description: string
  authorName: string
  enemyId: string
  team: TeamMemberBuild[]
  steps: RotationStep[]
  rotationSettings: RotationSettings
  totalSeconds: number
}

const help = `白银之城本地排轴 CLI（Node.js 20+）
  node rotation-cli.cjs decode <链接、分享码、JSON 文件或 ->
  node rotation-cli.cjs catalog <输入> [--formula 文件]
  node rotation-cli.cjs replay <输入> [--formula 文件] [--carry-stamina]
  node rotation-cli.cjs search <输入> [quick|deep] [--policy assist|standard] [--formula 文件]
  node rotation-cli.cjs pack <输入> [--formula 文件]
  node rotation-cli.cjs encode <输入>
默认沿用输入轴的进攻辅助设置。search、replay、pack、encode 可加 --policy assist 或 --policy standard。
进攻辅助只限制 A、E，伤害按 96% 结算。replay 报告首个不符的动作，pack 和 encode 会阻止导出。
输入为 - 时从标准输入读取。结果写入标准输出。
`
const limit = 256 * 1024
const localSite = 'http://43.156.233.10'
const tokenPattern = /^[a-z0-9_-]{24}$/i
const codePattern = /^SP1-([a-z0-9_-]+)$/i

function decodeCode(code: string): unknown {
  const match = codePattern.exec(code)
  if (!match || code.length > limit * 2) throw new Error('分享码无效或过长。')
  return JSON.parse(gunzipSync(Buffer.from(match[1], 'base64url'), { maxOutputLength: limit }).toString('utf8'))
}

async function readShare(url: URL): Promise<unknown> {
  const key = new URLSearchParams(url.hash.slice(1)).get('share') ?? url.searchParams.get('share')
  if (key && codePattern.test(key)) return decodeCode(key)
  if (!key || !tokenPattern.test(key)) throw new Error('链接缺少有效的分享码。')
  const isToy = url.hostname === 'www.bilibili.com' && url.pathname.startsWith('/toy/silver-palace-lab/')
  if (!isToy && url.origin !== localSite) throw new Error('请使用本站或 B 站 Toy 的分享链接。')
  const endpoint = isToy ? 'https://amicbeam.fun/silver-palace/rotation-shares/' : localSite + '/api/rotation-shares/'
  const response = await fetch(endpoint + key, { signal: AbortSignal.timeout(10_000), redirect: 'error' })
  if (!response.ok) throw new Error(`分享读取失败（HTTP ${response.status}）。`)
  const payload = await response.json() as { code?: string }
  return isToy ? payload : decodeCode(payload.code ?? '')
}

async function readInput(input: string): Promise<unknown> {
  if (input === '-') {
    let value = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) value += chunk
    return parseText(value.trim())
  }
  if (/^https?:\/\//i.test(input) || codePattern.test(input) || tokenPattern.test(input)) return parseText(input)
  return parseText((await readFile(input, 'utf8')).trim())
}

function parseText(value: string): unknown | Promise<unknown> {
  if (value.startsWith('{')) return JSON.parse(value)
  if (codePattern.test(value)) return decodeCode(value)
  if (tokenPattern.test(value)) return readShare(new URL(localSite + '/#share=' + value))
  if (/^https?:\/\//i.test(value)) return readShare(new URL(value))
  throw new Error('请输入分享链接、SP1 分享码或排轴 JSON。')
}

function snapshotFrom(input: unknown): Snapshot {
  if (!input || typeof input !== 'object') throw new Error('排轴 JSON 无效。')
  const parsed = input as Partial<Snapshot>
  const { team, steps, enemyId } = parsed
  if (parsed.rotationSettings?.offensiveAssist !== undefined && typeof parsed.rotationSettings.offensiveAssist !== 'boolean') {
    throw new Error('rotationSettings.offensiveAssist 只能为 true 或 false。')
  }
  if (!enemyId || !ENEMY_MAP.has(enemyId) || !Array.isArray(team) || team.length !== 4 ||
      !team.some(({ characterId }) => characterId) ||
      team.some((member, slot) => member.slot !== slot ||
        (member.characterId !== null && (!CHARACTER_MAP.has(member.characterId) || !member.skillLevels ||
          !Array.isArray(member.revelationStudyLevels)))) ||
      !Array.isArray(steps) || steps.length > 1000 ||
      steps.some(({ slot, actionId, startTick }) => !team[slot]?.characterId ||
        !ACTION_MAP.has(actionId) || !Number.isInteger(startTick) || startTick < 0 || startTick > 36000)) {
    throw new Error('队伍、目标或动作数据无效，可能与当前网站版本不同。')
  }
  return {
    title: parsed.title ?? team.flatMap(({ characterId }) => characterId ? [CHARACTER_MAP.get(characterId)!.name] : []).join(' / '),
    description: parsed.description ?? '',
    authorName: parsed.authorName ?? '匿名侦探',
    enemyId, team,
    steps: steps.map((step, index) => ({ ...step, id: typeof step.id === 'string' ? step.id : `share_${index}` })),
    rotationSettings: parsed.rotationSettings ?? { mode: 'repeatable' },
    totalSeconds: Number.isFinite(parsed.totalSeconds) && parsed.totalSeconds! >= 0 && parsed.totalSeconds! <= 3600
      ? parsed.totalSeconds! : 0,
  }
}

function layout(snapshot: Snapshot, config: FormulaConfig) {
  const opening = snapshot.team.find(({ characterId }) => characterId)?.slot
  const original = snapshot.rotationSettings.mode === 'opening_cycle'
    ? toVisualRotationSteps(snapshot.steps, config) : snapshot.steps
  const aligned = alignCoaxialSwitches(original, config, opening)
  return { ...aligned, settings: reanchorCycleStart(snapshot.rotationSettings, original, aligned.steps) }
}

function replay(snapshot: Snapshot, config: FormulaConfig, carryStamina = false) {
  const { steps, settings } = layout(snapshot, config)
  return replayRotation(snapshot.team, steps, ENEMY_MAP.get(snapshot.enemyId)!, config, 0,
    settings, undefined, { carryStamina })
}

function assistIssue(snapshot: Snapshot, config: FormulaConfig) {
  if (!snapshot.rotationSettings.offensiveAssist) return
  const enemy = ENEMY_MAP.get(snapshot.enemyId)!
  const { steps } = layout(snapshot, config)
  const issue = firstAssistInputIssue(snapshot.team, enemy, config, steps)
  if (!issue) return
  // A share stores the steps but not the search preference for switching back mid-combo.
  // Accept such a route only if it also passes the engine's continuation windows.
  if (steps.some((step, i) => i && step.slot !== steps[i - 1].slot) &&
      !firstAssistInputIssue(snapshot.team, enemy, config, steps, true)) return
  const name = CHARACTER_MAP.get(snapshot.team[issue.slot].characterId!)!.name
  const action = ACTION_MAP.get(issue.actionId)!
  const expected = issue.expectedActionId && ACTION_MAP.get(issue.expectedActionId)
  const hint = expected ? `应使用${expected.shortName}（${expected.id}）` : '此时没有可用的辅助 A/E，请调整时机或切人'
  return { ...issue, message: `进攻辅助第 ${issue.startTick} 格，${name}的${action.shortName}（${action.id}）不符合预设，${hint}。` }
}

function assertAssistInputs(snapshot: Snapshot, config: FormulaConfig) {
  const issue = assistIssue(snapshot, config)
  if (issue) throw new Error(issue.message)
}

function hasOpeningResources(config: FormulaConfig) {
  return config.initialRotationResources !== undefined || (config.initialReactorEnergy ?? 0) !== 0
}

function assertEditableRotation(snapshot: Snapshot, config: FormulaConfig) {
  const { mode, stopAtKill, startResources, cycleStartTick } = snapshot.rotationSettings
  const openingCycle = mode === 'opening_cycle' && !stopAtKill && typeof cycleStartTick === 'number' &&
    Number.isInteger(cycleStartTick) && cycleStartTick > 0
  if ((mode !== 'repeatable' && !openingCycle && !(mode === 'single' && stopAtKill)) || startResources !== undefined ||
      hasOpeningResources(config)) {
    throw new Error('请使用页面可选的排轴目标及默认开局资源。首轮＋循环轮需要循环起始标记。')
  }
  if (snapshot.steps.some(({ durationTicksOverride }) => durationTicksOverride !== undefined)) {
    throw new Error('新轴只能使用页面可选的动作分支、脱手和打断设置，不能覆盖动作时长。')
  }
}

function assertCycleMarker(snapshot: Snapshot, result: ReturnType<typeof replay>) {
  if (snapshot.rotationSettings.mode === 'opening_cycle' && !result.rotationSegments) {
    throw new Error('排轴没有有效的循环起始标记。')
  }
}

function pack(snapshot: Snapshot, config: FormulaConfig): Snapshot {
  const ordered = toVisualRotationSteps(snapshot.steps, config)
  const firstSlot = snapshot.team.find(({ characterId }) => characterId)?.slot
  const packed = buildVisualTimeline([], config, firstSlot)
  let previousStart = 0
  const steps = ordered.map((step) => {
    const start = Math.max(step.startTick, previousStart)
    const startTick = getEarliestVisualStart(packed, step.slot, start, true, ACTION_MAP.get(step.actionId))
    const next = { ...step, startTick, timeBasis: 'display' as const }
    appendVisualStep(packed, next, config)
    previousStart = startTick
    return next
  })
  const rotationSettings = reanchorCycleStart(snapshot.rotationSettings, ordered, steps)
  const candidate = { ...snapshot, steps, rotationSettings }
  assertAssistInputs(candidate, config)
  const result = replay(candidate, config)
  assertCycleMarker(snapshot, result)
  return { ...snapshot, steps, totalSeconds: result.totalSeconds,
    rotationSettings: { ...rotationSettings, executionClock: true } }
}

function report(result: ReturnType<typeof replay>) {
  return {
    dps: result.dps, seconds: result.totalSeconds, totalDamage: result.totalDamage,
    rotationSegments: result.rotationSegments,
    slotShare: result.slotShare, resonanceCount: result.resonanceCount, stunCount: result.stunCount,
    openingStamina: result.snapshots[0]?.teamStamina,
    minStamina: result.snapshots.reduce((minimum, snapshot) => Math.min(minimum, snapshot.teamStamina), 100),
    closingStamina: result.snapshots.at(-1)?.teamStamina,
    warnings: result.warnings,
    loop: result.rotationBalance?.repeatability,
    sustainable: result.rotationBalance?.sustainable,
    kill: result.enemyKill,
    buffs: result.buffSpans.filter(({ targetSlot }) => targetSlot === 'team'),
    actions: result.events.map(({ stepId, slot, actionId, actionName, visualStartTick, startTick, endTick,
      damage, isStunnedHit, activeBuffs, warnings }) => ({
      stepId, slot, actionId, actionName, visualStartTick, startTick, endTick, damage, isStunnedHit,
      buffs: activeBuffs.map(({ name }) => name), warnings,
    })),
  }
}

async function main() {
  const [command, input, ...args] = process.argv.slice(2)
  if (!command || command === '--help' || command === '-h') { process.stdout.write(help); return }
  if (!input) throw new Error('缺少排轴输入。运行 --help 查看用法。')
  const snapshot = snapshotFrom(await readInput(input))
  const policyIndex = args.indexOf('--policy')
  if (policyIndex !== -1) {
    const policy = args[policyIndex + 1]
    if (!['search', 'replay', 'pack', 'encode'].includes(command) || (policy !== 'assist' && policy !== 'standard')) {
      throw new Error('仅 search、replay、pack、encode 支持 --policy assist 或 --policy standard。')
    }
    snapshot.rotationSettings = { ...snapshot.rotationSettings, offensiveAssist: policy === 'assist' }
    args.splice(policyIndex, 2)
  }
  const assist = snapshot.rotationSettings.offensiveAssist === true
  const formulaIndex = args.indexOf('--formula')
  if (formulaIndex !== -1 && !args[formulaIndex + 1]) throw new Error('缺少公式配置文件。')
  const config: FormulaConfig = {
    ...createDefaultFormulaConfig(),
    ...(formulaIndex === -1 ? {} : JSON.parse(await readFile(args[formulaIndex + 1], 'utf8'))),
    offensiveAssist: assist,
  }
  const output = (value: unknown) => process.stdout.write(JSON.stringify(value, null, 2) + '\n')
  switch (command) {
    case 'decode': output(snapshot); break
    case 'pack':
      assertEditableRotation(snapshot, config)
      output(pack(snapshot, config))
      break
    case 'replay': {
      const result = report(replay(snapshot, config, args.includes('--carry-stamina')))
      const issue = assistIssue(snapshot, config)
      output({ ...result, ...(assist && { offensiveAssist: true, assistIssue: issue ?? null }),
        ...(issue && { warnings: [{ ...issue, tick: issue.startTick }, ...result.warnings], sustainable: false }) })
      break
    }
    case 'encode': {
      assertEditableRotation(snapshot, config)
      assertAssistInputs(snapshot, config)
      const result = replay(snapshot, config)
      assertCycleMarker(snapshot, result)
      const payload = Buffer.from(JSON.stringify({
        ...snapshot,
        totalSeconds: result.totalSeconds,
      }))
      if (!snapshot.steps.length || payload.length > limit) throw new Error('分享需要至少一个动作，并且大小不得超过 256 KiB。')
      process.stdout.write('SP1-' + gzipSync(payload).toString('base64url') + '\n')
      break
    }
    case 'catalog': output(snapshot.team.flatMap(({ slot, characterId }) => {
      if (!characterId) return []
      return [{ slot, name: CHARACTER_MAP.get(characterId)!.name,
        actions: [...ACTION_MAP.values()].filter((action) => action.characterId === characterId &&
          action.id !== OLD_ASHLEY_PURSUIT_STEP).map((action) => {
          const durationTicks = getEffectiveDurationTicks(action, config)
          return {
            id: action.id, name: action.name, skillType: action.skillType, durationTicks,
            assistControlled: !isAssistControl(action),
            releaseTicks: getForegroundReleaseTicks(action, durationTicks),
            predecessors: action.requiredPrevSkillIds, weaponResources: action.weaponResources,
            manual: Boolean(action.combatUnavailableReason || action.requiresEnemyAttack),
          }
        }),
        combos: getCharacterCatalogComboGuides(characterId).map(({ name, condition, actions }) =>
          ({ name, condition, actions: actions.map(({ id }) => id) })),
      }]
    })); break
    case 'search': {
      if (hasOpeningResources(config)) {
        throw new Error('搜索使用页面默认的开局资源。')
      }
      const mode = args[0]?.startsWith('--') || !args[0] ? 'deep' : args[0]
      if (mode !== 'quick' && mode !== 'deep') throw new Error('搜索方式只能是 quick 或 deep。')
      const kill = snapshot.rotationSettings.stopAtKill === true
      const plans = searchRotationCandidates(snapshot.team, ENEMY_MAP.get(snapshot.enemyId)!, config,
        kill ? 'kill' : 'repeatable', assist ? 'assist' : 'standard', { searchMode: mode, holdResourcesForStun: false })
      const best = plans.find(plan => canRecommendRotation(plan, !kill, snapshot.team) &&
        (!kill || plan.timeline.enemyKill?.tick != null) &&
        !assistIssue({ ...snapshot, steps: plan.steps }, config))
      if (!best) throw new Error(assist ? '未找到符合目标的进攻辅助轴。' : '未找到符合目标的候选轴。')
      output({ ...snapshot, steps: best.steps, totalSeconds: best.timeline.totalSeconds,
        rotationSettings: { ...best.rotationSettings, executionClock: true } })
      break
    }
    default: throw new Error('未知命令。运行 --help 查看用法。')
  }
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n')
  process.exitCode = 1
})
