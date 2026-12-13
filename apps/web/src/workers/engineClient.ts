import { ref } from 'vue'
import type { OptimizerProgress, OptimizerStandings } from '@sp-lab/engine'
import engineWorkerUrl from 'virtual:engine-worker-url'

let workerInstance: Worker | null = null
export const engineWorkerReady = ref(false)
let workerSeq = 1
interface WorkerUpdates {
  onProgress?: (progress: OptimizerProgress) => void
  onStandings?: (standings: OptimizerStandings) => void
}
const pendingCalls = new Map<number, WorkerUpdates & {
  resolve: (v: any) => void
  reject: (e: any) => void
}>()

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  if (!workerInstance) {
    try {
      const worker = new Worker(engineWorkerUrl, {
        type: 'module',
      })
      workerInstance = worker
      worker.onmessage = (ev) => {
        const { id, ready, ok, result, error, progress, standings } = ev.data
        if (ready) {
          engineWorkerReady.value = true
          return
        }
        const entry = pendingCalls.get(id)
        if (!entry) return
        if (progress) {
          entry.onProgress?.(progress)
          return
        }
        if (standings) {
          entry.onStandings?.(standings)
          return
        }
        pendingCalls.delete(id)
        if (ok) entry.resolve(result)
        else entry.reject(new Error(error))
      }
      worker.onerror = (event) => {
        const error = new Error(event.message || '计算进程异常结束')
        worker.terminate()
        workerInstance = null
        engineWorkerReady.value = false
        for (const entry of pendingCalls.values()) entry.reject(error)
        pendingCalls.clear()
      }
    } catch {
      return null
    }
  }
  return workerInstance
}

export async function callWorker<T>(
  type: string, payload: unknown, fallback: () => T | Promise<T>, updates?: WorkerUpdates,
): Promise<T> {
  const w = getWorker()
  if (!w) return fallback()
  const id = workerSeq++
  const request = JSON.parse(JSON.stringify(payload))
  return new Promise<T>((resolve, reject) => {
    pendingCalls.set(id, { resolve, reject, ...updates })
    try {
      w.postMessage({ id, type, payload: request })
    } catch (error) {
      pendingCalls.delete(id)
      reject(error)
    }
  })
}

export function warmOptimizerWorker() {
  getWorker()
}
