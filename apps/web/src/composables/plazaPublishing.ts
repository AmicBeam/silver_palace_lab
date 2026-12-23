import { ref, shallowRef } from 'vue'
import type { Submission } from '../storage/onlinePlaza'
import type { SavedRotationPlan } from '../storage/storageAdapter'
import { structuredToyPublishing } from '../storage/shareLocation'

export const canPublish = import.meta.env.VITE_ONLINE_PLAZA === '1' || structuredToyPublishing
export const publications = shallowRef<Submission[]>([])
export const publishDialog = shallowRef<
  | { mode: 'publish'; plan: SavedRotationPlan; workspace?: boolean }
  | { mode: 'manage' }
  | { mode: 'withdraw'; item: Submission }
>()
export const publicationChange = shallowRef<{ id: string; removed: boolean; message: string }>()
export const publicationError = ref('')

export function linkedPublication(id: string | null) {
  return id ? publications.value.find(item => item.sourcePlanId === id) : undefined
}

export function ownedPublication(id: string) {
  return publications.value.find(item => item.id === id)
}

let version = 0
export async function refreshPublications() {
  if (!canPublish) return
  const request = ++version
  try {
    const { mySubmissions } = await import('../storage/onlinePlaza')
    const rows = await mySubmissions()
    if (version === request) {
      publications.value = rows
      publicationError.value = ''
    }
  } catch {
    if (version === request) publicationError.value = '读取我的发布失败，请重试'
  }
}

export function recordPublication(item: Submission, removed: boolean, message: string) {
  version++
  publicationError.value = ''
  const others = publications.value.filter(row => row.id !== item.id)
  publications.value = removed ? others : [item, ...others]
  publicationChange.value = { id: item.id, removed, message }
}
