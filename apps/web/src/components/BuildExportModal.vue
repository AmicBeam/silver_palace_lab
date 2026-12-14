<script setup lang="ts">
import { computed, ref } from 'vue'
import { computeTeamCatalystPower, computeTeamInvestmentCost } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import RotationPresentation from './RotationPresentation.vue'
import { buildCompactRotationGroups, buildSquadCards, SKILL_COLORS } from './rotationPresentation'
import type { CompactGroup } from './rotationPresentation'

defineProps<{
  open: boolean
  slotIndex?: number
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
}>()

const store = useLabStore()
const exporting = ref(false)
const copiedText = ref(false)

const invCost = computed(() => computeTeamInvestmentCost(store.team.value))
const teamCatalystPower = computed(() => computeTeamCatalystPower(store.team.value))
const teamTalentCharge = computed(() => {
  const bonus = store.teamStats.value.teamTalentUltCharge
  return bonus > 0 ? `全队绝技准备效率 +${Number((bonus * 100).toFixed(2))}%` : ''
})
const squadCards = computed(() =>
  buildSquadCards(store.team.value, store.teamStats.value.members, store.timelineResult.value.slotShare),
)
const compactRotationGroups = computed(() =>
  buildCompactRotationGroups(store.timelineResult.value.events, squadCards.value, store.steps.value),
)

