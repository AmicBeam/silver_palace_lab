import type { PlazaRotationItem } from './plazaAdapter'
import retiredSeedIds from '../../../plaza-seeds/retired.json'

export type PlazaPreviewItem = Pick<PlazaRotationItem,
  'id' | 'title' | 'description' | 'authorName' | 'enemyName' | 'tags' | 'dps' | 'totalSeconds'>

const retiredSeeds = new Set(retiredSeedIds)

export async function fetchPlazaPreview(signal: AbortSignal): Promise<PlazaPreviewItem[]> {
  const response = await fetch('/api/plaza/rotations?summary=1', { signal })
  if (!response.ok) throw new Error('广场概要加载失败')
  const { items } = await response.json() as { items: PlazaPreviewItem[] }
  return items.filter(({ id }) => !retiredSeeds.has(id))
}

async function requestSharedRotation(token: string): Promise<PlazaRotationItem> {
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) throw new Error('分享链接无效。')
  const response = await fetch(`/api/plaza/shares/${token}`, { signal: AbortSignal.timeout(7000) })
    .catch(() => { throw new Error('分享服务暂时不可用，请稍后重试。') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.item) throw new Error(data?.error || '无法打开分享的排轴。')
  return data.item
}

let sharedPreview: { token: string; request: Promise<PlazaRotationItem> } | undefined

export function previewSharedRotation(token: string): Promise<PlazaRotationItem> {
  const request = requestSharedRotation(token)
  const preview = { token, request }
  sharedPreview = preview
  void request.catch(() => {
    if (sharedPreview === preview) sharedPreview = undefined
  })
  return request
}

export function fetchSharedRotation(token: string): Promise<PlazaRotationItem> {
  const preview = sharedPreview
  sharedPreview = undefined
  return preview?.token === token ? preview.request : requestSharedRotation(token)
}
