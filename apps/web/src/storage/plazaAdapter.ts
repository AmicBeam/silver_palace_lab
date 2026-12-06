import {
  CHARACTER_MAP,
  ENEMY_MAP,
  computeTeamInvestmentCost,
  createDefaultFormulaConfig,
  createDefaultMemberBuild,
  evaluateTeamStrategies,
  getDefaultEnemy,
} from '@sp-lab/engine'
import type { ElementType, RotationSettings, RotationStep, TeamMemberBuild } from '@sp-lab/engine'
import burningVideoSeed from '../../../plaza-seeds/burning-video.json'
import coldResonanceVideoSeed from '../../../plaza-seeds/cold-resonance-video.json'

export interface PlazaRotationItem {
  id: string
  title: string
  description: string
  authorName: string
  tags: string[]
  enemyId: string
  enemyName: string
  team: TeamMemberBuild[]
  steps: RotationStep[]
  rotationSettings?: RotationSettings
  charIds: string[]
  elements: ElementType[]
  phaseTransition: boolean
  goldCost: number
  maxConstellation: number
  dps: number
  totalDamage: number
  directDamage: number
  resonanceDamage: number
  stunWindowDamage: number
  totalSeconds: number
  stunCount: number
  resonanceCount: number
  slotShare: Record<number, number>
  likeCount: number
  importCount: number
  publishedAt: string
  isCuratedSeed?: boolean
  isOwner?: boolean
  sourcePlanId?: string
  notes?: string
  videoTiming?: {
    stunCycles: Array<{ startSec: number; lastObservedSec: number; recoveryComplete: boolean; vulnerability: string }>
    reactor?: { firstPipSec: number; firstCycleChains: Array<{ timeSec: number; character: string }> }
  }
}

export interface PublishPlazaPayload {
  title: string
  description: string
  authorName: string
  tags: string[]
  enemyId: string
  enemyName: string
  team: TeamMemberBuild[]
  steps: RotationStep[]
  rotationSettings?: RotationSettings
  charIds: string[]
  elements: ElementType[]
  phaseTransition: boolean
  goldCost: number
  maxConstellation: number
  dps: number
  totalDamage: number
  directDamage: number
  resonanceDamage: number
  stunWindowDamage: number
  totalSeconds: number
  stunCount: number
  resonanceCount: number
  slotShare: Record<number, number>
}

export interface PlazaQueryFilter {
  charIds?: string[]
  enemyId?: string
  element?: string
  tag?: string
  maxGold?: number
  maxConst?: number | null
  phaseOnly?: boolean
  q?: string
  sort?: 'dps' | 'likes' | 'imports' | 'newest'
}

const LOCAL_PLAZA_KEY = 'sp-lab-plaza-local-v1'
const LOCAL_LIKED_KEY = 'sp-lab-plaza-liked-v1'
const OWNER_KEY = 'sp-lab-plaza-owner-v1'

function ownerHeaders(create = false): Record<string, string> {
  try {
    let token = localStorage.getItem(OWNER_KEY) ?? ''
    if (!/^[a-f0-9]{64}$/.test(token)) {
      if (!create) return {}
      const bytes = crypto.getRandomValues(new Uint8Array(32))
      token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(OWNER_KEY, token)
    }
    return { Authorization: `Bearer ${token}` }
  } catch {
    if (create) throw new Error('浏览器无法保存发布凭据。')
    return {}
  }
}
const videoReferences: PlazaRotationItem[] = [burningVideoSeed, coldResonanceVideoSeed].map((seed) => ({
  ...seed,
  steps: seed.steps.map((step) => ({ ...step,
    timeBasis: step.timeBasis === 'visual' || step.timeBasis === 'display' ? step.timeBasis : undefined,
  })),
  elements: seed.elements as ElementType[],
  team: seed.team.map((member) => ({
    ...member,
    suitPieceCount: member.suitPieceCount === 4 ? 4 : member.suitPieceCount === 2 ? 2 : 0,
    revelationStudyLevels: [
      member.revelationStudyLevels[0] ?? 0,
      member.revelationStudyLevels[1] ?? 0,
      member.revelationStudyLevels[2] ?? 0,
    ],
  })),
}))