const shorthandRotationText = computed(() => {
  const segs = compactRotationGroups.value.map(
    (g) => `[${g.charShort}]${g.actions.map((a) => `${a.short}${a.hasRes ? '⚡' : ''}`).join('·')}`,
  )
  const names = squadCards.value.map((c) => c.ch?.name).filter(Boolean).join('/')
  return `【白银之城排轴】${names} | ${store.enemy.value.name} | 轴长 ${store.timelineResult.value.totalSeconds}s | 期望DPS ${store.timelineResult.value.dps.toLocaleString()} | ${invCost.value.goldCost}金\n${segs.join(' → ')}`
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
    const timer = setTimeout(() => resolve(null), 2800)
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

function drawClippedImg(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fallbackColor: string,
  fallbackText: string,
) {
  drawRoundedRect(ctx, x, y, w, h, r)
  ctx.fillStyle = fallbackColor
  ctx.fill()
  if (img) {
    ctx.save()
    drawRoundedRect(ctx, x, y, w, h, r)
    ctx.clip()
    ctx.drawImage(img, x, y, w, h)
    ctx.restore()
  } else {
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 ${Math.round(w * 0.36)}px "Segoe UI", "PingFang SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.fillText(fallbackText, x + w / 2, y + h / 2 + w * 0.13)
    ctx.textAlign = 'left'
  }
}

function drawFittedText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number) {
  if (ctx.measureText(text).width <= width) {
    ctx.fillText(text, x, y)
    return
  }
  const characters = Array.from(text)
  while (characters.length && ctx.measureText(`${characters.join('')}…`).width > width) characters.pop()
  ctx.fillText(`${characters.join('')}…`, x, y)
}

async function downloadPng() {
  exporting.value = true
  try {
    const W = 1200
    const PAD = 28
    const isDark = store.theme.value === 'dark'
    const bg = isDark ? '#0f172a' : '#f4f6fb'
    const surface = isDark ? '#1e293b' : '#ffffff'
    const subtle = isDark ? '#0b1220' : '#f1f5f9'
    const border = isDark ? '#334155' : '#dbe2ee'
    const textMain = isDark ? '#f1f5f9' : '#182135'
    const textMuted = isDark ? '#94a3b8' : '#5e6b85'
    const fontFamily = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'

    // Load all 4 avatars + 4x3 equipment textures + element/profession icons in parallel
    const imgCache = new Map<string, HTMLImageElement | null>()
    const urls = new Set<string>()
    for (const c of squadCards.value) {
      if (c.ch?.avatarUrl) urls.add(c.ch.avatarUrl)
      if (c.ch?.elementIconUrl) urls.add(c.ch.elementIconUrl)
      if (c.ch?.professionIconUrl) urls.add(c.ch.professionIconUrl)
      if (c.motive?.iconUrl) urls.add(c.motive.iconUrl)
      if (c.suit?.iconUrl) urls.add(c.suit.iconUrl)
      if (c.rev?.iconUrl) urls.add(c.rev.iconUrl)
      for (const catalyst of c.catalysts) {
        if (catalyst.iconUrl) urls.add(catalyst.iconUrl)
      }
    }
    await Promise.all(
      Array.from(urls).map(async (u) => {
        imgCache.set(u, await loadImgSafe(u))
      }),
    )

    // Pre-calculate compact rotation rows height
    const probeCanvas = document.createElement('canvas')
    const pCtx = probeCanvas.getContext('2d')!
    pCtx.font = `600 13px ${fontFamily}`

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
    const chipH = 28
    const gapX = 8
    const gapY = 7

    for (const g of compactRotationGroups.value) {
      const actionStr = g.actions.map((a) => `${a.short}${a.hasRes ? '⚡' : ''}`).join('·')
      const w = Math.ceil(26 + pCtx.measureText(actionStr).width + 20)
      if (cx > 0 && cx + w > maxLineW) {
        cx = 0
        cy += chipH + gapY
      }
      chips.push({ x: cx, y: cy, w, group: g })
      cx += w + gapX
    }
    const rotationContentH = Math.max(44, cy + chipH + 8)
    const headerH = 104
    const cardW = (W - PAD * 2 - 14) / 2
    const cardH = 510
    const gridH = cardH * 2 + 14
    const H = PAD + headerH + 14 + gridH + 14 + (64 + rotationContentH) + 34

    const canvas = document.createElement('canvas')
    const dpr = 2
    canvas.width = W * dpr
    canvas.height = H * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)

    // Background
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // 1. Top Team Header Banner
    let y = PAD
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, headerH, 16)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.fillStyle = textMain
    ctx.font = `800 22px ${fontFamily}`
    ctx.fillText('白银之城 · 4 人阵容配装与手法长图', PAD + 20, y + 36)

    const sameGroups = store.teamStats.value.elementResonances
      .filter((r) => r.isSameElementGroup)
      .map((r) => `${r.element}×${r.count}(${r.effectName})`)
      .join(' · ')
    ctx.fillStyle = textMuted
    ctx.font = `600 13px ${fontFamily}`
    const subMeta = `${store.enemy.value.name} · ${invCost.value.goldCost}金成本 · 反应釜功率 ${teamCatalystPower.value}${sameGroups ? ` · 同色 ${sameGroups}` : ''}`
    drawFittedText(ctx, subMeta, PAD + 20, y + 62, W - PAD * 2 - 498)
    if (teamTalentCharge.value) ctx.fillText(teamTalentCharge.value, PAD + 20, y + 83)

    // Key Combat KPIs on right side of Header
    const kpis = [
      { label: '期望 DPS', val: store.timelineResult.value.dps.toLocaleString(), hi: '#2563eb' },
      { label: '轴长', val: `${store.timelineResult.value.totalSeconds}s`, hi: textMain },
      { label: '全轴总伤', val: store.timelineResult.value.totalDamage.toLocaleString(), hi: textMain },
      {
        label: '破韧 / 谐振',
        val: `${store.timelineResult.value.stunCount}次 / ${store.timelineResult.value.resonanceCount}次`,
        hi: '#d97706',
      },
    ]
    kpis.forEach((k, idx) => {
      const kx = W - PAD - 460 + idx * 112
      drawRoundedRect(ctx, kx, y + 18, 104, 68, 10)
      ctx.fillStyle = subtle
      ctx.fill()
      ctx.fillStyle = textMuted
      ctx.font = `600 11px ${fontFamily}`
      ctx.fillText(k.label, kx + 10, y + 38)
      ctx.fillStyle = k.hi
      ctx.font = `800 15px ${fontFamily}`
      ctx.fillText(k.val, kx + 10, y + 66)
    })

    // 2. 4-Character 2x2 Framed Grid (All 4 characters with equipment textures!)
    y += headerH + 14
    squadCards.value.forEach((c, idx) => {
      const col = idx % 2
      const row = Math.floor(idx / 2)
      const cx0 = PAD + col * (cardW + 14)
      const cy0 = y + row * (cardH + 14)

      drawRoundedRect(ctx, cx0, cy0, cardW, cardH, 14)
      ctx.fillStyle = surface
      ctx.fill()
      ctx.strokeStyle = c.ch ? c.pal.bg : border
      ctx.lineWidth = c.ch ? 1.8 : 1.2
      ctx.stroke()

      if (!c.ch || !c.stats) {
        ctx.fillStyle = textMuted
        ctx.font = `600 14px ${fontFamily}`
        ctx.fillText(`槽位 ${idx + 1}（未编入角色）`, cx0 + 20, cy0 + 42)
        return
      }

      // Character Header Row: Avatar + Name + Element/Prof Icons + Grade Badge
      drawClippedImg(ctx, imgCache.get(c.ch.avatarUrl) ?? null, cx0 + 14, cy0 + 14, 58, 58, 29, c.pal.bg, c.ch.name.slice(0, 1))

      ctx.fillStyle = textMain
      ctx.font = `800 18px ${fontFamily}`
      ctx.fillText(`${c.ch.name}`, cx0 + 82, cy0 + 36)

      ctx.fillStyle = textMuted
      ctx.font = `600 12px ${fontFamily}`
      ctx.fillText(
        `Lv.${c.member.level} · 突破 ${c.characterBreakStage} 阶 · 本性 ${c.member.constellation} 阶 · ${c.ch.element} · ${c.ch.profession} · 占比 ${c.share}%`,
        cx0 + 82,
        cy0 + 57,
      )

      // Stat strip
      ctx.fillStyle = textMain
      ctx.font = `700 12px ${fontFamily}`
      ctx.fillText(
        `攻 ${c.stats.displayPanel.atk.toLocaleString()}   暴 ${(c.stats.stats.critRate * 100).toFixed(1)}% / ${(c.stats.stats.critDmg * 100).toFixed(0)}%   谐振暴击 ${(c.stats.stats.ampRate * 100).toFixed(0)}%/${(c.stats.stats.ampMult * 100).toFixed(0)}%`,
        cx0 + 82,
        cy0 + 76,
      )
      ctx.fillStyle = textMuted
      ctx.font = `600 11px ${fontFamily}`
      ctx.fillText(`绝技准备效率 ${(c.stats.stats.ultChargeEff * 100).toFixed(1)}% · 击破增势 ${c.stats.stats.breakBoost}`,
        cx0 + 82, cy0 + 93)

      const innerX = cx0 + 14
      const innerW = cardW - 28
      const gap = 8
      const equipmentY = cy0 + 106
      const equipmentH = 104
      const motiveW = 148
      const gearX = innerX + motiveW + gap
      const gearW = innerW - motiveW - gap

      const panel = (x: number, y: number, width: number, height: number) => {
        drawRoundedRect(ctx, x, y, width, height, 9)
        ctx.fillStyle = subtle
        ctx.fill()
        ctx.strokeStyle = border
        ctx.lineWidth = 1
        ctx.stroke()
      }
      const tile = (x: number, y: number, width: number, height: number) => {
        drawRoundedRect(ctx, x, y, width, height, 5)
        ctx.fillStyle = surface
        ctx.fill()
      }
      const label = (value: string, x: number, y: number) => {
        ctx.fillStyle = textMuted
        ctx.font = `650 11px ${fontFamily}`
        ctx.fillText(value, x, y)
      }
      const icon = (url: string | undefined, x: number, y: number, size: number, color: string, fallback: string) => {
        drawClippedImg(ctx, url ? imgCache.get(url) ?? null : null, x, y, size, size, 6, color, fallback)
      }

      panel(innerX, equipmentY, motiveW, equipmentH)
      icon(c.motive?.iconUrl, innerX + 10, equipmentY + 10, 34, '#1e293b', '动')
      label('动机', innerX + 52, equipmentY + 31)
      ctx.fillStyle = textMain
      ctx.font = `700 13px ${fontFamily}`
      drawFittedText(ctx, c.motive?.name ?? '未装备', innerX + 10, equipmentY + 61, motiveW - 20)
      if (c.motive) {
        const stage = c.motiveStage === undefined ? '' : ` · 突破 ${c.motiveStage} 阶`
        label(`Lv.${c.motiveLevel}${stage}`, innerX + 10, equipmentY + 78)
        label(`共感 ${c.motiveRefinement}`, innerX + 10, equipmentY + 94)
      }

      panel(gearX, equipmentY, gearW, equipmentH)
      if (c.suit) icon(c.suit.iconUrl, gearX + 10, equipmentY + 8, 28, '#0f766e', '行')
      const suitTitleX = gearX + (c.suit ? 45 : 10)
      label('行装', suitTitleX, equipmentY + 17)
      ctx.fillStyle = textMain
      ctx.font = `700 12px ${fontFamily}`
      drawFittedText(ctx, c.suitName, suitTitleX, equipmentY + 33, gearX + gearW - 10 - suitTitleX)

      const gearCellW = (gearW - 26) / 2
      c.gearSlots.forEach((piece, index) => {
        const x = gearX + 10 + index % 2 * (gearCellW + 6)
        const y = equipmentY + 41 + Math.floor(index / 2) * 28
        tile(x, y, gearCellW, 25)
        const pieceName = c.suit ? undefined : piece.name
        const baseline = y + (pieceName ? 11 : 16)
        ctx.fillStyle = textMain
        ctx.font = `700 11px ${fontFamily}`
        ctx.fillText(piece.slot, x + 7, baseline)
        const grade = piece.refinement === undefined ? piece.grade : `${piece.grade} · 精炼 ${piece.refinement}`
        ctx.fillStyle = textMuted
        ctx.font = `650 11px ${fontFamily}`
        drawFittedText(ctx, grade, x + 44, baseline, gearCellW - 51)
        if (pieceName) {
          ctx.font = `500 10px ${fontFamily}`
          drawFittedText(ctx, pieceName, x + 7, y + 22, gearCellW - 14)
        }
      })

      const trainingY = equipmentY + equipmentH + gap
      const trainingH = 70
      panel(innerX, trainingY, innerW, trainingH)
      label('技能与天赋', innerX + 10, trainingY + 15)
      const skillWidth = (innerW - 38) / 4
      c.skillLevels.forEach((level, index) => {
        const x = innerX + 10 + index * (skillWidth + 6)
        tile(x, trainingY + 20, skillWidth, 19)
        ctx.fillStyle = textMain
        ctx.font = `700 11px ${fontFamily}`
        drawFittedText(ctx, level, x + 7, trainingY + 33, skillWidth - 14)
      })
      if (c.passiveTalent) label(c.passiveTalent, innerX + 10, trainingY + 53)
      if (c.attributeTalents) label(c.attributeTalents, innerX + 10, trainingY + 66)

      const revelationY = trainingY + trainingH + gap
      const revelationH = c.rev ? 156 : 50
      panel(innerX, revelationY, innerW, revelationH)
      const revelationTitleX = innerX + (c.rev ? 48 : 10)
      if (c.rev) icon(c.rev.iconUrl, innerX + 10, revelationY + 9, 30, '#4338ca', '启')
      label('启示', revelationTitleX, revelationY + 18)
      ctx.fillStyle = textMain
      ctx.font = `700 13px ${fontFamily}`
      drawFittedText(ctx, c.revelationName, revelationTitleX, revelationY + 34,
        innerX + innerW - 10 - revelationTitleX)

      if (c.rev) {
        if (c.refinements.length) {
          label('副词条精炼', innerX + 10, revelationY + 64)
          const refineW = (innerW - 86 - (c.refinements.length - 1) * 5) / c.refinements.length
          c.refinements.forEach((stat, index) => {
            const x = innerX + 76 + index * (refineW + 5)
            tile(x, revelationY + 47, refineW, 23)
            ctx.fillStyle = textMain
            ctx.font = `600 11px ${fontFamily}`
            drawFittedText(ctx, `${stat.label} ${stat.level}`, x + 7, revelationY + 62, refineW - 14)
          })
        }
        label('附记', innerX + 10, revelationY + 89)
        const affixW = (innerW - 26) / 2
        c.affixSlots.forEach((affix, index) => {
          const x = innerX + 10 + index % 2 * (affixW + 6)
          const y = revelationY + 96 + Math.floor(index / 2) * 26
          tile(x, y, affixW, 22)
          if (!affix) {
            label('未配置', x + 7, y + 15)
            return
          }
          ctx.font = `600 11px ${fontFamily}`
          const detailWidth = Math.min(ctx.measureText(affix.detail).width, affixW * 0.55)
          ctx.fillStyle = textMain
          ctx.font = `700 11px ${fontFamily}`
          drawFittedText(ctx, affix.name, x + 7, y + 15, affixW - detailWidth - 22)
          ctx.fillStyle = textMuted
          ctx.font = `600 11px ${fontFamily}`
          drawFittedText(ctx, affix.detail, x + affixW - detailWidth - 7, y + 15, detailWidth + 0.5)
        })
      }

      const catalystY = revelationY + revelationH + gap
      label('反应釜催化剂', innerX + 2, catalystY + 21)
      if (!c.catalysts.length) label('未装配', innerX + 85, catalystY + 21)
      let catalystX = innerX + 83
      const catalystMaxW = (innerW - 83 - (c.catalysts.length - 1) * 6) / Math.max(1, c.catalysts.length)
      for (const catalyst of c.catalysts) {
        const name = `${catalyst.name} · ${catalyst.element}`
        ctx.font = `600 11px ${fontFamily}`
        const width = Math.min(catalystMaxW, ctx.measureText(name).width + 32)
        drawRoundedRect(ctx, catalystX, catalystY + 5, width, 25, 6)
        ctx.fillStyle = subtle
        ctx.fill()
        icon(catalyst.iconUrl, catalystX + 5, catalystY + 9, 17, '#866c36', '釜')
        ctx.fillStyle = textMain
        ctx.font = `600 11px ${fontFamily}`
        drawFittedText(ctx, name, catalystX + 26, catalystY + 21, width - 31)
        catalystX += width + 6
      }
    })

    // 3. Compact Color-Coded Shorthand Rotation Box
    y += gridH + 14
    const rotBoxH = 58 + rotationContentH
    drawRoundedRect(ctx, PAD, y, W - PAD * 2, rotBoxH, 14)
    ctx.fillStyle = surface
    ctx.fill()
    ctx.strokeStyle = border
    ctx.stroke()

    ctx.fillStyle = textMain
    ctx.font = `800 15px ${fontFamily}`
    ctx.fillText(
      `紧凑简写手法（轴长 ${store.timelineResult.value.totalSeconds}s · 共 ${store.timelineResult.value.events.length} 步）`,
      PAD + 16,
      y + 28,
    )
    ctx.fillStyle = textMuted
    ctx.font = `600 11px ${fontFamily}`
    ctx.fillText('色块=角色 · 红=绝技 · 橙=奇袭 · 金边=晕眩易伤 · ⚡=触发谐振', W - PAD - 350, y + 28)

    const rotStartY = y + 44
    for (const item of chips) {
      const gx = PAD + 14 + item.x
      const gy = rotStartY + item.y
      const hasStun = item.group.actions.some((a) => a.stunned)
      drawRoundedRect(ctx, gx, gy, item.w, chipH, 7)
      ctx.fillStyle = item.group.softBg
      ctx.fill()
      ctx.strokeStyle = hasStun ? '#d97706' : item.group.color
      ctx.lineWidth = hasStun ? 1.8 : 1
      ctx.stroke()

      drawRoundedRect(ctx, gx + 3, gy + 3, 22, chipH - 6, 5)
      ctx.fillStyle = item.group.color
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = `800 12px ${fontFamily}`
      ctx.textAlign = 'center'
      ctx.fillText(item.group.charShort, gx + 14, gy + 18)
      ctx.textAlign = 'left'

      let ax = gx + 31
      ctx.font = `700 12.5px ${fontFamily}`
      item.group.actions.forEach((a, ai) => {
        const label = `${a.short}${a.hasRes ? '⚡' : ''}`
        ctx.fillStyle = SKILL_COLORS[a.skillType] ?? textMain
        ctx.fillText(label, ax, gy + 18)
        ax += ctx.measureText(label).width
        if (ai < item.group.actions.length - 1) {
          ctx.fillStyle = textMuted
          ctx.fillText('·', ax + 1, gy + 18)
          ax += ctx.measureText('·').width + 2
        }
      })
    }

    // Footer watermark
    ctx.fillStyle = textMuted
    ctx.font = `500 11px ${fontFamily}`
    ctx.fillText(
      `Silver Palace Lab · 白银之城排轴实验室 · ${new Date().toLocaleDateString()}`,
      PAD,
      H - 12,
    )

    const link = document.createElement('a')
    link.download = `silver-palace-team-${store.timelineResult.value.dps}dps.png`
    link.href = canvas.toDataURL('image/png')
    link.click()
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div v-if="open" class="modal-backdrop" @click.self="emit('update:open', false)">
    <div class="export-modal">
      <div class="card-title">
        <span>🖼️ 导出 4 人同框配装与手法长图</span>
        <div style="display: flex; gap: 8px; align-items: center">
          <button type="button" class="btn btn-sm" @click="copyShorthand">
            {{ copiedText ? '已复制简写手法 ✓' : '📋 复制简写手法文本' }}
          </button>
          <button type="button" class="btn btn-sm btn-primary" :disabled="exporting" @click="downloadPng">
            {{ exporting ? '正在绘制贴图长图...' : '⬇️ 下载高清长图 PNG' }}
          </button>
          <button type="button" class="btn btn-sm" @click="emit('update:open', false)">关闭</button>
        </div>
      </div>

      <!-- Live 4-Character Framed Preview Card -->
      <div class="preview-card">
        <!-- Team Header -->
        <div class="pv-team-header">
          <div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <strong style="font-size: 16px">白银之城 · 4 人阵容配装与手法卡</strong>
              <span class="pill">{{ invCost.goldCost }} 金</span>
              <span class="pill pill-accent">反应釜功率 {{ teamCatalystPower }}</span>
              <span v-if="teamTalentCharge" class="pill">{{ teamTalentCharge }}</span>
              <span
                v-for="er in store.teamStats.value.elementResonances.filter((x) => x.isSameElementGroup)"
                :key="er.element"
                class="pill"
              >
                同色 {{ er.element }}×{{ er.count }}·{{ er.effectName }}
              </span>
            </div>
            <div class="muted" style="font-size: 12px; margin-top: 3px">
              目标：{{ store.enemy.value.name }}（Lv.{{ store.enemy.value.level }} / 防御 {{ store.enemy.value.def }}）
            </div>
          </div>
          <div class="pv-kpi-row">
            <div class="pv-kpi">
              <span>期望 DPS</span>
              <strong style="color: var(--accent)">{{ store.timelineResult.value.dps.toLocaleString() }}</strong>
            </div>
            <div class="pv-kpi">
              <span>轴长</span>
              <strong>{{ store.timelineResult.value.totalSeconds }}s</strong>
            </div>
            <div class="pv-kpi">
              <span>全轴总伤</span>
              <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong>
            </div>
          </div>
        </div>

        <RotationPresentation
          :squad-cards="squadCards"
          :groups="compactRotationGroups"
          :total-seconds="store.timelineResult.value.totalSeconds"
          :action-count="store.timelineResult.value.events.length"
          show-build-details
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.export-modal {
  width: min(1100px, 96vw);
  max-height: 92vh;
  overflow-y: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 14px;
  padding: 16px 18px;
  box-shadow: var(--shadow-md);
}
.preview-card {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border-radius: 12px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.pv-team-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.pv-kpi-row {
  display: flex;
  gap: 8px;
}
.pv-kpi {
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  min-width: 82px;
}
.pv-kpi span {
  font-size: 10.5px;
  color: var(--text-muted);
}
.pv-kpi strong {
  font-size: 14px;
}
</style>
