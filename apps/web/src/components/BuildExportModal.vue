<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CATALYST_MAP,
  CHARACTER_MAP,
  MOTIVE_MAP,
  REVELATION_MAP,
  SUBSTAT_UNIT_VALUES,
  SUIT_MAP,
  computeTeamCatalystPower,
  computeTeamInvestmentCost,
} from '@sp-lab/engine'
import type { SubstatAllocation, TeamMemberBuild } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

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

interface RatedSubstat {
  key: keyof SubstatAllocation
  label: string
  rolls: number
  valueText: string
  tier: '极品' | '优选' | '可用' | '偏低'
  tierClass: string
  color: string
  weight: number
}

function evaluateMemberGear(m: TeamMemberBuild) {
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
  const rated: RatedSubstat[] = []
  for (const key of Object.keys(SUBSTAT_UNIT_VALUES) as Array<keyof SubstatAllocation>) {
    const rolls = m.substats[key] ?? 0
    if (rolls <= 0) continue
    const spec = SUBSTAT_UNIT_VALUES[key]
    const w = priorityWeight[key] ?? 0.5
    const totalVal = rolls * spec.perRoll
    const valueText = spec.isPercent ? `+${(totalVal * 100).toFixed(1)}%` : `+${Math.round(totalVal)}`
    let tier: RatedSubstat['tier'] = '可用'
    let tierClass = 'tier-b'
    let color = '#2563eb'
    if (rolls >= 7 && w >= 1.0) {
      tier = '极品'
      tierClass = 'tier-s'
      color = '#d97706'
    } else if (rolls >= 4 && w >= 0.85) {
      tier = '优选'
      tierClass = 'tier-a'
      color = '#7c3aed'
    } else if (w < 0.6) {
      tier = '偏低'
      tierClass = 'tier-c'
      color = '#64748b'
    }
    rated.push({ key, label: spec.label, rolls, valueText, tier, tierClass, color, weight: w })
  }
  rated.sort((a, b) => b.rolls * b.weight - a.rolls * a.weight)

  const effectiveRolls = rated.reduce((acc, s) => acc + s.rolls * s.weight, 0)
  const score = Math.round(effectiveRolls * 3.8 + (m.suitPieceCount === 4 ? 14 : 0) + (m.revelationId ? 12 : 0))
  let grade = 'B'
  let gradeColor = '#64748b'
  if (score >= 135) {
    grade = 'ACE'
    gradeColor = '#dc2626'
  } else if (score >= 115) {
    grade = 'SSS'
    gradeColor = '#d97706'
  } else if (score >= 95) {
    grade = 'SS'
    gradeColor = '#9333ea'
  } else if (score >= 78) {
    grade = 'S'
    gradeColor = '#2563eb'
  } else if (score >= 60) {
    grade = 'A'
    gradeColor = '#059669'
  }
  return {
    rated,
    topRated: rated.slice(0, 6),
    effectiveRolls: Number(effectiveRolls.toFixed(1)),
    score,
    grade,
    gradeColor,
  }
}

const invCost = computed(() => computeTeamInvestmentCost(store.team.value))
const teamCatalystPower = computed(() => computeTeamCatalystPower(store.team.value))

