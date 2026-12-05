<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  CHARACTER_MAP,
  MOTIVE_MAP,
  REVELATION_MAP,
  SUBSTAT_UNIT_VALUES,
  SUIT_MAP,
  computeTeamInvestmentCost,
} from '@sp-lab/engine'
import type { SubstatAllocation } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const props = defineProps<{
  open: boolean
  slotIndex: number
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
}>()

const store = useLabStore()
const activeSlot = ref(props.slotIndex)
const exporting = ref(false)
const copiedText = ref(false)

watch(
  () => props.slotIndex,
  (v) => {
    activeSlot.value = v
  },
)

const SLOT_PALETTE = [
  { bg: '#2563eb', soft: 'rgba(37,99,235,0.14)', text: '#1d4ed8' },
  { bg: '#dc2626', soft: 'rgba(220,38,38,0.14)', text: '#b91c1c' },
  { bg: '#059669', soft: 'rgba(5,150,105,0.14)', text: '#047857' },
  { bg: '#9333ea', soft: 'rgba(147,51,234,0.14)', text: '#7e22ce' },
]

const SKILL_COLORS: Record<string, string> = {
  Ultimate: '#dc2626',
  Execution: '#b45309',
  ChainSkill: '#ea580c',
  SelfSkill: '#0d9488',
  ChargeAttack: '#6366f1',
  BasicAttack: '#3b82f6',
  AssistantAttack: '#64748b',
}

const member = computed(() => store.team.value[activeSlot.value] ?? store.team.value[0])
const charDef = computed(() =>
  member.value?.characterId ? CHARACTER_MAP.get(member.value.characterId) ?? null : null,
)
const computedStats = computed(() => store.teamStats.value.members.get(activeSlot.value) ?? null)
const motive = computed(() => (member.value?.motiveId ? MOTIVE_MAP.get(member.value.motiveId) ?? null : null))
const suit = computed(() => (member.value?.suitId ? SUIT_MAP.get(member.value.suitId) ?? null : null))
const rev = computed(() => (member.value?.revelationId ? REVELATION_MAP.get(member.value.revelationId) ?? null : null))
const invCost = computed(() => computeTeamInvestmentCost(store.team.value))

// Mini-program style gear substat evaluation & rating
interface RatedSubstat {
  key: keyof SubstatAllocation
  label: string
  rolls: number
  valueText: string
  tier: '极品' | '优选' | '可用' | '偏低'
  tierClass: string
  weight: number
}

const ratedSubstats = computed<RatedSubstat[]>(() => {
  if (!member.value) return []
  const priorityWeight: Partial<Record<keyof SubstatAllocation, number>> = {
    critRate: 1.25,
    critDmg: 1.25,
    atkPct: 1.0,
    elemDmg: 1.15,
    allDmg: 1.1,
    ampRate: 1.0,
    ampMult: 1.0,
    ultChargeEff: 0.9,
    stunDmgBonus: 0.85,
    breakBoost: 0.8,
    flatAtk: 0.5,
    hpPct: 0.45,
    defPct: 0.3,
  }
  const out: RatedSubstat[] = []
  for (const key of Object.keys(SUBSTAT_UNIT_VALUES) as Array<keyof SubstatAllocation>) {
    const rolls = member.value.substats[key] ?? 0
    if (rolls <= 0) continue
    const spec = SUBSTAT_UNIT_VALUES[key]
    const w = priorityWeight[key] ?? 0.5
    const totalVal = rolls * spec.perRoll
    const valueText = spec.isPercent ? `+${(totalVal * 100).toFixed(1)}%` : `+${Math.round(totalVal)}`
    let tier: RatedSubstat['tier'] = '可用'
    let tierClass = 'tier-b'
    if (rolls >= 7 && w >= 1.0) {
      tier = '极品'
      tierClass = 'tier-s'
    } else if (rolls >= 4 && w >= 0.85) {
      tier = '优选'
      tierClass = 'tier-a'
    } else if (w < 0.6) {
      tier = '偏低'
      tierClass = 'tier-c'
    }
    out.push({ key, label: spec.label, rolls, valueText, tier, tierClass, weight: w })
  }
  return out.sort((a, b) => b.rolls * b.weight - a.rolls * a.weight)
})

