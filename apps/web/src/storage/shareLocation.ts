export const shortSharesEnabled = import.meta.env.VITE_SHORT_SHARES === '1'
export const toyShortSharesEnabled = import.meta.env.VITE_TOY_SHORT_SHARES === '1'
export const structuredToyPublishing = import.meta.env.VITE_ONLINE_PLAZA === 'toy-structured'
export const structuredToySharing = toyShortSharesEnabled || structuredToyPublishing

const toyPage = 'https://www.bilibili.com/toy/silver-palace-lab/index.html'
const maxToyLinkLength = 4000

type ShareLocation = Pick<Location, 'search' | 'hash'>

export function shareKeyFromLocation(location: ShareLocation): string {
  const hashKey = new URLSearchParams(location.hash.slice(1)).get('share')
  return hashKey || (!shortSharesEnabled && new URLSearchParams(location.search).get('share')) || ''
}

export function clearShareKey() {
  const url = new URL(window.location.href)
  const hash = new URLSearchParams(url.hash.slice(1))
  if (hash.has('share')) {
    hash.delete('share')
    url.hash = hash.toString()
  }
  if (!shortSharesEnabled) url.searchParams.delete('share')
  window.history.replaceState(window.history.state, '', url)
}

export function toyShareLink(code: string): string {
  if (!code) return ''
  const url = new URL(toyPage)
  url.searchParams.set('share', code)
  const link = url.href
  return link.length <= maxToyLinkLength ? link : ''
}