const squadCards = computed(() =>
  store.team.value.map((m) => {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) ?? null : null
    const stats = store.teamStats.value.members.get(m.slot) ?? null
    const motive = m.motiveId ? MOTIVE_MAP.get(m.motiveId) ?? null : null
    const suit = m.suitId ? SUIT_MAP.get(m.suitId) ?? null : null
    const rev = m.revelationId ? REVELATION_MAP.get(m.revelationId) ?? null : null
    const catalysts = (m.catalystIds ?? []).map((id) => CATALYST_MAP.get(id)).filter((x): x is NonNullable<typeof x> => Boolean(x))
    const gearEval = evaluateMemberGear(m)
    const share = store.timelineResult.value.slotShare[m.slot] ?? 0
    const pal = SLOT_PALETTE[m.slot % SLOT_PALETTE.length]
    return { member: m, ch, stats, motive, suit, rev, catalysts, gearEval, share, pal }
  }),
)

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
    const cardH = 310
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
    const subMeta = `${store.enemy.value.name} · ${invCost.value.goldCost}金成本 · 反应釜功率 ${teamCatalystPower.value}${store.teamStats.value.phaseTransitionActive ? ' · 三色相变 +42.7%终伤' : ''}${sameGroups ? ` · 同色 ${sameGroups}` : ''}`
    ctx.fillText(subMeta, PAD + 20, y + 62)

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
        `Lv.${c.member.level} · 本性 ${c.member.constellation} 阶 · ${c.ch.element} · ${c.ch.profession} · 占比 ${c.share}%`,
        cx0 + 82,
        cy0 + 57,
      )

      // Stat strip
      ctx.fillStyle = textMain
      ctx.font = `700 12px ${fontFamily}`
      ctx.fillText(
        `攻 ${c.stats.displayPanel.atk.toLocaleString()}   暴 ${(c.stats.stats.critRate * 100).toFixed(1)}% / ${(c.stats.stats.critDmg * 100).toFixed(0)}%   振幅 ${(c.stats.stats.ampRate * 100).toFixed(0)}%/${(c.stats.stats.ampMult * 100).toFixed(0)}%`,
        cx0 + 82,
        cy0 + 76,
      )

      // Grade Badge on top-right
      drawRoundedRect(ctx, cx0 + cardW - 76, cy0 + 14, 62, 54, 10)
      ctx.fillStyle = c.gearEval.gradeColor
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 18px ${fontFamily}`
      ctx.textAlign = 'center'
      ctx.fillText(c.gearEval.grade, cx0 + cardW - 45, cy0 + 39)
      ctx.font = `600 10px ${fontFamily}`
      ctx.fillText(`${c.gearEval.score}分`, cx0 + cardW - 45, cy0 + 57)
      ctx.textAlign = 'left'

      // 3 Textured Equipment Slots Row (动机 + 演绎 + 启示)
      const eqY = cy0 + 92
      const eqW = (cardW - 28 - 16) / 3
      const eqItems = [
        {
          kind: '动机',
          name: c.motive?.name ?? '无动机',
          sub: c.motive ? `${c.motive.rarity}★ · 共感${c.member.motiveRefinement}` : '—',
          url: c.motive?.iconUrl,
          fb: '#1e293b',
        },
        {
          kind: '演绎',
          name: c.suit?.name ?? '无套装',
          sub: c.suit ? `${c.member.suitPieceCount}件套` : '—',
          url: c.suit?.iconUrl,
          fb: '#0f766e',
        },
        {
          kind: '启示',
          name: c.rev?.name ?? '无启示',
          sub: c.rev ? `研读 ${c.member.revelationStudyLevels.join('/')}` : '—',
          url: c.rev?.iconUrl,
          fb: '#4338ca',
        },
      ]
      eqItems.forEach((eq, ei) => {
        const ex = cx0 + 14 + ei * (eqW + 8)
        drawRoundedRect(ctx, ex, eqY, eqW, 64, 9)
        ctx.fillStyle = subtle
        ctx.fill()
        ctx.strokeStyle = border
        ctx.lineWidth = 1
        ctx.stroke()

        drawClippedImg(ctx, eq.url ? imgCache.get(eq.url) ?? null : null, ex + 7, eqY + 8, 46, 46, 8, eq.fb, eq.kind.slice(0, 1))
        ctx.fillStyle = textMuted
        ctx.font = `600 10px ${fontFamily}`
        ctx.fillText(eq.kind, ex + 59, eqY + 21)
        ctx.fillStyle = textMain
        ctx.font = `700 12px ${fontFamily}`
        const shortName = eq.name.length > 7 ? `${eq.name.slice(0, 6)}…` : eq.name
        ctx.fillText(shortName, ex + 59, eqY + 38)
        ctx.fillStyle = textMuted
        ctx.font = `600 10.5px ${fontFamily}`
        ctx.fillText(eq.sub, ex + 59, eqY + 54)
      })

      // Reactor Catalysts Strip
      const catY = eqY + 72
      ctx.fillStyle = textMuted
      ctx.font = `600 11px ${fontFamily}`
      const catNames = c.catalysts.length
        ? c.catalysts.map((k) => `${k.name}(${k.element})`).join(' · ')
        : '未装配催化剂'
      ctx.fillText(`⚗️ 反应釜催化剂：${catNames}`, cx0 + 16, catY + 13)

      // Mini-program style Substat Rating Chips (2 rows x 3 cols = top 6 substats)
      const subY = catY + 24
      const subW = (cardW - 28 - 12) / 3
      c.gearEval.topRated.forEach((st, si) => {
        const sc = si % 3
        const sr = Math.floor(si / 3)
        const sx = cx0 + 14 + sc * (subW + 6)
        const sy = subY + sr * 46
        drawRoundedRect(ctx, sx, sy, subW, 40, 7)
        ctx.fillStyle = subtle
        ctx.fill()

        ctx.fillStyle = textMain
        ctx.font = `700 11.5px ${fontFamily}`
        ctx.fillText(st.label, sx + 8, sy + 16)
        ctx.fillStyle = textMuted
        ctx.font = `600 10.5px ${fontFamily}`
        ctx.fillText(`${st.valueText} (${st.rolls}条)`, sx + 8, sy + 32)

        drawRoundedRect(ctx, sx + subW - 36, sy + 6, 30, 16, 4)
        ctx.fillStyle = st.color
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.font = `700 9.5px ${fontFamily}`
        ctx.textAlign = 'center'
        ctx.fillText(st.tier, sx + subW - 21, sy + 17)
        ctx.textAlign = 'left'
      })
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
      `Silver Palace Lab · 白银之城排轴实验室 · 10⁻⁴ 精确引擎 · ${new Date().toLocaleDateString()}`,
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
              <span v-if="store.teamStats.value.phaseTransitionActive" class="pill pill-gold">三色相变 +42.7%</span>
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

        <!-- 4 Characters 2x2 Grid with Equipment Textures -->
        <div class="pv-squad-grid">
          <div
            v-for="c in squadCards"
            :key="c.member.slot"
            class="pv-member-card"
            :style="{ borderColor: c.ch ? c.pal.bg : undefined }"
          >
            <template v-if="c.ch && c.stats">
              <div class="pvm-head">
                <img :src="c.ch.avatarUrl" class="pvm-avatar" alt="" />
                <div style="flex: 1; min-width: 0">
                  <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap">
                    <strong>{{ c.ch.name }}</strong>
                    <img v-if="c.ch.elementIconUrl" :src="c.ch.elementIconUrl" class="pvm-mini-ic" alt="" />
                    <img v-if="c.ch.professionIconUrl" :src="c.ch.professionIconUrl" class="pvm-mini-ic" alt="" />
                    <span class="pill" style="font-size: 10px">本性 {{ c.member.constellation }}</span>
                    <span class="muted" style="font-size: 11px">占比 {{ c.share }}%</span>
                  </div>
                  <div class="muted" style="font-size: 11px; margin-top: 2px">
                    攻 {{ c.stats.displayPanel.atk.toLocaleString() }} · 暴
                    {{ (c.stats.stats.critRate * 100).toFixed(1) }}% /
                    {{ (c.stats.stats.critDmg * 100).toFixed(0) }}% · 振幅
                    {{ (c.stats.stats.ampRate * 100).toFixed(0) }}%
                  </div>
                </div>
                <div class="pvm-grade" :style="{ background: c.gearEval.gradeColor }">
                  <strong>{{ c.gearEval.grade }}</strong>
                  <span>{{ c.gearEval.score }}分</span>
                </div>
              </div>

              <!-- 3 Equipment Textures (动机 / 演绎 / 启示) -->
              <div class="pvm-eq-row">
                <div class="pvm-eq-tile">
                  <img v-if="c.motive?.iconUrl" :src="c.motive.iconUrl" class="pvm-eq-icon" alt="" />
                  <div v-else class="pvm-eq-icon pvm-eq-empty">动</div>
                  <div class="pvm-eq-info">
                    <span class="muted">动机</span>
                    <strong>{{ c.motive?.name ?? '无' }}</strong>
                    <span class="muted" v-if="c.motive">{{ c.motive.rarity }}★ 共感{{ c.member.motiveRefinement }}</span>
                  </div>
                </div>
                <div class="pvm-eq-tile">
                  <img v-if="c.suit?.iconUrl" :src="c.suit.iconUrl" class="pvm-eq-icon" alt="" />
                  <div v-else class="pvm-eq-icon pvm-eq-empty">演</div>
                  <div class="pvm-eq-info">
                    <span class="muted">演绎</span>
                    <strong>{{ c.suit?.name ?? '无' }}</strong>
                    <span class="muted" v-if="c.suit">{{ c.member.suitPieceCount }}件套</span>
                  </div>
                </div>
                <div class="pvm-eq-tile">
                  <img v-if="c.rev?.iconUrl" :src="c.rev.iconUrl" class="pvm-eq-icon" alt="" />
                  <div v-else class="pvm-eq-icon pvm-eq-empty">启</div>
                  <div class="pvm-eq-info">
                    <span class="muted">启示</span>
                    <strong>{{ c.rev?.name ?? '无' }}</strong>
                    <span class="muted" v-if="c.rev">研读 {{ c.member.revelationStudyLevels.join('/') }}</span>
                  </div>
                </div>
              </div>

              <!-- Catalysts -->
              <div class="pvm-cat-row">
                <span class="muted">⚗️ 反应釜：</span>
                <span v-if="c.catalysts.length === 0" class="muted">未装配</span>
                <span v-for="cat in c.catalysts" :key="cat.id" class="pill" style="font-size: 10px">
                  {{ cat.name }}({{ cat.element }})
                </span>
              </div>

              <!-- Mini-program style Substat Ratings -->
              <div class="pvm-sub-grid">
                <div v-for="s in c.gearEval.topRated" :key="s.key" class="pvm-sub-chip">
                  <div>
                    <div class="pvm-sub-name">{{ s.label }}</div>
                    <div class="muted" style="font-size: 10px">{{ s.valueText }} · {{ s.rolls }}条</div>
                  </div>
                  <span class="sub-tier-tag" :class="s.tierClass">{{ s.tier }}</span>
                </div>
              </div>
            </template>
            <div v-else class="muted" style="padding: 20px; text-align: center">
              位置 {{ c.member.slot + 1 }}（未编入角色）
            </div>
          </div>
        </div>

        <!-- Compact Color-Coded Shorthand Rotation -->
        <div class="pv-block">
          <div class="pv-block-head">
            <strong>紧凑彩色简写手法（轴长 {{ store.timelineResult.value.totalSeconds }}s · 共 {{ store.timelineResult.value.events.length }} 步）</strong>
            <span class="muted" style="font-size: 11px">
              色块=角色 · 红=绝技 · 橙=奇袭 · 金边=晕眩易伤 · ⚡=触发谐振
            </span>
          </div>
          <div class="compact-rot-flow">
            <div
              v-for="(g, idx) in compactRotationGroups"
              :key="idx"
              class="rot-group-chip"
              :class="{ 'is-stun': g.actions.some((a) => a.stunned) }"
              :style="{ background: g.softBg, borderColor: g.actions.some((a) => a.stunned) ? '#d97706' : g.color }"
              :title="`${g.charName}: ${g.actions.map((a) => a.short).join(' → ')}`"
            >
              <span class="rot-char-tag" :style="{ background: g.color }">{{ g.charShort }}</span>
              <span class="rot-act-seq">
                <template v-for="(a, ai) in g.actions" :key="ai">
                  <span :style="{ color: SKILL_COLORS[a.skillType] ?? 'inherit', fontWeight: 700 }">
                    {{ a.short }}<template v-if="a.hasRes">⚡</template>
                  </span>
                  <span v-if="ai < g.actions.length - 1" class="muted">·</span>
                </template>
              </span>
            </div>
          </div>
        </div>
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
.pv-squad-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 860px) {
  .pv-squad-grid {
    grid-template-columns: 1fr;
  }
}
.pv-member-card {
  padding: 11px 12px;
  border-radius: 11px;
  background: var(--bg-surface);
  border: 1.5px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pvm-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.pvm-avatar {
  width: 48px;
  height: 48px;
  border-radius: 999px;
  object-fit: cover;
  border: 2px solid var(--border-subtle);
  flex-shrink: 0;
}
.pvm-mini-ic {
  width: 16px;
  height: 16px;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.8);
  padding: 1.5px;
  object-fit: contain;
}
.pvm-grade {
  color: #fff;
  padding: 4px 10px;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 50px;
  flex-shrink: 0;
}
.pvm-grade strong {
  font-size: 15px;
  line-height: 1.1;
}
.pvm-grade span {
  font-size: 9.5px;
  opacity: 0.9;
}
.pvm-eq-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.pvm-eq-tile {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  min-width: 0;
}
.pvm-eq-icon {
  width: 36px;
  height: 36px;
  border-radius: 7px;
  object-fit: cover;
  background: #141a26;
  border: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.pvm-eq-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 700;
}
.pvm-eq-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 10.5px;
  line-height: 1.25;
}
.pvm-eq-info strong {
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pvm-cat-row {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 11px;
}
.pvm-sub-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.pvm-sub-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 4px 7px;
  border-radius: 6px;
  background: var(--bg-subtle);
}
.pvm-sub-name {
  font-size: 11px;
  font-weight: 700;
}
.sub-tier-tag {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 4px;
  color: #fff;
  flex-shrink: 0;
}
.sub-tier-tag.tier-s {
  background: #d97706;
}
.sub-tier-tag.tier-a {
  background: #7c3aed;
}
.sub-tier-tag.tier-b {
  background: #2563eb;
}
.sub-tier-tag.tier-c {
  background: #64748b;
}
.pv-block {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.pv-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
  font-size: 13px;
}
.compact-rot-flow {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rot-group-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px 2px 3px;
  border-radius: 6px;
  border: 1px solid transparent;
  font-size: 12px;
}
.rot-group-chip.is-stun {
  border-width: 1.5px;
  box-shadow: 0 0 0 1px rgba(217, 119, 6, 0.25);
}
.rot-char-tag {
  color: #fff;
  font-weight: 800;
  font-size: 11px;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.rot-act-seq {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
</style>
