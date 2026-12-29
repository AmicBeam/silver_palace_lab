import { expect, test, vi } from 'vitest'
import { loadPublicPage, upload, uploadData } from '../src/storage/onlinePlaza'
import { ACTIONS_BY_CHAR, alignCoaxialSwitches, createDefaultFormulaConfig, createDefaultTeam, getDefaultEnemy } from '@sp-lab/engine'
import { createToyShortShareLink, encodeShareCode, encodeToyShareCode, decodeShareCode, decodeRotationShare, shareLink, toyRotationTitle } from '../src/storage/shareCode'
import { shareKeyFromLocation, structuredToySharing, toyShareLink } from '../src/storage/shareLocation'
import { curatedRotations } from '../src/storage/plazaPreview'
import { filterAndSortPlazaItems, plazaDamageMetrics } from '../src/storage/plazaAdapter'
import retired from '../../plaza-seeds/retired.json'
import zeroGold from './fixtures/zero-gold-detective.json'
import type { PlazaRotationItem } from '../src/storage/plazaAdapter'

const zeroGoldRotation = zeroGold as unknown as PlazaRotationItem
const config = createDefaultFormulaConfig()
const team = createDefaultTeam()
const actionId = ACTIONS_BY_CHAR.get(team[0].characterId!)!.find(action => action.skillType === 'BasicAttack')!.id
const plan = {
  title: '侦探练习', description: '开场', team, enemyId: getDefaultEnemy().id, totalSeconds: 10,
  steps: [{ id: 'step-1', actionId, startTick: 0, slot: 0 }],
  sourcePlanId: 'private', dps: -10,
}

test('round trips the build and actions without sharing local identifiers or trusting scores', async () => {
  const code = await encodeShareCode(plan, '匿名侦探')
  expect(code).toMatch(/^SP1-[\w-]+$/)
  const item = await decodeShareCode(code, config)
  expect(item).toMatchObject({ title: plan.title, authorName: '匿名侦探', steps: plan.steps })
  expect(item.team).toEqual(JSON.parse(JSON.stringify(team)))
  expect(item.sourcePlanId).toBeUndefined()
  expect(item.dps).toBeGreaterThanOrEqual(0)
})

test('replays both sections after sharing and sorts the public card by cycle DPS', async () => {
  const rotationSettings = { mode: 'opening_cycle', cycleStartTick: 30 } as const
  const first = { ...plan.steps[0], timeBasis: 'display' as const }
  const axis = { ...plan, steps: [first, { ...first, id: 'repeat', startTick: 40 }], rotationSettings }
  const item = await decodeShareCode(await encodeShareCode(axis, '匿名侦探'), config)
  expect(item.rotationSettings).toEqual({ mode: 'opening_cycle', cycleStartTick: 40 })
  expect(item.rotationSegments?.opening.totalSeconds).toBe(4)
  expect(item.rotationSegments?.cycle.totalDamage).toBeGreaterThan(0)
  expect(plazaDamageMetrics(item)).toBe(item.rotationSegments?.cycle)
  const usual = { ...item, id: 'usual', rotationSegments: undefined, dps: plazaDamageMetrics(item).dps + 1 }
  expect(filterAndSortPlazaItems([{ ...item, dps: usual.dps + 1 }, usual], { sort: 'dps' })[0].id).toBe('usual')
  const tagged = { ...item, tags: ['首轮+循环轮'] }
  expect(filterAndSortPlazaItems([usual, tagged], { tag: '首轮+循环轮' })).toEqual([tagged])
})

test('preserves the offensive assist multiplier when replaying a share', async () => {
  const axis = { ...plan, steps: [{ ...plan.steps[0], actionId: '1001_10011011_BasicAttack' }] }
  const ordinary = await decodeShareCode(await encodeShareCode(axis, ''), config)
  const rotationSettings = { mode: 'single', offensiveAssist: true } as const
  const assisted = await decodeShareCode(await encodeShareCode({ ...axis, rotationSettings }, ''), config)
  expect(assisted.rotationSettings).toMatchObject(rotationSettings)
  expect(Math.abs(assisted.totalDamage - ordinary.totalDamage * 0.96)).toBeLessThan(1)
})

