import {
  ENEMY_MAP,
  evaluateTeamStrategies,
  getDefaultEnemy,
  optimizeFromPlayerBox,
  rankLoadoutForSlot,
  simulateStrategy,
} from '@sp-lab/engine'
import type {
  FormulaConfig,
  OptimizerRequest,
  RotationStep,
  TeamMemberBuild,
  TeamStrategy,
} from '@sp-lab/engine'

export type WorkerRequest =
  | {
      id: number
      type: 'evaluate_strategies'
      payload: {
        team: TeamMemberBuild[]
        enemyId: string
        formulaConfig: FormulaConfig
        targetDurationSec: number
      }
    }
  | {
      id: number
      type: 'simulate_strategy'
      payload: {
        team: TeamMemberBuild[]
        strategy: TeamStrategy
        enemyId: string
        formulaConfig: FormulaConfig
      }
    }
  | {
      id: number
      type: 'optimize_box'
      payload: OptimizerRequest
    }
  | {
      id: number
      type: 'rank_loadout'
      payload: {
        team: TeamMemberBuild[]
        slot: number
        steps: RotationStep[]
        enemyId: string
        formulaConfig: FormulaConfig
      }
    }

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data
  try {
    if (req.type === 'evaluate_strategies') {
      const enemy = ENEMY_MAP.get(req.payload.enemyId) ?? getDefaultEnemy()
      const result = evaluateTeamStrategies(
        req.payload.team,
        enemy,
        req.payload.formulaConfig,
        req.payload.targetDurationSec,
      )
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'simulate_strategy') {
      const enemy = ENEMY_MAP.get(req.payload.enemyId) ?? getDefaultEnemy()
      const result = simulateStrategy(
        req.payload.team,
        req.payload.strategy,
        enemy,
        req.payload.formulaConfig,
      )
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'optimize_box') {
      const result = optimizeFromPlayerBox(req.payload)
      self.postMessage({ id: req.id, ok: true, result })
      return
    }
    if (req.type === 'rank_loadout') {
      const enemy = ENEMY_MAP.get(req.payload.enemyId) ?? getDefaultEnemy()
      const result = rankLoadoutForSlot({
        team: req.payload.team,
        slot: req.payload.slot,
        steps: req.payload.steps,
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
