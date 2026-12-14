import {
  ENEMY_MAP,
  getDefaultEnemy,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  optimizeTimeline,
  rankLoadoutForSlot,
} from '@sp-lab/engine'
import type {
  CatalystOptimizationRequest,
  FormulaConfig,
  OptimizerRequest,
  OwnedMotiveItem,
  OwnedRevelationItem,
  RotationSettings,
  RotationStep,
  SuitRankingInventory,
  TeamMemberBuild,
  TimelineOptimizationRequest,
} from '@sp-lab/engine'

export type WorkerRequest =
  | {
      id: number
      type: 'evaluate_strategies'
      payload: TimelineOptimizationRequest
    }
  | {
      id: number
      type: 'optimize_box'
      payload: OptimizerRequest
    }
  | {
      id: number
      type: 'optimize_catalysts'
      payload: CatalystOptimizationRequest
    }
  | {
      id: number
      type: 'rank_loadout'
      payload: {
        team: TeamMemberBuild[]
        slot: number
        steps: RotationStep[]
        endTick: number
        rotationSettings?: RotationSettings
        enemyId: string
        formulaConfig: FormulaConfig
        ownedMotives?: OwnedMotiveItem[]
        ownedRevelations?: OwnedRevelationItem[]
        warehouseResearchLevel?: number | null
        suitInventory?: SuitRankingInventory
      }
    }

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  try {
    if (req.type === 'evaluate_strategies') {
      const result = optimizeTimeline(req.payload, { fastBlankSearch: true })
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'optimize_box') {
      let lastEnumerationUpdate = -Infinity
      const result = optimizeFromPlayerBox(req.payload, (progress) => {
        if (progress.phase === 'matching') {
          const now = performance.now()
          const intermediate = progress.completed > 0 && progress.completed < progress.total
          if (intermediate && now - lastEnumerationUpdate < 75) return
          lastEnumerationUpdate = now
        }
        self.postMessage({ id: req.id, progress })
      }, (standings) => self.postMessage({ id: req.id, standings }))
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'optimize_catalysts') {
      self.postMessage({ id: req.id, ok: true, result: optimizeTeamCatalysts(req.payload) })
      return
    }
    if (req.type === 'rank_loadout') {
      const { enemyId, ...request } = req.payload
      const enemy = ENEMY_MAP.get(enemyId) ?? getDefaultEnemy()
      const result = rankLoadoutForSlot({ ...request, enemy })
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

self.postMessage({ ready: true })
