async function start() {
  const screen = document.querySelector<HTMLElement>('#startup-screen')!
  const status = screen.querySelector<HTMLElement>('#startup-status')!
  const progress = screen.querySelector('progress')!
  const percent = screen.querySelector('output')!
  const setProgress = (value: number) => {
    progress.value = value
    percent.value = `${value}%`
  }

  // Vite adds the app's module and stylesheet preloads when this import starts.
  const application = import('./main')
  const resources = [...document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"], link[rel="stylesheet"]')]
  const pending = new Set(resources.filter((link) => !performance.getEntriesByName(link.href, 'resource').length))
  const total = resources.length + 2 // The bootstrap and the mounted app.
  const update = () => setProgress(Math.floor((resources.length + 1 - pending.size) * 100 / total))
  const onLoad = (event: Event) => {
    if (event.target instanceof HTMLLinkElement && pending.delete(event.target)) update()
  }
  document.addEventListener('load', onLoad, true)
  status.textContent = '正在加载页面资源…'
  update()

  try {
    const { mountApp } = await application
    setProgress(100)
    mountApp()
  } catch {
    status.textContent = '页面启动失败'
    screen.querySelector('button')!.hidden = false
  } finally {
    document.removeEventListener('load', onLoad, true)
  }
}

void start()
