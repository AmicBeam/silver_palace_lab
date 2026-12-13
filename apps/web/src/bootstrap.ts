import { loadWithProgress, shellProgress } from './loadingProgress'

async function start() {
  const screen = document.querySelector<HTMLElement>('#startup-screen')!
  const status = screen.querySelector<HTMLElement>('#startup-status')!
  const progress = screen.querySelector('progress')!
  const percent = screen.querySelector('output')!
  const setProgress = (value: number) => {
    progress.value = value
    percent.value = `${value}%`
  }

  status.textContent = '正在加载页面资源…'

  try {
    const { mountApp } = await loadWithProgress(
      () => import('./main'),
      (completed, total) => setProgress(Math.floor((completed + 1) * shellProgress / (total + 1))),
    )
    mountApp()
  } catch {
    status.textContent = '页面启动失败'
    screen.querySelector('button')!.hidden = false
  }
}

void start()