function buildCuratedSeeds(): PlazaRotationItem[] {
  const enemy = getDefaultEnemy()
  const cfg = createDefaultFormulaConfig()
  const seedSpecs: Array<{
    id: string
    title: string
    authorName: string
    description: string
    tags: string[]
    charIds: [string, string, string, string]
    constellations?: [number, number, number, number]
    likes: number
    imports: number
  }> = [
    {
      id: 'seed_phase_ashley_detective',
      title: '【假想实验】三色相变·侦探厄什栗破韧爆发轴',
      authorName: '白银实验室官方',
      description: '重力/燃烧/凝结三色触发 +42.7% 相变终伤，库拉蒂护盾破韧接处决回液滴，厄什栗+侦探窗口倾泻绝技。',
      tags: ['三色相变', '破韧爆发', '低金推荐'],
      charIds: ['1001', '1501', '1502', '1504'],
      likes: 42,
      imports: 118,
    },
    {
      id: 'seed_phase_alf_argos',
      title: '【假想实验】燃烧凝结电激·阿芙尔阁速切回釜轴',
      authorName: '白银实验室官方',
      description: '尔阁绝技 +15 液滴叠加全队攻，阿芙绝技 +10 液滴高频触发奇袭技轮转，雷可司补电激三色相变。',
      tags: ['三色相变', '奇袭速切', '高回转'],
      charIds: ['1004', '1007', '1503', '1504'],
      likes: 35,
      imports: 89,
    },
    {
      id: 'seed_phase_guna_cynthia',
      title: '【假想实验】纯化重力燃烧·古科振幅谐振爆发轴',
      authorName: '白银实验室官方',
      description: '古科绝技全队 +25% 振幅系数放大元素谐振爆发，馨西亚二世高速甜度续航，厄什栗主力直伤与极温双核。',
      tags: ['三色相变', '谐振振幅', '长轴稳定'],
      charIds: ['1501', '1016', '1505', '1001'],
      likes: 28,
      imports: 67,
    },
    {
      id: 'seed_phase_bentham_lorin',
      title: '【假想实验】凝结电激辐射·边沁劳伦双核破韧轴',
      authorName: '白银实验室官方',
      description: '劳伦+边沁双高频连段叠加凝结/电激谐振，咯噔队长补齐三色相变与持续压力输出。',
      tags: ['三色相变', '双核输出'],
      charIds: ['1008', '1006', '1009', '1007'],
      likes: 21,
      imports: 54,
    },
    {
      id: 'seed_high_inv_ashley',
      title: '【假想实验】高配本性 3 阶·红蔷薇穿防厄什栗轴',
      authorName: '白银实验室官方',
      description: '红蔷薇本性 III 绝技全队 20% 忽略防御力影响，配合侦探与尔阁三色相变冲榜。',
      tags: ['三色相变', '高配冲榜', '穿防'],
      charIds: ['1501', '1504', '1001', '1007'],
      constellations: [2, 3, 2, 1],
      likes: 31,
      imports: 76,
    },
  ]

  const out: PlazaRotationItem[] = []
  for (const spec of seedSpecs) {
    const team = spec.charIds.map((cid, idx) => {
      const m = createDefaultMemberBuild(idx, cid)
      if (spec.constellations) m.constellation = spec.constellations[idx]
      return m
    })
    const sims = evaluateTeamStrategies(team, enemy, cfg, 45)
    const best = sims[0]
    if (!best) continue
    const inv = computeTeamInvestmentCost(team)
    const elems = Array.from(
      new Set(
        team
          .map((m) => (m.characterId ? CHARACTER_MAP.get(m.characterId)?.element : null))
          .filter((e): e is ElementType => Boolean(e)),
      ),
    )
    out.push({
      id: spec.id,
      title: spec.title,
      description: spec.description,
      authorName: spec.authorName,
      tags: spec.tags,
      enemyId: enemy.id,
      enemyName: enemy.name,
      team,
      steps: best.steps,
      charIds: [...spec.charIds],
      elements: elems,
      phaseTransition: best.timeline.phaseTransitionActive,
      goldCost: inv.goldCost,
      maxConstellation: inv.maxConstellation,
      dps: best.timeline.dps,
      totalDamage: best.timeline.totalDamage,
      directDamage: best.timeline.directDamage,
      resonanceDamage: best.timeline.resonanceDamage,
      stunWindowDamage: best.timeline.stunWindowDamage,
      totalSeconds: best.timeline.totalSeconds,
      stunCount: best.timeline.stunCount,
      resonanceCount: best.timeline.resonanceCount,
      slotShare: { ...best.timeline.slotShare },
      likeCount: spec.likes,
      importCount: spec.imports,
      publishedAt: '2026-12-05T12:00:00.000Z',
      isCuratedSeed: true,
    })
  }
  return [...videoReferences, ...out]
}

