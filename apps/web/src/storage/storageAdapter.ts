import type { FormulaConfig, PlayerBoxSnapshot, RotationSettings, RotationStep, TeamMemberBuild } from '@sp-lab/engine'

export interface SavedRotationPlan {
  id: string
  title: string
  note: string
  enemyId: string
  team: TeamMemberBuild[]
  steps: RotationStep[]
  endTick?: number
  rotationSettings?: RotationSettings
  dps: number
  totalDamage: number
  updatedAt: string
}

/**
 * Pluggable persistence interface.
 * Default implementation uses browser IndexedDB (zero backend required);
 * future Flask/FastAPI backend can implement this same interface for cloud saves & plaza.
 */
export interface StorageAdapter {
  loadBoxes(): Promise<PlayerBoxSnapshot[]>
  saveBox(box: PlayerBoxSnapshot): Promise<void>
  deleteBox(id: string): Promise<void>
  loadPlans(): Promise<SavedRotationPlan[]>
  savePlan(plan: SavedRotationPlan): Promise<void>
  deletePlan(id: string): Promise<void>
  loadFormulaConfig(): Promise<FormulaConfig | null>
  saveFormulaConfig(cfg: FormulaConfig): Promise<void>
}

const DB_NAME = 'silver_palace_lab_db'
const DB_VERSION = 1

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('boxes')) db.createObjectStore('boxes', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('plans')) db.createObjectStore('plans', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly')
    const req = tx.objectStore(storeName).getAll()
    req.onsuccess = () => resolve((req.result ?? []) as T[])
    req.onerror = () => reject(req.error)
  })
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).put(JSON.parse(JSON.stringify(value)))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export class IndexedDbStorageAdapter implements StorageAdapter {
  async loadBoxes(): Promise<PlayerBoxSnapshot[]> {
    try {
      return await idbGetAll<PlayerBoxSnapshot>('boxes')
    } catch {
      return []
    }
  }

  async saveBox(box: PlayerBoxSnapshot): Promise<void> {
    await idbPut('boxes', box)
  }

  async deleteBox(id: string): Promise<void> {
    await idbDelete('boxes', id)
  }

  async loadPlans(): Promise<SavedRotationPlan[]> {
    try {
      const list = await idbGetAll<SavedRotationPlan>('plans')
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } catch {
      return []
    }
  }

  async savePlan(plan: SavedRotationPlan): Promise<void> {
    await idbPut('plans', plan)
  }

  async deletePlan(id: string): Promise<void> {
    await idbDelete('plans', id)
  }

  async loadFormulaConfig(): Promise<FormulaConfig | null> {
    try {
      const items = await idbGetAll<{ key: string; value: FormulaConfig }>('kv')
      const config = items.find((i) => i.key === 'formulaConfig')?.value ?? null
      if (config && 'durationOverrides' in config) delete config.durationOverrides
      return config
    } catch {
      return null
    }
  }

  async saveFormulaConfig(cfg: FormulaConfig): Promise<void> {
    await idbPut('kv', { key: 'formulaConfig', value: cfg })
  }
}

export const storage: StorageAdapter = new IndexedDbStorageAdapter()
