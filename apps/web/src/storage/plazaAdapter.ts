import {
  ENEMY_MAP,
  REVELATION_MAP,
  revelationResearchSignature,
} from '@sp-lab/engine'
import type { ElementType, RotationSettings, RotationStep, TeamMemberBuild } from '@sp-lab/engine'
import retiredSeedIds from '../../../plaza-seeds/retired.json'

export { fetchSharedRotation } from './plazaPreview'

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
const retiredSeeds = new Set(retiredSeedIds)

function loadLocalItems(): PlazaRotationItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL_PLAZA_KEY) ?? 'null')
    if (!Array.isArray(parsed)) return []
    const items = (parsed as PlazaRotationItem[]).filter(({ id }) => !retiredSeeds.has(id))
    if (items.length !== parsed.length) saveLocalItems(items)
    return items.map((item) => ({ ...item, tags: item.tags.filter((tag) => tag !== '三色相变') }))
  } catch {
    return []
  }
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
  if (filter.q) qs.set('q', filter.q)
  if (filter.sort) qs.set('sort', filter.sort)

  try {
    const resp = await fetch(`/api/plaza/rotations?${qs.toString()}`, {
      headers: ownerHeaders(),
      signal: AbortSignal.timeout(2500),
    })
    if (resp.ok) {
      const data = await resp.json()
      const items = (data.items ?? []) as PlazaRotationItem[]
      return { items: items.filter(({ id }) => !retiredSeeds.has(id)), backendMode: 'sqlite' }
    }
  } catch {
    // 本地排轴通过 getLocalPlazaRotations 单独读取。
  }
  return { items: [], backendMode: 'local' }
}

export function getLocalPlazaRotations(): PlazaRotationItem[] {
  return loadLocalItems().filter((item) => !item.isCuratedSeed).map((item) => ({ ...item, isOwner: true }))
}

export async function sharePlazaRotation(item: PlazaRotationItem, sourcePlanId: string): Promise<string> {
  const {
    title, description, authorName, tags, enemyId, enemyName, team, steps, rotationSettings, charIds, elements,
    goldCost, maxConstellation, dps, totalDamage, directDamage, resonanceDamage,
    stunWindowDamage, totalSeconds, stunCount, resonanceCount, slotShare, publishedAt,
  } = item
  const response = await fetch('/api/plaza/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...ownerHeaders(true) },
    body: JSON.stringify({ sourcePlanId, snapshot: {
      title, description, authorName, tags, enemyId, enemyName, team, steps, rotationSettings, charIds, elements,
      goldCost, maxConstellation, dps, totalDamage, directDamage, resonanceDamage,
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

function localRotationSignature(payload: PublishPlazaPayload) {
  return JSON.stringify({
    enemyId: payload.enemyId,
    team: payload.team.map((m) => [m.characterId, m.level, m.motiveId, m.motiveRefinement, m.suitId, m.revelationId,
      m.constellation, m.gearIds ? [...m.gearIds].sort() : null,
      revelationResearchSignature(m.revelationResearch),
      ...(m.revelationId ? (REVELATION_MAP.get(m.revelationId)?.substats ?? [])
        .map((_, slot) => m.revelationStudyLevels?.[slot] ?? 0) : []),
      ...([m.gearRefinements, m.motiveLevel, m.motiveBreakStage, m.breakStage, m.talentNodeIds].some((value) => value !== undefined)
        ? [m.gearRefinements && Object.entries(m.gearRefinements).sort(), m.motiveLevel, m.motiveBreakStage,
          m.breakStage, m.talentNodeIds && [...m.talentNodeIds].sort((a, b) => a - b)] : []),
    ]),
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