const gearScore = computed(() => {
  const effectiveRolls = ratedSubstats.value.reduce((acc, s) => acc + s.rolls * s.weight, 0)
  const score = Math.round(effectiveRolls * 3.8 + (member.value?.suitPieceCount === 4 ? 14 : 0) + (rev.value ? 12 : 0))
  let grade = 'B'
  let color = '#64748b'
  if (score >= 135) {
    grade = 'ACE'
    color = '#dc2626'
  } else if (score >= 115) {
    grade = 'SSS'
    color = '#d97706'
  } else if (score >= 95) {
    grade = 'SS'
    color = '#9333ea'
  } else if (score >= 78) {
    grade = 'S'
    color = '#2563eb'
  } else if (score >= 60) {
    grade = 'A'
    color = '#059669'
  }
  return {
    effectiveRolls: Number(effectiveRolls.toFixed(1)),
    score,
    grade,
    color,
  }
})

// Compact color-coded rotation shorthand groups (minimized area, maximum clarity!)
interface CompactGroup {
  slot: number
  charShort: string
  charName: string
  color: string
  softBg: string
  actions: Array<{
    short: string
    skillType: string
    stunned: boolean
    hasRes: boolean
  }>
}

const compactRotationGroups = computed<CompactGroup[]>(() => {
  const groups: CompactGroup[] = []
  for (const ev of store.timelineResult.value.events) {
    const ch = CHARACTER_MAP.get(ev.characterId)
    const charShort = (ch?.name ?? `位${ev.slot + 1}`).slice(0, 1)
    const pal = SLOT_PALETTE[ev.slot % SLOT_PALETTE.length]
    const last = groups[groups.length - 1]
    const actItem = {
      short: ev.shortName,
      skillType: ev.skillType,
      stunned: ev.isStunnedHit,
      hasRes: Boolean(ev.triggeredResonance),
    }
    if (last && last.slot === ev.slot && last.actions.length < 6) {
      last.actions.push(actItem)
    } else {
      groups.push({
        slot: ev.slot,
        charShort,
        charName: ch?.name ?? `位${ev.slot + 1}`,
        color: pal.bg,
        softBg: pal.soft,
        actions: [actItem],
      })
    }
  }
  return groups
})

const shorthandRotationText = computed(() => {
  const segs = compactRotationGroups.value.map(
    (g) => `[${g.charShort}]${g.actions.map((a) => `${a.short}${a.hasRes ? '⚡' : ''}`).join('·')}`,
  )
  return `【白银之城排轴】${store.enemy.value.name} | 轴长 ${store.timelineResult.value.totalSeconds}s | 期望DPS ${store.timelineResult.value.dps.toLocaleString()} | ${invCost.value.goldCost}金\n${segs.join(' → ')}`
})

async function copyShorthand() {
  try {
    await navigator.clipboard.writeText(shorthandRotationText.value)
    copiedText.value = true
    setTimeout(() => {
      copiedText.value = false
    }, 1500)
  } catch {
    // ignore
  }
}

function loadImgSafe(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const timer = setTimeout(() => resolve(null), 2500)
    img.onload = () => {
      clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    img.src = url
  })
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