function loadLocalItems(): PlazaRotationItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_PLAZA_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        let added = false
        for (const reference of videoReferences) {
          const index = parsed.findIndex((item) => item.id === reference.id)
          if (index < 0) {
            parsed.unshift(reference)
            added = true
            continue
          }
          const { likeCount, importCount } = parsed[index]
          parsed[index] = { ...reference, likeCount, importCount }
        }
        if (added) saveLocalItems(parsed)
        return parsed
      }
    }
  } catch {
    // ignore
  }
  const seeds = buildCuratedSeeds()
  try {
    localStorage.setItem(LOCAL_PLAZA_KEY, JSON.stringify(seeds))
  } catch {
    // ignore
  }
  return seeds
}

function saveLocalItems(items: PlazaRotationItem[]): void {
  try {
    localStorage.setItem(LOCAL_PLAZA_KEY, JSON.stringify(items))
  } catch {
    // ignore
  }
}

export function getLikedPlazaIds(): Set<string> {
  try {
    const raw = localStorage.getItem(LOCAL_LIKED_KEY)
    return new Set(raw ? JSON.parse(raw) : [])
  } catch {
    return new Set()
  }
}

function markLikedLocal(id: string): void {
  const s = getLikedPlazaIds()
  s.add(id)
  try {
    localStorage.setItem(LOCAL_LIKED_KEY, JSON.stringify(Array.from(s)))
  } catch {
    // ignore
  }
}

function normCharId(id: string): string {
  return id === '1002' ? '1001' : id
}

export function filterAndSortPlazaItems<T extends PlazaRotationItem>(items: T[], filter: PlazaQueryFilter): T[] {
  let list = [...items]
  if (filter.charIds?.length) {
    list = list.filter((it) => {
      const normalizedTeam = it.charIds.map(normCharId)
      return filter.charIds!.every((cid) => normalizedTeam.includes(normCharId(cid)))
    })
  }
  if (filter.enemyId) list = list.filter((it) => it.enemyId === filter.enemyId)
  if (filter.element) list = list.filter((it) => it.elements.includes(filter.element as ElementType))
  if (filter.tag) list = list.filter((it) => it.tags.includes(filter.tag!))
  if (filter.maxGold && filter.maxGold > 0) list = list.filter((it) => it.goldCost <= filter.maxGold!)
  if (filter.maxConst !== undefined && filter.maxConst !== null) {
    list = list.filter((it) => it.maxConstellation <= filter.maxConst!)
  }
  if (filter.phaseOnly) list = list.filter((it) => it.phaseTransition)
  if (filter.q?.trim()) {
    const q = filter.q.trim().toLowerCase()
    list = list.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.authorName.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q)),
    )
  }
  if (filter.sort === 'likes') list.sort((a, b) => b.likeCount - a.likeCount || b.dps - a.dps)
  else if (filter.sort === 'imports') list.sort((a, b) => b.importCount - a.importCount || b.dps - a.dps)
  else if (filter.sort === 'newest') list.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  else list.sort((a, b) => b.dps - a.dps || b.likeCount - a.likeCount)
  return list
}