test('derives the end and DPS from the actions in old share codes', async () => {
  const shortened = await decodeShareCode(await encodeShareCode({ ...plan, totalSeconds: 0 }, ''), config)
  const old = await decodeShareCode(await encodeShareCode({ ...plan, totalSeconds: 300 }, ''), config)
  expect(old.totalSeconds).toBeLessThan(10)
  expect(old).toMatchObject({
    totalSeconds: shortened.totalSeconds, totalDamage: shortened.totalDamage, dps: shortened.dps,
  })
})

test('opens a self-contained share code from a link without reading a remote host', async () => {
  const code = await encodeShareCode(plan, '匿名侦探')
  const link = shareLink(code, 'https://example.com/site/?private=value#previous')
  expect(link).toBe(`https://example.com/site/#share=${code}`)
  const fetcher = vi.spyOn(globalThis, 'fetch')
  try {
    const preview = await decodeRotationShare(link, config)
    expect(preview.title).toBe(structuredToySharing ? toyRotationTitle(team) : plan.title)
    expect(preview.description).toBe(structuredToySharing ? '' : plan.description)
    expect(preview.steps).toMatchObject([{ ...plan.steps[0], id: structuredToySharing ? 'share_0' : 'step-1' }])
    expect(fetcher).not.toHaveBeenCalled()
  } finally {
    fetcher.mockRestore()
  }
})

test('opens Toy links through the query forwarded by the public wrapper', async () => {
  const code = await encodeShareCode(plan, '本地署名')
  const link = toyShareLink(code)
  expect(link).toBe(`https://www.bilibili.com/toy/silver-palace-lab/index.html?share=${code}`)
  expect(shareKeyFromLocation(new URL(link))).toBe(code)
  const preview = await decodeRotationShare(link, config)
  expect(preview.title).toBe(structuredToySharing ? toyRotationTitle(team) : plan.title)
  expect(preview.authorName).toBe(structuredToySharing ? '匿名侦探' : '本地署名')
  expect(preview.steps).toMatchObject([{ ...plan.steps[0], id: structuredToySharing ? 'share_0' : 'step-1' }])
  expect(toyShareLink('SP1-' + 'a'.repeat(4000))).toBe('')
})

test('accepts a short share link with a query parameter and prioritizes the fragment when present', () => {
  const token = 'a'.repeat(24)
  const other = 'b'.repeat(24)
  expect(shareKeyFromLocation(new URL(`https://example.com/?share=${token}`))).toBe(token)
  expect(shareKeyFromLocation(new URL(`https://example.com/?share=${token}#share=${other}`))).toBe(other)
})

test('Toy short links and fallback codes omit authored metadata and local action labels', async () => {
  const item = {
    ...plan, authorName: '自填署名', description: '私人备注',
    steps: [{ ...plan.steps[0], matchedRuleLabel: '本地标签' }],
  }
  const token = 'a'.repeat(24)
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ token }))
  vi.stubGlobal('fetch', fetcher)
  try {
    await expect(createToyShortShareLink(item)).resolves.toBe(toyShareLink(token))
    const [path, options] = fetcher.mock.calls[0]
    expect(path).toBe('https://amicbeam.fun/silver-palace/rotation-shares')
    const body = JSON.parse(String(options?.body))
    expect(Object.keys(body).sort()).toEqual(['enemyId', 'steps', 'team', 'totalSeconds'])
    expect(body.steps).toEqual([{ actionId, slot: 0, startTick: 0 }])
    const preview = await decodeShareCode(await encodeToyShareCode(item), config)
    expect(preview).toMatchObject({ title: toyRotationTitle(team), authorName: '匿名侦探', description: '' })
    expect(preview.steps[0]).toEqual({ id: 'share_0', actionId, slot: 0, startTick: 0 })
  } finally {
    vi.unstubAllGlobals()
  }
})

test('rejects old tokens, malformed codes and excessive timelines', async () => {
  await expect(decodeShareCode('a'.repeat(24), config)).rejects.toThrow('已停用')
  await expect(decodeShareCode('SP1-bad', config)).rejects.toThrow('分享码无效')
  await expect(encodeShareCode({ ...plan, totalSeconds: 1e10 }, '')).rejects.toThrow('排轴数据无效')
})