async function downloadPng() {
  if (!charDef.value || !computedStats.value || !member.value) return
  exporting.value = true
  try {
    const W = 1080
    const PAD = 32
    const isDark = store.theme.value === 'dark'
    const bg = isDark ? '#0f172a' : '#f4f6fb'
    const surface = isDark ? '#1e293b' : '#ffffff'
    const subtle = isDark ? '#0b1220' : '#f1f5f9'
    const border = isDark ? '#334155' : '#dbe2ee'
    const textMain = isDark ? '#f1f5f9' : '#182135'
    const textMuted = isDark ? '#94a3b8' : '#5e6b85'

    // Pre-calculate compact rotation rows height so canvas fits cleanly with minimal wasted space
    const probeCanvas = document.createElement('canvas')
    const pCtx = probeCanvas.getContext('2d')!
    pCtx.font = '600 14px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'

    interface PlacedChip {
      x: number
      y: number
      w: number
      group: CompactGroup
    }
    const maxLineW = W - PAD * 2 - 28
    const chips: PlacedChip[] = []
    let cx = 0
    let cy = 0
    const chipH = 30
    const gapX = 10
    const gapY = 8

    for (const g of compactRotationGroups.value) {
      const actionStr = g.actions.map((a) => `${a.short}${a.hasRes ? '⚡' : ''}`).join('·')
      const w = Math.ceil(28 + pCtx.measureText(actionStr).width + 22)
      if (cx > 0 && cx + w > maxLineW) {
        cx = 0
        cy += chipH + gapY
      }
      chips.push({ x: cx, y: cy, w, group: g })
      cx += w + gapX
    }
    const rotationContentH = Math.max(46, cy + chipH + 10)
    const substatRows = Math.max(1, Math.ceil(ratedSubstats.value.length / 4))
    const substatSectionH = 54 + substatRows * 46
    const H = 490 + substatSectionH + 92 + rotationContentH + 54

    const canvas = document.createElement('canvas')
    const dpr = 2
    canvas.width = W * dpr
    canvas.height = H * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)

    // Background
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // Header Card
    let y = PAD
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, 132, 16)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.lineWidth = 1.5
    ctx.stroke()

    const avImg = await loadImgSafe(charDef.value.avatarUrl)
    if (avImg) {
      ctx.save()
      drawRoundedRect(ctx, PAD + 20, y + 20, 92, 92, 46)
      ctx.clip()
      ctx.drawImage(avImg, PAD + 20, y + 20, 92, 92)
      ctx.restore()
    } else {
      drawRoundedRect(ctx, PAD + 20, y + 20, 92, 92, 46)
      ctx.fillStyle = '#2563eb'
      ctx.fill()
    }

    ctx.fillStyle = textMain
    ctx.font = '800 30px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(charDef.value.name, PAD + 132, y + 52)

    ctx.fillStyle = textMuted
    ctx.font = '600 15px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(
      `Lv.${member.value.level} · 本性 ${member.value.constellation} 阶 · ${charDef.value.element} · ${charDef.value.profession} · 绝技上限 ${charDef.value.ultMax}`,
      PAD + 132,
      y + 82,
    )
    ctx.fillText(
      `目标：${store.enemy.value.name} · 角色占比 ${store.timelineResult.value.slotShare[activeSlot.value] ?? 0}% · 阵容成本 ${invCost.value.goldCost} 金`,
      PAD + 132,
      y + 108,
    )

    // Grade Badge (Right)
    drawRoundedRect(ctx, W - PAD - 168, y + 20, 148, 92, 14)
    ctx.fillStyle = subtle
    ctx.fill()
    ctx.strokeStyle = gearScore.value.color
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = gearScore.value.color
    ctx.font = '900 36px "Segoe UI", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(gearScore.value.grade, W - PAD - 94, y + 64)
    ctx.fillStyle = textMuted
    ctx.font = '600 13px "Segoe UI", "PingFang SC", sans-serif'
    ctx.fillText(`有效词条 ${gearScore.value.effectiveRolls} 条`, W - PAD - 94, y + 92)
    ctx.textAlign = 'left'

    // Equipment 3-column strip
    y += 148
    const colW = (W - PAD * 2 - 24) / 3
    const gearCards = [
      {
        title: '角色动机',
        name: motive.value ? `${motive.value.name}（共感${member.value.motiveRefinement}阶）` : '未装配',
        sub: motive.value ? `${'★'.repeat(motive.value.rarity)} · ${motive.value.profession} · 攻 ${Math.floor(motive.value.statsLv80.atk)}` : '-',
      },
      {
        title: `演绎套装（${member.value.suitPieceCount}件）`,
        name: suit.value ? suit.value.name : '未装配',
        sub: computedStats.value.suitThresholdDesc
          ? `${computedStats.value.suitThresholdDesc} · ${computedStats.value.suitThresholdMet ? '已达标' : '未达标'}`
          : '常规套装生效',
      },
      {
        title: '启示（5号位）',
        name: rev.value ? rev.value.name : '未装配',
        sub: rev.value
          ? `主：${rev.value.mainStat.label} · 研读 Lv.${member.value.revelationStudyLevels.join('/')}`
          : '-',
      },
    ]
    gearCards.forEach((gc, idx) => {
      const gx = PAD + idx * (colW + 12)
      drawRoundedRect(ctx, gx, y, colW, 86, 12)
      ctx.fillStyle = surface
      ctx.fill()
      ctx.strokeStyle = border
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.fillStyle = textMuted
      ctx.font = '600 12px "Segoe UI", "PingFang SC", sans-serif'
      ctx.fillText(gc.title, gx + 14, y + 24)

      ctx.fillStyle = textMain
      ctx.font = '700 16px "Segoe UI", "PingFang SC", sans-serif'
      ctx.fillText(gc.name.slice(0, 18), gx + 14, y + 50)

      ctx.fillStyle = textMuted
      ctx.font = '500 12px "Segoe UI", "PingFang SC", sans-serif'
      ctx.fillText(gc.sub.slice(0, 26), gx + 14, y + 72)
    })

    // Exact 10^-4 Core Panel (8 tiles in 4x2)
    y += 102
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, 162, 14)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.stroke()

    ctx.fillStyle = textMain
    ctx.font = '700 15px "Segoe UI", "PingFang SC", sans-serif'
    ctx.fillText('实时核心面板（10⁻⁴ 精确底层汇总 · 界面向下取整）', PAD + 16, y + 28)

    const panelTiles = [
      ['攻击力', computedStats.value.displayPanel.atk.toLocaleString()],
      ['生命值', computedStats.value.displayPanel.hp.toLocaleString()],
      ['暴击率', `${(computedStats.value.stats.critRate * 100).toFixed(1)}%`],
      ['暴击伤害', `${(computedStats.value.stats.critDmg * 100).toFixed(0)}%`],
      ['振幅系数 / 倍率', `${(computedStats.value.stats.ampRate * 100).toFixed(1)}% / ${(computedStats.value.stats.ampMult * 100).toFixed(0)}%`],
      ['绝技准备效率', `${(computedStats.value.stats.ultChargeEff * 100).toFixed(0)}%`],
      [`${charDef.value.element}伤害加成`, `+${((computedStats.value.stats.elemDmg[charDef.value.element] ?? 0) * 100).toFixed(1)}%`],
      ['最终伤害加成', `+${(computedStats.value.stats.finalDmgPct * 100).toFixed(1)}%`],
    ]
    const tileW = (W - PAD * 2 - 32 - 30) / 4
    panelTiles.forEach(([k, v], i) => {
      const col = i % 4
      const row = Math.floor(i / 4)
      const tx = PAD + 16 + col * (tileW + 10)
      const ty = y + 42 + row * 56
      drawRoundedRect(ctx, tx, ty, tileW, 48, 8)
      ctx.fillStyle = subtle
      ctx.fill()
      ctx.fillStyle = textMuted
      ctx.font = '500 12px "Segoe UI", "PingFang SC", sans-serif'
      ctx.fillText(k, tx + 10, ty + 18)
      ctx.fillStyle = textMain
      ctx.font = '700 16px "Segoe UI", sans-serif'
      ctx.fillText(v, tx + 10, ty + 39)
    })

    // Substat Gear Rating Section
    y += 178
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, substatSectionH, 14)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.stroke()

    ctx.fillStyle = textMain
    ctx.font = '700 15px "Segoe UI", "PingFang SC", sans-serif'
    ctx.fillText(`装备词条评价（综合评分 ${gearScore.value.score} · 有效词条 ${gearScore.value.effectiveRolls} 条）`, PAD + 16, y + 28)

    const sTileW = (W - PAD * 2 - 32 - 30) / 4
    ratedSubstats.value.forEach((s, i) => {
      const col = i % 4
      const row = Math.floor(i / 4)
      const sx = PAD + 16 + col * (sTileW + 10)
      const sy = y + 42 + row * 46
      drawRoundedRect(ctx, sx, sy, sTileW, 38, 8)
      ctx.fillStyle = subtle
      ctx.fill()
      const tierColor = s.tier === '极品' ? '#d97706' : s.tier === '优选' ? '#2563eb' : s.tier === '可用' ? '#059669' : '#64748b'
      drawRoundedRect(ctx, sx + 6, sy + 8, 38, 22, 6)
      ctx.fillStyle = tierColor
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 11px "Segoe UI", "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(s.tier, sx + 25, sy + 23)
      ctx.textAlign = 'left'

      ctx.fillStyle = textMain
      ctx.font = '600 13px "Segoe UI", "PingFang SC", sans-serif'
      ctx.fillText(`${s.label} ×${s.rolls}`, sx + 52, sy + 23)
      ctx.fillStyle = textMuted
      ctx.font = '600 12px "Segoe UI", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(s.valueText, sx + sTileW - 10, sy + 23)
      ctx.textAlign = 'left'
    })

    // Compact Color-Coded Rotation Section
    y += substatSectionH + 16
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, 76 + rotationContentH, 14)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.stroke()

    ctx.fillStyle = textMain
    ctx.font = '700 15px "Segoe UI", "PingFang SC", sans-serif'
    ctx.fillText(
      `排轴简写手法 · 轴长 ${store.timelineResult.value.totalSeconds}s · 期望 DPS ${store.timelineResult.value.dps.toLocaleString()} · 总伤 ${store.timelineResult.value.totalDamage.toLocaleString()}`,
      PAD + 16,
      y + 28,
    )

    // Legend row for 4 characters
    let lx = PAD + 16
    store.team.value.forEach((m) => {
      if (!m.characterId) return
      const ch = CHARACTER_MAP.get(m.characterId)
      if (!ch) return
      const pal = SLOT_PALETTE[m.slot % SLOT_PALETTE.length]
      drawRoundedRect(ctx, lx, y + 38, 16, 16, 4)
      ctx.fillStyle = pal.bg
      ctx.fill()
      ctx.fillStyle = textMuted
      ctx.font = '600 12px "Segoe UI", "PingFang SC", sans-serif'
      const lbl = `${ch.name}(${store.timelineResult.value.slotShare[m.slot] ?? 0}%)`
      ctx.fillText(lbl, lx + 21, y + 50)
      lx += ctx.measureText(lbl).width + 36
    })

    // Draw Compact Color-Coded Chips
    const baseY = y + 66
    for (const c of chips) {
      const gx = PAD + 14 + c.x
      const gy = baseY + c.y
      drawRoundedRect(ctx, gx, gy, c.w, chipH, 8)
      ctx.fillStyle = c.group.softBg
      ctx.fill()
      ctx.strokeStyle = c.group.color
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Left char tag badge
      drawRoundedRect(ctx, gx + 3, gy + 3, 24, 24, 6)
      ctx.fillStyle = c.group.color
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 12px "Segoe UI", "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(c.group.charShort, gx + 15, gy + 19)
      ctx.textAlign = 'left'

      // Color-coded shorthand actions inside chip
      let ax = gx + 33
      ctx.font = '700 13px "Segoe UI", "PingFang SC", sans-serif'
      c.group.actions.forEach((act, idx) => {
        if (idx > 0) {
          ctx.fillStyle = textMuted
          ctx.fillText('·', ax, gy + 20)
          ax += ctx.measureText('·').width
        }
        const label = `${act.short}${act.hasRes ? '⚡' : ''}`
        ctx.fillStyle = act.stunned ? '#d97706' : (SKILL_COLORS[act.skillType] ?? textMain)
        ctx.fillText(label, ax, gy + 20)
        ax += ctx.measureText(label).width
      })
    }

    // Footer watermark
    ctx.fillStyle = textMuted
    ctx.font = '500 12px "Segoe UI", "PingFang SC", sans-serif'
    ctx.fillText('Generated by Silver Palace Lab · 白银之城排轴实验室（10⁻⁴ 定点精确结算）', PAD, H - 18)

    const url = canvas.toDataURL('image/png')
    const a = document.createElement('a')
    a.href = url
    a.download = `silver-palace-${charDef.value.name}-${store.timelineResult.value.totalSeconds}s-${store.timelineResult.value.dps}dps.png`
    a.click()
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal-backdrop" @click.self="emit('update:open', false)">
    <div class="modal-panel export-modal">
      <div class="card-title">
        <span>🖼️ 导出配装评级 + 紧凑彩色简写轴长图</span>
        <div style="display: flex; gap: 6px; align-items: center">
          <button
            v-for="m in store.team.value.filter((x) => x.characterId)"
            :key="m.slot"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': activeSlot === m.slot }"
            @click="activeSlot = m.slot"
          >
            {{ CHARACTER_MAP.get(m.characterId!)?.name }}
          </button>
          <button type="button" class="btn btn-sm" @click="emit('update:open', false)">关闭</button>
        </div>
      </div>

      <!-- Live Card Preview -->
      <div v-if="charDef && computedStats && member" class="preview-card">
        <div class="pv-header">
          <div style="display: flex; align-items: center; gap: 12px">
            <img :src="charDef.avatarUrl" class="pv-av" alt="" />
            <div>
              <div style="display: flex; align-items: center; gap: 6px">
                <strong style="font-size: 18px">{{ charDef.name }}</strong>
                <span class="pill" :class="`elem-${charDef.element}`">{{ charDef.element }}</span>
                <span class="pill">{{ charDef.profession }}</span>
                <span class="pill">Lv.{{ member.level }} · 本性{{ member.constellation }}</span>
              </div>
              <div class="muted" style="font-size: 12px; margin-top: 4px">
                {{ motive?.name ?? '无动机' }}(共感{{ member.motiveRefinement }}) · {{ suit?.name ?? '无套装' }}({{ member.suitPieceCount }}件) · {{ rev?.name ?? '无启示' }}(研读 {{ member.revelationStudyLevels.join('/') }})
              </div>
            </div>
          </div>

          <div class="pv-grade" :style="{ borderColor: gearScore.color, color: gearScore.color }">
            <strong>{{ gearScore.grade }}</strong>
            <span>有效 {{ gearScore.effectiveRolls }} 条</span>
          </div>
        </div>

        <!-- Rated Substats Preview -->
        <div class="pv-section">
          <div class="pv-sec-title">装备词条评价（评分 {{ gearScore.score }}）</div>
          <div class="pv-substat-grid">
            <div v-for="s in ratedSubstats" :key="s.key" class="pv-sub-chip">
              <span class="tier-badge" :class="s.tierClass">{{ s.tier }}</span>
              <strong>{{ s.label }} ×{{ s.rolls }}</strong>
              <span class="muted">{{ s.valueText }}</span>
            </div>
          </div>
        </div>

        <!-- Compact Color-Coded Rotation Preview -->
        <div class="pv-section">
          <div class="pv-sec-title">
            <span>紧凑彩色简写手法 · 轴长 {{ store.timelineResult.value.totalSeconds }}s · 期望 DPS {{ store.timelineResult.value.dps.toLocaleString() }}</span>
            <span class="muted" style="font-weight: 400">金色=晕眩易伤 · 红=绝技 · 橙=奇袭 · 绿=技能 · ⚡=谐振</span>
          </div>
          <div class="pv-rot-flow">
            <div
              v-for="(g, i) in compactRotationGroups"
              :key="i"
              class="pv-rot-chip"
              :style="{ background: g.softBg, borderColor: g.color }"
            >
              <span class="pv-rot-char" :style="{ background: g.color }">{{ g.charShort }}</span>
              <span class="pv-rot-acts">
                <template v-for="(act, j) in g.actions" :key="j">
                  <span v-if="j > 0" class="muted">·</span>
                  <span
                    class="pv-act-tok"
                    :style="{ color: act.stunned ? '#d97706' : (SKILL_COLORS[act.skillType] ?? 'inherit') }"
                  >
                    {{ act.short }}<template v-if="act.hasRes">⚡</template>
                  </span>
                </template>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="export-footer">
        <button type="button" class="btn btn-sm" @click="copyShorthand">
          {{ copiedText ? '已复制简写手法文本 ✓' : '📋 复制简写手法文本' }}
        </button>
        <button type="button" class="btn btn-primary" :disabled="exporting" @click="downloadPng">
          {{ exporting ? '正在生成高清长图...' : '⬇️ 一键下载高清长图 PNG（1080px）' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.export-modal {
  width: min(880px, 95vw);
  max-height: 90vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.preview-card {
  padding: 14px;
  border-radius: 12px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-strong);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pv-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.pv-av {
  width: 56px;
  height: 56px;
  border-radius: 999px;
  object-fit: cover;
  border: 2px solid var(--border-strong);
}
.pv-grade {
  padding: 6px 14px;
  border-radius: 10px;
  border: 2px solid;
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 92px;
}
.pv-grade strong {
  font-size: 24px;
  line-height: 1.1;
}
.pv-grade span {
  font-size: 11px;
  color: var(--text-muted);
}
.pv-section {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 10px 12px;
}
.pv-sec-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  font-weight: 700;
  margin-bottom: 8px;
}
.pv-substat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 6px;
}
.pv-sub-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 7px;
  background: var(--bg-subtle);
  font-size: 12px;
}
.pv-sub-chip span:last-child {
  margin-left: auto;
  font-size: 11px;
}
.tier-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 5px;
  color: #fff;
}
.tier-s { background: #d97706; }
.tier-a { background: #2563eb; }
.tier-b { background: #059669; }
.tier-c { background: #64748b; }

.pv-rot-flow {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pv-rot-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px 2px 3px;
  border-radius: 7px;
  border: 1px solid;
  font-size: 12px;
}
.pv-rot-char {
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: #fff;
  font-weight: 700;
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.pv-rot-acts {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-weight: 700;
}
.export-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
</style>