export async function fetchPlazaRotations(
  filter: PlazaQueryFilter = {},
): Promise<{ items: PlazaRotationItem[]; backendMode: 'sqlite' | 'local' }> {
  const qs = new URLSearchParams()
  if (filter.charIds?.length) qs.set('charIds', filter.charIds.join(','))
  if (filter.enemyId) qs.set('enemyId', filter.enemyId)
  if (filter.element) qs.set('element', filter.element)
  if (filter.tag) qs.set('tag', filter.tag)
  if (filter.maxGold) qs.set('maxGold', String(filter.maxGold))
  if (filter.maxConst !== undefined && filter.maxConst !== null) qs.set('maxConst', String(filter.maxConst))
  if (filter.phaseOnly) qs.set('phaseOnly', '1')
  if (filter.q) qs.set('q', filter.q)
  if (filter.sort) qs.set('sort', filter.sort)

  try {
    const resp = await fetch(`/api/plaza/rotations?${qs.toString()}`, {
      headers: ownerHeaders(),
      signal: AbortSignal.timeout(2500),
    })
    if (resp.ok) {
      const data = await resp.json()
      return { items: data.items ?? [], backendMode: 'sqlite' }
    }
  } catch {
    // Fallback cleanly to local browser Plaza when static-only
  }
  const seeds = loadLocalItems().filter((item) => item.isCuratedSeed)
  return { items: filterAndSortPlazaItems(seeds, filter), backendMode: 'local' }
}

export function getLocalPlazaRotations(): PlazaRotationItem[] {
  return loadLocalItems().filter((item) => !item.isCuratedSeed).map((item) => ({ ...item, isOwner: true }))
}

export async function sharePlazaRotation(item: PlazaRotationItem, sourcePlanId: string): Promise<string> {
  const {
    title, description, authorName, tags, enemyId, enemyName, team, steps, rotationSettings, charIds, elements,
    phaseTransition, goldCost, maxConstellation, dps, totalDamage, directDamage, resonanceDamage,
    stunWindowDamage, totalSeconds, stunCount, resonanceCount, slotShare, publishedAt,
  } = item
  const response = await fetch('/api/plaza/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...ownerHeaders(true) },
    body: JSON.stringify({ sourcePlanId, snapshot: {
      title, description, authorName, tags, enemyId, enemyName, team, steps, rotationSettings, charIds, elements,
      phaseTransition, goldCost, maxConstellation, dps, totalDamage, directDamage, resonanceDamage,
      stunWindowDamage, totalSeconds, stunCount, resonanceCount, slotShare, publishedAt,
    } }),
    signal: AbortSignal.timeout(7000),
  }).catch(() => { throw new Error('分享服务暂时不可用，请稍后重试。') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !/^[A-Za-z0-9_-]{24}$/.test(data?.token)) {
    throw new Error(data?.error || '生成分享链接失败，请稍后重试。')
  }
  const url = new URL(window.location.pathname, window.location.origin)
  url.hash = `share=${data.token}`
  return url.href
}

export async function fetchSharedRotation(token: string): Promise<PlazaRotationItem> {
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) throw new Error('分享链接无效。')
  const response = await fetch(`/api/plaza/shares/${token}`, { signal: AbortSignal.timeout(7000) })
    .catch(() => { throw new Error('分享服务暂时不可用，请稍后重试。') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.item) throw new Error(data?.error || '无法打开分享的排轴。')
  return data.item
}

function localRotationSignature(payload: PublishPlazaPayload) {
  return JSON.stringify({
    enemyId: payload.enemyId,
    team: payload.team.map((m) => [m.characterId, m.level, m.motiveId, m.motiveRefinement, m.suitId, m.revelationId,
      m.constellation, m.gearIds ? [...m.gearIds].sort() : null, m.revelationAffixId ?? null]),
    steps: payload.steps.map((step) => [step.slot, step.actionId, step.startTick, step.durationTicksOverride ?? null,
      ...(step.timeBasis === 'visual' || step.timeBasis === 'display' ? [step.timeBasis] : [])]),
  })
}

