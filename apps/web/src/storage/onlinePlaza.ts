import type { FormulaConfig } from '@sp-lab/engine'
import { replaySnapshot, type Snapshot } from './shareCode'
import type { PlazaRotationItem } from './plazaAdapter'

const root = 'https://amicbeam.fun/silver-palace'
const key = 'sp-lab-plaza-owner-v1'
export type Submission = { id: string; title: string; approved: boolean }
type Entry = Omit<Snapshot, 'description' | 'authorName'> & { id: string; publishedAt: string }

function token(create: boolean) {
  let value = localStorage.getItem(key)
  if (!value && create) {
    value = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(key, value)
  }
  return value
}

async function request(url: string, credential?: string, data?: unknown) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch(url, {
      method: credential ? 'POST' : 'GET',
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
      headers: credential ? { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' } : {},
      body: data ? JSON.stringify(data) : undefined,
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || '广场暂不可用')
    return payload
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError || controller.signal.aborted) {
      throw new Error('广场连接失败，请稍后重试')
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function uploadData(item: Snapshot, title: string) {
  const { enemyId, team, steps, rotationSettings, totalSeconds } = item
  return {
    title: title.trim(), enemyId, team, rotationSettings, totalSeconds,
    steps: steps.map(({ slot, actionId, startTick, timeBasis, durationTicksOverride }) =>
      ({ slot, actionId, startTick, timeBasis, durationTicksOverride })),
  }
}

export async function upload(item: Snapshot, title: string): Promise<Submission> {
  const owner = token(true)
  if (!owner) throw new Error('需要允许本地存储才能管理投稿')
  const result = await request(root + '/submissions', owner, uploadData(item, title))
  return { ...result, title }
}

export async function mySubmissions(): Promise<Submission[]> {
  const owner = token(false)
  return owner ? (await request(root + '/mine', owner)).items : []
}

export async function withdraw(id: string) {
  const owner = token(false)
  if (!owner) throw new Error('请在投稿的浏览器操作')
  await request(root + '/submissions/' + encodeURIComponent(id) + '/withdraw', owner)
}

export async function loadPublicPage(config: FormulaConfig, before?: number) {
  const feed = import.meta.env.VITE_ONLINE_PLAZA_FEED || root + '/plaza.json'
  const result: { items: Entry[]; before: number | null } =
    await request(feed + (before ? '?before=' + before : ''))
  const items: PlazaRotationItem[] = []
  let skipped = 0
  for (const entry of result.items) {
    try {
      const card = replaySnapshot({ ...entry, description: '', authorName: '匿名侦探' }, config)
      items.push({ ...card, id: entry.id, publishedAt: entry.publishedAt })
    } catch {
      skipped++
    }
  }
  return { items, before: result.before, skipped }
}
