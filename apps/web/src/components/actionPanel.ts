import type { ElementType, StatMap } from '@sp-lab/engine'

export const actionNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })

export function actionPercent(value: number): string {
  return `${actionNumber.format(value * 100)}%`
}

export function actionTime(tick: number): string {
  return `${(tick / 10).toFixed(1)}s`
}

export function actionPanelRows(stats: StatMap, element: ElementType) {
  return [
    { label: '攻击力', value: actionNumber.format(Math.floor(stats.atk)) },
    { label: '生命值', value: actionNumber.format(Math.floor(stats.hp)) },
    { label: '防御力', value: actionNumber.format(Math.floor(stats.def)) },
    { label: '暴击率 / 暴伤', value: `${actionPercent(stats.critRate)} / ${actionPercent(stats.critDmg)}` },
    { label: '谐振暴击 / 倍率', value: `${actionPercent(stats.ampRate)} / ${actionPercent(stats.ampMult)}` },
    { label: '绝技准备效率', value: actionPercent(stats.ultChargeEff) },
    { label: '破势伤害', value: actionPercent(stats.stunDmgBonus) },
    { label: '击破增势', value: actionNumber.format(stats.breakBoost) },
    { label: `${element}伤害加成`, value: actionPercent(stats.elemDmg[element]) },
    { label: '通用伤害加成', value: actionPercent(stats.allDmg) },
  ]
}
