import { ACTION_MAP, CHARACTER_MAP, ENEMY_MAP, alignCoaxialSwitches, computeTeamInvestmentCost, reanchorCycleStart, replayRotation, toVisualRotationSteps } from '@sp-lab/engine'
import type { FormulaConfig } from '@sp-lab/engine'
import type { PlazaRotationItem } from './plazaAdapter'
import { shareKeyFromLocation, shortSharesEnabled, structuredToySharing, toyShareLink, toyShortSharesEnabled } from './shareLocation'

const limit = 256 * 1024
const prefix = 'SP1-'
const shortToken = /^[A-Za-z0-9_-]{24}$/
const shareEndpoint = '/api/rotation-shares'
const toyShareEndpoint = 'https://amicbeam.fun/silver-palace/rotation-shares'
export type Snapshot = Pick<PlazaRotationItem,
  'title' | 'description' | 'authorName' | 'enemyId' | 'team' | 'steps' | 'rotationSettings' | 'totalSeconds'>
type RotationData = Omit<Snapshot, 'title' | 'description' | 'authorName' | 'steps'> & {
  steps: Omit<Snapshot['steps'][number], 'id' | 'matchedRuleId' | 'matchedRuleLabel' | 'comboId'>[]
}

export function toyRotationTitle(team: Snapshot['team']): string {
  return team.flatMap(({ characterId }) => {
    const character = characterId && CHARACTER_MAP.get(characterId)
    return character ? [character.name] : []
  }).join(' / ') || '排轴分享'
}

function rotationData({ enemyId, team, steps, rotationSettings, totalSeconds }: Snapshot): RotationData {
  return {
    enemyId, team, rotationSettings, totalSeconds,
    steps: steps.map(({ slot, actionId, startTick, timeBasis, durationTicksOverride, detachAtRelease, interruptAtTicks }) =>
      ({ slot, actionId, startTick, timeBasis, durationTicksOverride, detachAtRelease, interruptAtTicks })),
  }
}

function toySnapshot(data: RotationData): Snapshot {
  const { enemyId, team, steps, rotationSettings, totalSeconds } = data
  return {
    enemyId, team, rotationSettings, totalSeconds,
    title: toyRotationTitle(team), description: '', authorName: '匿名侦探',
    steps: steps.map(({ slot, actionId, startTick, timeBasis, durationTicksOverride, detachAtRelease, interruptAtTicks }, index) =>
      ({ id: `share_${index}`, slot, actionId, startTick, timeBasis, durationTicksOverride, detachAtRelease, interruptAtTicks })),
  }
}

export function encodeToyShareCode(item: Snapshot): Promise<string> {
  const snapshot = toySnapshot(rotationData(item))
  return encodeShareCode(snapshot, snapshot.authorName)
}

function validate(snapshot: Snapshot) {
  const { team, steps, totalSeconds, title, description, authorName, rotationSettings } = snapshot
  const validTick = (value: number) => Number.isInteger(value) && value >= 0 && value <= 36000
  if (typeof title !== 'string' || typeof description !== 'string' || typeof authorName !== 'string' ||
      !Number.isFinite(totalSeconds) || totalSeconds < 0 || totalSeconds > 3600 ||
      !Array.isArray(team) || team.length !== 4 || team.some((m, index) =>
        m.slot !== index || (m.characterId !== null && !CHARACTER_MAP.has(m.characterId)) ||
        !Number.isFinite(m.level) || !Number.isFinite(m.constellation) || !m.skillLevels ||
        !Array.isArray(m.revelationStudyLevels) ||
        [m.gearIds, m.catalystIds, m.talentNodeIds, m.revelationResearch].some(v => v != null && !Array.isArray(v))) ||
      !Array.isArray(steps) || !steps.length || steps.length > 1000 ||
      steps.some(s => !Number.isInteger(s.slot) || !team[s.slot]?.characterId || typeof s.id !== 'string' ||
        !ACTION_MAP.has(s.actionId) || !validTick(s.startTick) ||
        (s.durationTicksOverride != null && !validTick(s.durationTicksOverride)) ||
        (s.detachAtRelease != null && typeof s.detachAtRelease !== 'boolean') ||
        (s.interruptAtTicks != null && (!validTick(s.interruptAtTicks) || s.interruptAtTicks === 0 || s.detachAtRelease))) ||
      (rotationSettings && !['cycle', 'single', 'repeatable', 'opening_cycle'].includes(rotationSettings.mode)) ||
      (rotationSettings?.mode === 'opening_cycle' &&
        (!rotationSettings.cycleStartTick || !validTick(rotationSettings.cycleStartTick) ||
          rotationSettings.stopAtKill || rotationSettings.startResources !== undefined))) {
    throw new Error('排轴数据无效或与当前版本不兼容。')
  }
}