export async function publishToPlaza(
  payload: PublishPlazaPayload,
  sourcePlanId: string,
): Promise<{ item: PlazaRotationItem; backendMode: 'sqlite' | 'local' }> {
  const local = loadLocalItems()
  const current = local.find((item) => !item.isCuratedSeed && item.sourcePlanId === sourcePlanId)
  if (!current) {
    const auth = ownerHeaders(true)
    const resp = await fetch('/api/plaza/rotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ ...payload, sourcePlanId }),
      signal: AbortSignal.timeout(7000),
    }).catch(() => { throw new Error('未能确认上传结果。本地原轴已保存，可重试上传。') })
    const data = await resp.json().catch(() => null)
    if (resp.ok && data?.item?.isOwner) return { item: data.item, backendMode: 'sqlite' }
    // A static host may return an HTML 404/405. An ambiguous request must never fork the public snapshot.
    if (data || ![404, 405].includes(resp.status)) {
      throw new Error(data?.error || '未能确认上传结果。本地原轴已保存，可重试上传。')
    }
  }

  const signature = localRotationSignature(payload)
  if (local.some((item) => item.id !== current?.id && localRotationSignature(item) === signature)) {
    throw new Error('广场中已存在相同配装与动作轴的快照，请调整后再发布。')
  }
  const item: PlazaRotationItem = {
    ...payload,
    id: current?.id ?? `plaza_local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    isOwner: true,
    sourcePlanId,
    likeCount: current?.likeCount ?? 0,
    importCount: current?.importCount ?? 0,
    publishedAt: new Date().toISOString(),
  }
  localStorage.setItem(LOCAL_PLAZA_KEY, JSON.stringify([item, ...local.filter((entry) => entry.id !== item.id)]))
  return { item, backendMode: 'local' }
}

export async function unpublishPlazaRotation(id: string): Promise<void> {
  const local = loadLocalItems()
  if (local.some((item) => item.id === id && !item.isCuratedSeed)) {
    localStorage.setItem(LOCAL_PLAZA_KEY, JSON.stringify(local.filter((item) => item.id !== id)))
    return
  }
  const resp = await fetch(`/api/plaza/rotations/${encodeURIComponent(id)}/unpublish`, {
    method: 'POST',
    headers: ownerHeaders(),
    signal: AbortSignal.timeout(7000),
  }).catch(() => { throw new Error('未能确认下架结果，可刷新后重试。') })
  const data = await resp.json().catch(() => null)
  if (!resp.ok || !data?.ok) throw new Error(data?.error || '下架失败，请稍后重试。')
}

export async function likePlazaRotation(id: string): Promise<number | null> {
  markLikedLocal(id)
  try {
    const resp = await fetch(`/api/plaza/rotations/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      signal: AbortSignal.timeout(2500),
    })
    if (resp.ok) {
      const data = await resp.json()
      return data.item?.likeCount ?? null
    }
  } catch {
    // local fallback
  }
  const local = loadLocalItems()
  const target = local.find((x) => x.id === id)
  if (target) {
    target.likeCount += 1
    saveLocalItems(local)
    return target.likeCount
  }
  return null
}

export async function recordPlazaImport(id: string): Promise<void> {
  try {
    const resp = await fetch(`/api/plaza/rotations/${encodeURIComponent(id)}/import`, {
      method: 'POST',
      signal: AbortSignal.timeout(2000),
    })
    if (resp.ok) return
  } catch {
    // local fallback
  }
  const local = loadLocalItems()
  const target = local.find((x) => x.id === id)
  if (target) {
    target.importCount += 1
    saveLocalItems(local)
  }
}

export function getEnemyDisplayName(enemyId: string): string {
  return ENEMY_MAP.get(enemyId)?.name ?? enemyId
}
