export const shellProgress = 40

const resourceLinks = 'link[rel="modulepreload"], link[rel="stylesheet"]'

export async function loadWithProgress<T>(
  load: () => Promise<T>,
  report: (completed: number, total: number) => void,
): Promise<T> {
  const previous = new Set(document.querySelectorAll(resourceLinks))
  const result = load()
  // Vite adds preload links synchronously when a dynamic import starts.
  const resources = [...document.querySelectorAll<HTMLLinkElement>(resourceLinks)].filter((link) => !previous.has(link))
  const pending = new Set(resources.filter((link) => !performance.getEntriesByName(link.href, 'resource').length))
  const total = resources.length + 1
  const update = () => report(resources.length - pending.size, total)
  const onLoad = (event: Event) => {
    if (event.target instanceof HTMLLinkElement && pending.delete(event.target)) update()
  }
  document.addEventListener('load', onLoad, true)
  update()
  try {
    const value = await result
    report(total, total)
    return value
  } finally {
    document.removeEventListener('load', onLoad, true)
  }
}
