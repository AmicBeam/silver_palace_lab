import type { ElementType, RotationSettings, RotationStep, TeamMemberBuild, TimelineResult } from '@sp-lab/engine'
import retiredSeedIds from '../../../plaza-seeds/retired.json'

export const ROTATION_ROUND_TAGS = ['首轮', '循环轮', '首轮可循环', '首轮+循环轮']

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
  rotationSegments?: TimelineResult['rotationSegments']
  totalDamage: number
  directDamage: number
  resonanceDamage: number
  stunWindowDamage: number
  totalSeconds: number
  stunCount: number
  resonanceCount: number
  slotShare: Record<number, number>
  publishedAt: string
  isCuratedSeed?: boolean
  sourcePlanId?: string
  notes?: string
  videoTiming?: {
    stunCycles: Array<{ startSec: number; lastObservedSec: number; recoveryComplete: boolean; vulnerability: string }>
    reactor?: { firstPipSec: number; firstCycleChains: Array<{ timeSec: number; character: string }> }
  }
}

export interface PlazaQueryFilter {
  charIds?: string[]
  enemyId?: string
  element?: string
  tag?: string
  maxGold?: number
  maxConst?: number | null
  q?: string
  sort?: 'dps' | 'newest'
}

const LOCAL_PLAZA_KEY = 'sp-lab-plaza-local-v1'
const retiredSeeds = new Set(retiredSeedIds)

// Keep standalone snapshots saved by older versions, excluding retired built-ins.
export function getLocalPlazaRotations(): PlazaRotationItem[] {
  try {
    const items = JSON.parse(localStorage.getItem(LOCAL_PLAZA_KEY) ?? '[]') as PlazaRotationItem[]
    return items.filter((item) => !item.isCuratedSeed && !retiredSeeds.has(item.id))
  } catch {
    return []
  }
}

export function deleteLocalSnapshot(id: string) {
  const items = getLocalPlazaRotations()
  if (!items.some((item) => item.id === id)) throw new Error('本地快照不存在。')
  localStorage.setItem(LOCAL_PLAZA_KEY, JSON.stringify(items.filter((item) => item.id !== id)))
}

function normCharId(id: string): string {
  return id === '1002' ? '1001' : id
}

export function plazaDamageMetrics(item: PlazaRotationItem) {
  return item.rotationSegments?.cycle ?? item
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
  if (filter.sort === 'newest') list.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  else list.sort((a, b) => plazaDamageMetrics(b).dps - plazaDamageMetrics(a).dps)
  return list
}
