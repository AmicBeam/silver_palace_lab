import {
  ENEMY_MAP,
  searchTeamRotations,
  getDefaultEnemy,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  rankLoadoutForSlot,
} from '@sp-lab/engine'
import type {
  CatalystOptimizationRequest,
  FormulaConfig,
  OptimizerRequest,
  RotationSearchDuration,
  RotationSettings,
  RotationStep,
  TeamMemberBuild,
} from '@sp-lab/engine'

export type WorkerRequest =
  | {
      id: number
      type: 'evaluate_strategies'
      payload: {
        team: TeamMemberBuild[]
        enemyId: string
        formulaConfig: FormulaConfig
        duration: RotationSearchDuration
      }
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
      }
    }

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  try {
    if (req.type === 'evaluate_strategies') {
      const enemy = ENEMY_MAP.get(req.payload.enemyId) ?? getDefaultEnemy()
      const result = searchTeamRotations(
        req.payload.team,
        enemy,
        req.payload.formulaConfig,
        req.payload.duration,
      )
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
      const enemy = ENEMY_MAP.get(req.payload.enemyId) ?? getDefaultEnemy()
      const result = rankLoadoutForSlot({
        team: req.payload.team,
        slot: req.payload.slot,
        steps: req.payload.steps,
        endTick: req.payload.endTick,
        rotationSettings: req.payload.rotationSettings,
        enemy,
        formulaConfig: req.payload.formulaConfig,
      })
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
