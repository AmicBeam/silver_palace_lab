<script setup lang="ts">
import { SKILL_COLORS } from './rotationPresentation'
import type { CompactGroup, SquadCard } from './rotationPresentation'

defineProps<{
  squadCards: SquadCard[]
  groups: CompactGroup[]
  totalSeconds: number
  actionCount: number
}>()
</script>

<template>
  <div class="rotation-presentation">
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
                <span class="muted">Lv.{{ c.member.level }}</span>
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
          </div>

          <!-- 3 Equipment Textures (动机 / 演绎 / 启示) -->
          <div class="pvm-eq-row">
            <div class="pvm-eq-tile">
              <img v-if="c.motive?.iconUrl" :src="c.motive.iconUrl" class="pvm-eq-icon" alt="" />
              <div v-else class="pvm-eq-icon pvm-eq-empty">动</div>
              <div class="pvm-eq-info">
                <span class="muted">动机</span>
                <strong>{{ c.motive?.name ?? '无' }}</strong>
                <span class="muted" v-if="c.motive">Lv.{{ c.member.level }} · 共感{{ c.member.motiveRefinement }}</span>
              </div>
            </div>
            <div class="pvm-eq-tile">
              <img v-if="c.suit?.iconUrl" :src="c.suit.iconUrl" class="pvm-eq-icon" alt="" />
              <div v-else class="pvm-eq-icon pvm-eq-empty">演</div>
              <div class="pvm-eq-info">
                <span class="muted">演绎</span>
                <strong>{{ c.suit?.name ?? '无' }}</strong>
                <span class="muted" v-if="c.pieces.length">{{ c.pieces.length }} 件</span>
              </div>
            </div>
            <div class="pvm-eq-tile">
              <img v-if="c.rev?.iconUrl" :src="c.rev.iconUrl" class="pvm-eq-icon" alt="" />
              <div v-else class="pvm-eq-icon pvm-eq-empty">启</div>
              <div class="pvm-eq-info">
                <span class="muted">启示</span>
                <strong>{{ c.rev?.name ?? '无' }}</strong>
                <span class="muted" v-if="c.rev">Lv.{{ c.rev.level }} · 研读 {{ c.member.revelationStudyLevels.join('/') }}</span>
              </div>
            </div>
          </div>

          <!-- Catalysts -->
          <div class="pvm-cat-row">
            <span class="muted">反应釜催化剂</span>
            <span v-if="c.catalysts.length === 0" class="muted">未装配</span>
            <span v-for="cat in c.catalysts" :key="cat.id" class="pill pvm-catalyst">
              <img v-if="cat.iconUrl" :src="cat.iconUrl" class="pvm-catalyst-icon" alt="" />
              {{ cat.name }}({{ cat.element }})
            </span>
          </div>

          <div v-if="c.affix" class="muted pvm-affix">附记 {{ c.affix.description }}</div>

          <div v-if="c.pieces.length" class="pvm-sub-grid">
            <div v-for="piece in c.pieces" :key="piece.id" class="pvm-sub-chip">
              <div>
                <div class="pvm-sub-name">{{ piece.name }} · Lv.{{ piece.level }} · {{ piece.rarity }}★</div>
                <div class="muted" style="font-size: 10px">
                  {{ piece.attributes.map((stat) => stat.label + ' ' + stat.valueText).join(' · ') }}
                </div>
              </div>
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
        <strong>简写手法（轴长 {{ totalSeconds }}s · 共 {{ actionCount }} 步）</strong>
        <span class="muted" style="font-size: 11px">
          色块=角色 · 红=绝技 · 橙=奇袭 · 金边=晕眩易伤 · ⚡=触发谐振
        </span>
      </div>
      <div class="compact-rot-flow">
        <div
          v-for="(g, idx) in groups"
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
</template>

<style scoped>
.rotation-presentation {
  container-type: inline-size;
  display: grid;
  gap: 12px;
}
.pvm-catalyst {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
}
.pvm-catalyst-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
}
.pvm-affix {
  font-size: 11px;
}
.pv-squad-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@container (max-width: 700px) {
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
