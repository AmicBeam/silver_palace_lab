import {
  ENEMY_MAP,
  findRotationImprovements,
  getDefaultEnemy,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  rankLoadoutForSlot,
} from '@sp-lab/engine'
import type {
  CatalystOptimizationRequest,
  FormulaConfig,
  OptimizerRequest,
  OwnedMotiveItem,
  RotationImprovementRequest,
  RotationSettings,
  RotationStep,
  SuitRankingInventory,
  TeamMemberBuild,
} from '@sp-lab/engine'

export type WorkerRequest =
  | {
      id: number
      type: 'evaluate_strategies'
      payload: RotationImprovementRequest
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
        suitInventory?: SuitRankingInventory
      }
    }

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  try {
    if (req.type === 'evaluate_strategies') {
      const result = findRotationImprovements(req.payload)
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'optimize_box') {
      const result = optimizeFromPlayerBox(req.payload)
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