export async function encodeShareCode(item: Omit<Snapshot, 'authorName'>, authorName: string): Promise<string> {
  const { title, description, enemyId, team, steps, rotationSettings, totalSeconds } = item
  const snapshot: Snapshot = { title, description, authorName, enemyId, team, steps, rotationSettings, totalSeconds }
  validate(snapshot)
  const blob = new Blob([JSON.stringify(snapshot)])
  if (blob.size > limit) throw new Error('排轴过长，请精简后再分享。')
  if (typeof CompressionStream === 'undefined') throw new Error('当前浏览器不支持生成分享码，请更新浏览器。')
  const bytes = new Uint8Array(await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return prefix + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

async function decodeSnapshot(code: string): Promise<Snapshot> {
  if (shortToken.test(code)) throw new Error('旧版在线分享链接已停用，请向作者索取新版分享码。')
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持读取分享码，请更新浏览器。')
  try {
    if (code.length > limit * 2 || !/^SP1-[\w-]+$/.test(code)) throw new Error()
    const binary = atob(code.slice(prefix.length).replaceAll('-', '+').replaceAll('_', '/'))
    const blob = new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))])
    const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    const bytes = new Uint8Array(limit)
    let size = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (size + value.length > limit) {
        await reader.cancel()
        throw new Error()
      }
      bytes.set(value, size)
      size += value.length
    }
    const snapshot: Snapshot = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)))
    validate(snapshot)
    return snapshot
  } catch {
    throw new Error('分享码无效或与当前版本不兼容，请检查是否复制完整。')
  }
}

export async function decodeShareCode(code: string, config: FormulaConfig): Promise<PlazaRotationItem> {
  return replaySnapshot(await decodeSnapshot(code), config)
}

export function shareLink(token: string, pageUrl: string = window.location.href): string {
  const url = new URL(pageUrl)
  url.search = ''
  url.hash = new URLSearchParams({ share: token }).toString()
  return url.href
}

function shareKey(input: string): string {
  const value = input.trim()
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return shareKeyFromLocation(url) || value
    }
  } catch {
    // Plain share codes and short tokens are valid imports too.
  }
  return value
}

async function requestShare(path: string, options?: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    ...options, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000),
  })
  if (response.status === 404) throw new Error('这条排轴分享链接已失效或不属于本站。')
  if (!response.ok) throw new Error('短链接服务暂不可用。')
  return response.json()
}

export async function createShortShareLink(code: string): Promise<string> {
  const result = await requestShare(shareEndpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
  }) as { token?: string } | null
  if (typeof result?.token !== 'string' || !shortToken.test(result.token)) throw new Error('未收到有效的排轴短链接。')
  return shareLink(result.token)
}

export async function createToyShortShareLink(item: Snapshot): Promise<string> {
  const result = await requestShare(toyShareEndpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rotationData(item)),
  }) as { token?: string } | null
  if (typeof result?.token !== 'string' || !shortToken.test(result.token)) throw new Error('未收到有效的排轴短链接。')
  return toyShareLink(result.token)
}

export async function decodeRotationShare(input: string, config: FormulaConfig): Promise<PlazaRotationItem> {
  const key = shareKey(input)
  if (structuredToySharing) {
    const data = toyShortSharesEnabled && shortToken.test(key)
      ? await requestShare(`${toyShareEndpoint}/${key}`) as RotationData
      : rotationData(await decodeSnapshot(key))
    return replaySnapshot(toySnapshot(data), config)
  }
  if (!shortSharesEnabled || key.startsWith(prefix)) return decodeShareCode(key, config)
  if (!shortToken.test(key)) throw new Error('请输入本站生成的排轴分享链接。')
  const result = await requestShare(`${shareEndpoint}/${key}`) as { code?: string } | null
  if (typeof result?.code !== 'string') throw new Error('未收到有效的排轴数据。')
  return decodeShareCode(result.code, config)
}

export function replaySnapshot(snapshot: Snapshot, config: FormulaConfig): PlazaRotationItem {
  validate(snapshot)
  const { title, description, authorName, enemyId, team } = snapshot
  const enemy = ENEMY_MAP.get(enemyId)
  if (!enemy) throw new Error('当前版本没有该敌对目标。')
  const partyLead = team.find(({ characterId }) => characterId)?.slot
  const original = snapshot.rotationSettings?.mode === 'opening_cycle'
    ? toVisualRotationSteps(snapshot.steps, config) : snapshot.steps
  const { steps } = alignCoaxialSwitches(original, config, partyLead)
  const rotationSettings = snapshot.rotationSettings && reanchorCycleStart(snapshot.rotationSettings, original, steps)
  const sim = replayRotation(team, steps, enemy, config, 0, rotationSettings)
  if (rotationSettings?.mode === 'opening_cycle' && !sim.rotationSegments) {
    throw new Error('排轴没有有效的循环起始标记。')
  }
  const { goldCost, maxConstellation } = computeTeamInvestmentCost(team)
  return {
    id: 'share_preview', title, description, authorName, enemyId, enemyName: enemy.name, team, steps,
    rotationSettings: sim.timeStopIntervals?.some(({ execution }) => execution)
      ? { mode: 'single', ...rotationSettings, executionClock: true } : rotationSettings,
    tags: [], publishedAt: '', charIds: team.flatMap(m => m.characterId ? [m.characterId] : []),
    elements: sim.distinctElements, goldCost, maxConstellation, dps: sim.dps, totalDamage: sim.totalDamage,
    rotationSegments: sim.rotationSegments,
    directDamage: sim.directDamage, resonanceDamage: sim.resonanceDamage, stunWindowDamage: sim.stunWindowDamage,
    totalSeconds: sim.totalSeconds, stunCount: sim.stunCount, resonanceCount: sim.resonanceCount, slotShare: sim.slotShare,
  }
}
