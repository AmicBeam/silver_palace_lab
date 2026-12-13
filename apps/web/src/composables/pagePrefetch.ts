export function createPagePrefetcher(nextPage: () => (() => Promise<unknown>) | undefined) {
  let pending = false
  let stopped = false

  function schedule() {
    if (pending || stopped) return
    pending = true
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 1500 })
    else window.setTimeout(run, 150)
  }

  function run() {
    const load = stopped ? undefined : nextPage()
    if (!load) {
      pending = false
      return
    }

    void load().catch(() => {
      // Prefetch is best effort. Navigation still uses the page's own loader.
    }).finally(() => {
      pending = false
      schedule()
    })
  }

  return {
    schedule,
    stop() { stopped = true },
  }
}
