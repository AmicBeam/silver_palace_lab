import type { ActionDef, CursorHudState, TimelineEventResult } from './types'

/**
 * SilverPalaceAssets 1.0.0.41 (339edc51), DT_CommandForwardChain -> DT_Command.MatchedSkillID, projected onto the editor's
 * regular combat actions. Numbers are character-local editor action suffixes. A suffix
 * after "_" selects one concrete editor variant instead of every hold/cancel.
 * Counter-only, quest and rogue commands are not generated in a normal fight.
 */
type Gauge = { primary: number; secondary: number; auxiliary: number }
type Command = number | string | { key: number | string; when: (g: Gauge) => boolean }
type Chain = Command[]
const when = (key: number | string, condition: (g: Gauge) => boolean): Command => ({ key, when: condition })
const below = (key: number, n: number) => when(key, g => g.primary < n)
const full = (key: number | string, n: number) => when(key, g => g.primary >= n)
const basics = [1011, 1021, 1031, 1041]
const five = [...basics, 1051]

function detective(female: boolean): Chain[] {
  const [a5, shot1, shot2, shot3, quick] = female ? [1081, 1051, 1061, 1071, 2002] : [1051, 1061, 1071, 1081, 2103]
  const long = [...basics, a5, shot3, quick, shot1, shot2, a5, shot3, ...(female ? [] : [quick]), shot1]
  const short = [shot1, shot2, a5, shot3, quick, shot1, shot2, a5, shot3]
  // The editor models a full gravity gauge as 100 and gates the charged shot on that value.
  return [[4001], long.map((key, i) => when(key, g => g.primary < 100 && (i !== 0 || g.secondary <= 2))),
    short.map((key, i) => when(key, g => g.primary < 100 && (i !== 0 || g.secondary >= (female ? 3 : 2))))]
}

const chains: Record<string, Chain[]> = {
  '1001': detective(true),
  '1002': detective(false),
  '1003': [[2011], ...[1053, 1063].map(key => [below(key, 18)]), basics.map(key => below(key, 18))],
  // The assisted shotgun command is split into entry, sustained fire and finisher in the editor.
  '1004': [[2002], [when(2001, g => g.auxiliary > 0)], [full(2003, 6)],
    [1011, 1021, full(1031, 1), 1041]],
  '1005': [[3003], [3002], five.map(key => below(key, 30))],
  '1006': [[2004], [3011], [1031, 1041, 1051], [1051], five],
  '1007': [[4003], [4001], [below(1011, 6), 1021, 1031]],
  '1008': [['2004_6'], [when(4001, g => g.primary < 6 && g.secondary >= 80), below(4002, 6), 1031, 1041],
    [below(4001, 6), 1031, 1041], [below(1011, 6), below(1021, 6), 1031, 1041]],
  '1009': [[3011], [full(1011, 60), 1021, full('2003_level3', 60)], basics],
  '1010': [[2014], [2001, 1041, 2014], [1041, 2014], [1011, 1021, 1031]],
  '1011': [[3001, 1041, 2011], [full(4001, 20), 1031, 1041, 2011],
    [below(1011, 20), 1021, 1031, 1041, 2011]],
  '1013': [[2001], [3001], [3002], [...basics, 3003, 1051]],
  '1014': [[full(400101, 120), '400101_burst', '400101_exit'], [101101, 101102, 101103, 101104]],
  '1016': [[2102], [4101], basics],
  '1501': [[4102], [4201], [1111, 1121, 1131, 1141], [4101],
    [2001, 1031, 1041, when(1051, g => g.secondary >= 110)], [2001, 1031, 1041, 4103]],
  '1502': [[2011], five],
  '1503': [[4031], [full(4011, 120), when(4021, g => g.secondary < 60), 1041],
    [below(4011, 120), when(4012, g => g.secondary < 60), 4013, 2002],
    [when(1011, g => g.primary < 60 && g.secondary < 60), 1021, 1031, 1041]],
  '1504': [[4002], [2002, 4002], [...five, 2002, 4002]],
  '1505': [[1101], [2011], five],
  '1507': [...Array.from({ length: 11 }, (_, i) => {
    const cost = 150 - i * 10
    const key = cost === 150 ? 4001 : cost === 50 ? '4001_short' : '4001_thought' + cost
    return [full(key, cost), when(1071, g => g.primary === 0)]
  }), five.map(key => below(key, 150))],
  '1509': [['4001_heavy'], ['4001_shot'], [7001, 1031, full(4031, 3)], [full(4001, 3)], [1011, 1021, 1031, full(4031, 3)],
    [1011, 1021, full(4021, 3)], [1011, full(4011, 3)]],
}

const historyLimit = Math.max(...Object.values(chains).flat().map(route => route.length - 1))

function keyOf(command: Command) {
  return String(typeof command === 'object' ? command.key : command)
}

function actionKey(actionId: string) {
  // 1007_10071011_BasicAttack -> 1011; retain variant names like 2004_6.
  return actionId.slice(9, actionId.lastIndexOf('_'))
}

export function isAssistControl(action: ActionDef) {
  // Faessy's right-click and its release are classified as SelfSkill too.
  return (action.skillType !== 'BasicAttack' && action.skillType !== 'ChargeAttack' && action.skillType !== 'SelfSkill') ||
    action.inputKey === 'RMB' || action.id === '1014_1014400201_release_SelfSkill'
}

/** Keep a legal continuation ahead of a fresh opener. Table order breaks ties
 * between legal branches. The search decides when to switch, cast Q or execute. */
export function assistNextAction(
  characterId: string, slot: number, events: readonly TimelineEventResult[], hud: CursorHudState,
  available: readonly { action: ActionDef; allowed: boolean; resumesCombo?: boolean }[], allowResume: boolean,
): string | undefined {
  const routes = chains[characterId]
  if (!routes) return
  const legal = new Map<string, string>()
  for (const { action, allowed, resumesCombo } of available) {
    if (allowed && (!resumesCombo || allowResume) && !isAssistControl(action) && action.id.startsWith(characterId + '_' + characterId)) {
      // EHold has one skill ID. The editor splits its legal burst by available ammunition.
      const key = action.skillId === '15014101' ? '4101' : action.id === '1507_15071071_pain_ChargeAttack' ? '1071' : actionKey(action.id)
      legal.set(key, action.id)
    }
  }
  const history: string[] = []
  for (let i = events.length - 1; i >= 0 && history.length < historyLimit; i--) {
    const event = events[i]
    if (event.slot !== slot) {
      if (allowResume) continue
      break
    }
    history.push(actionKey(event.actionId))
    if (event.skillType === 'Ultimate' || event.skillType === 'ChainSkill' || event.skillType === 'Execution') break
  }
  const gauges = { primary: hud.slotResource[slot], secondary: hud.slotSecondaryResource[slot], auxiliary: hud.slotAuxiliaryResource[slot] }
  let best = -1
  let next: string | undefined
  for (const route of routes) {
    for (let i = Math.min(history.length, route.length - 1); i > best; i--) {
      const cmd = route[i]
      const id = legal.get(keyOf(cmd))
      if (!id || (typeof cmd === 'object' && !cmd.when(gauges))) continue
      let j = 0
      while (j < i && keyOf(route[i - j - 1]) === history[j]) j++
      if (j !== i) continue
      next = id
      best = i
    }
  }
  return next
}
