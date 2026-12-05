import {
  CHARACTER_MAP,
  ENEMY_MAP,
  computeTeamInvestmentCost,
  createDefaultFormulaConfig,
  createDefaultMemberBuild,
  evaluateTeamStrategies,
  getDefaultEnemy,
} from '@sp-lab/engine'
import type { ElementType, RotationStep, TeamMemberBuild } from '@sp-lab/engine'
import burningVideoSeed from '../../../plaza-seeds/burning-video.json'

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
const burningVideo: PlazaRotationItem = {
  ...burningVideoSeed,
  elements: burningVideoSeed.elements as ElementType[],
  team: burningVideoSeed.team.map((member) => ({
    ...member,
    suitPieceCount: member.suitPieceCount === 4 ? 4 : member.suitPieceCount === 2 ? 2 : 0,
    revelationStudyLevels: [
      member.revelationStudyLevels[0] ?? 0,
      member.revelationStudyLevels[1] ?? 0,
      member.revelationStudyLevels[2] ?? 0,
    ],
  })),
}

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
  return [burningVideo, ...out]
}

function loadLocalItems(): PlazaRotationItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_PLAZA_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && parsed.length > 0) {
        const index = parsed.findIndex((item) => item.id === burningVideo.id)
        if (index >= 0) {
          const { likeCount, importCount } = parsed[index]
          parsed[index] = { ...burningVideo, likeCount, importCount }
          return parsed
        }
        const withReference = [burningVideo, ...parsed]
        saveLocalItems(withReference)
        return withReference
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
  return loadLocalItems().filter((item) => !item.isCuratedSeed)
}

export async function publishToPlaza(
  payload: PublishPlazaPayload,
): Promise<{ item: PlazaRotationItem; backendMode: 'sqlite' | 'local' }> {
  try {
    const resp = await fetch('/api/plaza/rotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3500),
    })
    if (resp.status === 409) {
      const err = await resp.json().catch(() => ({}))
      throw new Error(err.error || '广场中已存在相同配装与动作轴的快照')
    }
    if (resp.ok) {
      const data = await resp.json()
      return { item: data.item, backendMode: 'sqlite' }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('已存在')) throw err
    // Fallback to local Plaza persistence
  }

  const local = loadLocalItems()
  const sig = JSON.stringify({
    enemyId: payload.enemyId,
    team: payload.team.map((m) => [m.characterId, m.motiveId, m.suitId, m.revelationId, m.constellation, ...(m.gearIds ? [[...m.gearIds].sort()] : []), ...(m.revelationAffixId ? [{ affix: m.revelationAffixId }] : [])]),
    steps: payload.steps.map((s) => [s.slot, s.actionId, s.startTick]),
  })
  const dup = local.find(
    (it) =>
      JSON.stringify({
        enemyId: it.enemyId,
        team: it.team.map((m) => [m.characterId, m.motiveId, m.suitId, m.revelationId, m.constellation, ...(m.gearIds ? [[...m.gearIds].sort()] : []), ...(m.revelationAffixId ? [{ affix: m.revelationAffixId }] : [])]),
        steps: it.steps.map((s) => [s.slot, s.actionId, s.startTick]),
      }) === sig,
  )
  if (dup) {
    throw new Error('广场中已存在相同配装与动作轴的快照，请调整后再发布。')
  }

  const created: PlazaRotationItem = {
    ...payload,
    id: `plaza_local_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    likeCount: 0,
    importCount: 0,
    publishedAt: new Date().toISOString(),
  }
  saveLocalItems([created, ...local])
  return { item: created, backendMode: 'local' }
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