test('retired fixtures stay out of the static plaza', () => {
  expect(retired).toContain(zeroGoldRotation.id)
  expect(curatedRotations.filter(item => retired.includes(item.id))).toEqual([])
})

test('only sends public fields, omitting notes, local IDs and scores', () => {
  const data = uploadData({ ...plan, authorName: 'private' }, '  标题  ')
  expect(data.title).toBe('标题')
  expect(Object.keys(data).sort()).toEqual(['enemyId', 'rotationSettings', 'steps', 'team', 'title', 'totalSeconds'])
  expect(data.steps[0]).toEqual({ slot: 0, actionId, startTick: 0 })
})

test('sends the confirmed public fields and links updates without sharing local notes or scores', async () => {
  const fields = { title: '公开标题', authorName: '作者', description: '公开说明', tags: ['低金推荐'] }
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ ...fields, id: 'sp_test', publishedAt: '2026-12-14T00:00:00Z' }))
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('localStorage', { getItem: () => 'a'.repeat(64) })
  try {
    const result = await upload({ ...plan, authorName: 'private' }, fields, 'plan_local')
    expect(result).toMatchObject({ ...fields, sourcePlanId: 'plan_local', id: 'sp_test' })
    const [url, options] = fetcher.mock.calls[0]
    expect(url).toBe('https://amicbeam.fun/silver-palace/submissions')
    expect(options.method).toBe('POST')
    const body = JSON.parse(String(options.body))
    expect(body).toMatchObject({ ...fields, sourcePlanId: 'plan_local' })
    expect(body).not.toHaveProperty('dps')
    expect(body.steps[0]).not.toHaveProperty('id')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('reads anonymous pages without credentials and replays compatible entries', async () => {
  const row = { ...zeroGoldRotation, dps: -1, authorName: '作者', description: '简介', tags: ['破韧爆发'] }
  const fetcher = vi.fn(async () => Response.json({ items: [{ ...row, steps: [] }, row], before: 25 }))
  vi.stubGlobal('fetch', fetcher)
  try {
    const page = await loadPublicPage(config, 50)
    expect(fetcher).toHaveBeenCalledWith('https://amicbeam.fun/silver-palace/plaza.json?before=50',
      expect.objectContaining({ credentials: 'omit', headers: {}, method: 'GET' }))
    expect(page).toMatchObject({ before: 25, skipped: 1, items: [{
      dps: 4945, authorName: '作者', description: '简介', tags: ['破韧爆发'],
    }] })
  } finally {
    vi.unstubAllGlobals()
  }
})

test('reads a self-hosted public feed anonymously with the pagination cursor', async () => {
  const fetcher = vi.fn(async () => Response.json({ items: [], before: null }))
  vi.stubGlobal('fetch', fetcher)
  vi.stubEnv('VITE_ONLINE_PLAZA_FEED', '/silver-palace/plaza.json')
  try {
    await expect(loadPublicPage(config, 25)).resolves.toMatchObject({ items: [], before: null })
    expect(fetcher).toHaveBeenCalledWith('/silver-palace/plaza.json?before=25',
      expect.objectContaining({ credentials: 'omit', headers: {}, method: 'GET' }))
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})

test('preserves the zero-gold detective share with the 0.5s switch cooldown', async () => {
  const seed = zeroGoldRotation
  expect(seed.steps).toHaveLength(38)
  const copy = await decodeShareCode(await encodeShareCode(seed, seed.authorName), config)
  expect(copy).toMatchObject({
    title: '0金主角配队', enemyId: 'boss_cinderella_9001', goldCost: 0,
    totalSeconds: 44.8, totalDamage: 221533, dps: 4945,
    team: seed.team, rotationSettings: { ...seed.rotationSettings, executionClock: true },
  })
  expect(copy.steps).toEqual(alignCoaxialSwitches(seed.steps, config, seed.team[0].slot).steps)
  expect(copy.steps.find(({ id }) => id === 'search_13')?.startTick).toBe(166)
  const sharedAgain = await decodeShareCode(await encodeShareCode(copy, copy.authorName), config)
  expect(sharedAgain).toMatchObject({ totalSeconds: copy.totalSeconds, totalDamage: copy.totalDamage, dps: copy.dps })
})
