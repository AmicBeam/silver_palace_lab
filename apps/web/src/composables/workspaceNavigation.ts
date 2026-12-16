import { reactive, ref, watch } from 'vue'
import { shareKeyFromLocation } from '../storage/shareLocation'

const navPages = ['build', 'timeline', 'plaza', 'optimizer', 'catalog', 'tiers'] as const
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

function linkedPage(): NavPage | undefined {
  if (typeof window === 'undefined') return
  if (shareKeyFromLocation(window.location)) return 'plaza'
  if (window.location.hash === '#tiers') return 'tiers'
}

function initialPage(): NavPage {
  const linked = linkedPage()
  if (linked) return linked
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
  if (typeof window !== 'undefined' && window.location.hash === '#tiers' && page !== 'tiers') {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }
  try {
    localStorage.setItem(activePageKey, page)
  } catch {
    // The selected page still works when browser storage is unavailable.
  }
}, { flush: 'sync' })
export function openSharedPage() {
  const linked = linkedPage()
  if (!linked) return
  openingSharePage = true
  activePage.value = linked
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
