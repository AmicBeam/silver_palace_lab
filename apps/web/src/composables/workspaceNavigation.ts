import { reactive, ref, watch } from 'vue'
import { shareKeyFromLocation } from '../storage/shareLocation'

const navPages = ['build', 'timeline', 'plaza', 'optimizer', 'catalog'] as const
export type NavPage = typeof navPages[number]

const activePageKey = 'sp-lab-active-page'
export const workspaceStorageKey = 'sp-lab-last-workspace-v1'
export const plazaStartupQuery = ref('')
let plazaStartupSelection: string | undefined

export function selectPlazaStartupItem(id: string) {
  plazaStartupSelection = id
}

export function takePlazaStartupSelection() {
  const selected = plazaStartupSelection
  plazaStartupSelection = undefined
  return selected
}

function hasShareLink(): boolean {
  return typeof window !== 'undefined' && Boolean(shareKeyFromLocation(window.location))
}

function initialPage(): NavPage {
  if (hasShareLink()) return 'plaza'
  try {
    const saved = localStorage.getItem(activePageKey)
    return navPages.find((page) => page === saved) ?? 'plaza'
  } catch {
    return 'plaza'
  }
}

export const activePage = ref<NavPage>(initialPage())
export const pageLoadingProgress = reactive<Partial<Record<NavPage, number>>>({})
let openingSharePage = false
watch(activePage, (page) => {
  if (openingSharePage) return
  try {
    localStorage.setItem(activePageKey, page)
  } catch {
    // The selected page still works when browser storage is unavailable.
  }
}, { flush: 'sync' })
export function openSharedPage() {
  if (!hasShareLink()) return
  openingSharePage = true
  activePage.value = 'plaza'
  openingSharePage = false
}

export const theme = ref<'light' | 'dark'>(
  typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
)
export const settingsOpen = ref(false)

export function setTheme(next: 'light' | 'dark') {
  theme.value = next
  document.documentElement.dataset.theme = next
  document.documentElement.style.colorScheme = next
  try {
    localStorage.setItem('sp-lab-theme', next)
  } catch {
    // ignore
  }
}
