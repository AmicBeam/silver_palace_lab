<script setup lang="ts">
import { SKILL_COLORS } from './rotationPresentation'
import type { CompactGroup, SquadCard } from './rotationPresentation'

defineProps<{
  squadCards: SquadCard[]
  groups: CompactGroup[]
  totalSeconds: number
  actionCount: number
  showBuildDetails?: boolean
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
                <span class="muted">Lv.{{ c.member.level }}<template v-if="showBuildDetails"> · 突破 {{ c.characterBreakStage }} 阶</template></span>
                <img v-if="c.ch.elementIconUrl" :src="c.ch.elementIconUrl" class="pvm-mini-ic" alt="" />
                <img v-if="c.ch.professionIconUrl" :src="c.ch.professionIconUrl" class="pvm-mini-ic" alt="" />
                <span class="pill" style="font-size: 10px">本性 {{ c.member.constellation }}</span>
                <span class="muted" style="font-size: 11px">占比 {{ c.share }}%</span>
              </div>
              <div class="muted" style="font-size: 11px; margin-top: 2px">
                攻 {{ c.stats.displayPanel.atk.toLocaleString() }} · 暴
                {{ (c.stats.stats.critRate * 100).toFixed(1) }}% /
                {{ (c.stats.stats.critDmg * 100).toFixed(0) }}% · 谐振暴击
                {{ (c.stats.stats.ampRate * 100).toFixed(0) }}%
              </div>
              <div v-if="showBuildDetails" class="pvm-build-stat muted">
                绝技准备效率 {{ (c.stats.stats.ultChargeEff * 100).toFixed(1) }}% · 击破增势 {{ c.stats.stats.breakBoost }}
              </div>
            </div>
          </div>

          <div class="pvm-outfit">
            <div class="pvm-section pvm-motive">
              <div class="pvm-section-head">
                <img v-if="c.motive?.iconUrl" :src="c.motive.iconUrl" class="pvm-eq-icon" alt="" />
                <span class="pvm-label">动机</span>
              </div>
              <strong>{{ c.motive?.name ?? '未装备' }}</strong>
              <template v-if="c.motive">
                <span class="muted">Lv.{{ c.motiveLevel }}<template v-if="showBuildDetails && c.motiveStage !== undefined"> · 突破 {{ c.motiveStage }} 阶</template></span>
                <span class="muted">共感 {{ c.motiveRefinement }}</span>
              </template>
            </div>
            <div class="pvm-section pvm-gear">
              <div class="pvm-section-head">
                <img v-if="c.suit?.iconUrl" :src="c.suit.iconUrl" class="pvm-eq-icon" alt="" />
                <div class="pvm-section-title">
                  <span class="pvm-label">行装</span>
                  <strong>{{ c.suitName }}</strong>
                </div>
              </div>
              <div class="pvm-gear-grid">
                <div v-for="piece in c.gearSlots" :key="piece.slot" class="pvm-gear-slot" :title="piece.name">
                  <div class="pvm-gear-spec">
                    <strong>{{ piece.slot }}</strong>
                    <span class="muted">{{ piece.grade }}</span>
                    <span v-if="showBuildDetails && piece.refinement !== undefined" class="muted">精炼 {{ piece.refinement }}</span>
                  </div>
                  <span v-if="piece.name && !c.suit" class="pvm-detail">{{ piece.name }}</span>
                </div>
              </div>
            </div>
          </div>

          <section v-if="showBuildDetails" class="pvm-section">
            <span class="pvm-label">技能与天赋</span>
            <div class="pvm-skill-levels">
              <span v-for="level in c.skillLevels" :key="level">{{ level }}</span>
            </div>
            <div v-if="c.passiveTalent" class="pvm-build-stat">{{ c.passiveTalent }}</div>
            <div v-if="c.attributeTalents" class="pvm-build-stat muted">{{ c.attributeTalents }}</div>
          </section>

          <div class="pvm-section pvm-revelation">
            <div class="pvm-section-head">
              <img v-if="c.rev?.iconUrl" :src="c.rev.iconUrl" class="pvm-eq-icon" alt="" />
              <div class="pvm-section-title">
                <span class="pvm-label">启示</span>
                <strong>{{ c.revelationName }}</strong>
              </div>
            </div>
            <template v-if="c.rev">
              <div v-if="c.refinements.length" class="pvm-refinements">
                <span class="pvm-label">副词条精炼</span>
                <span v-for="stat in c.refinements" :key="stat.label" class="pvm-refinement">
                  {{ stat.label }} <strong>{{ stat.level }}</strong>
                </span>
              </div>
              <div class="pvm-affixes">
                <span class="pvm-label">附记</span>
                <div class="pvm-affix-grid">
                  <div v-for="(affix, index) in c.affixSlots" :key="index" class="pvm-affix-slot">
                    <template v-if="affix">
                      <strong>{{ affix.name }}</strong>
                      <span class="pvm-detail">{{ affix.detail }}</span>
                    </template>
                    <span v-else class="muted">未配置</span>
                  </div>
                </div>
              </div>
            </template>
          </div>

          <div class="pvm-cat-row">
            <span class="pvm-label">反应釜催化剂</span>
            <span v-if="c.catalysts.length === 0" class="muted">未装配</span>
            <span v-for="cat in c.catalysts" :key="cat.id" class="pill pvm-catalyst">
              <img v-if="cat.iconUrl" :src="cat.iconUrl" class="pvm-catalyst-icon" alt="" />
              {{ cat.name }} · {{ cat.element }}
            </span>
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
  container-type: inline-size;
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
.pvm-outfit {
  display: grid;
  grid-template-columns: minmax(96px, 0.9fr) minmax(0, 2.3fr);
  gap: 8px;
}
.pvm-section {
  padding: 8px 9px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  min-width: 0;
}
.pvm-motive,
.pvm-section-title {
  display: grid;
  gap: 3px;
  align-content: start;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.pvm-motive .muted {
  font-size: 11px;
}
.pvm-build-stat {
  font-size: 11px;
  margin-top: 3px;
}
.pvm-skill-levels {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 4px 0;
  font-size: 12px;
  font-weight: 650;
}
.pvm-section-head {
  display: flex;
  align-items: center;
  gap: 7px;
}
.pvm-label {
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 650;
}
.pvm-eq-icon {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  object-fit: cover;
  background: #141a26;
  border: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.pvm-motive .pvm-eq-icon {
  width: 34px;
  height: 34px;
}
.pvm-gear-grid,
.pvm-affix-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 6px;
  margin-top: 5px;
}
.pvm-gear-slot,
.pvm-affix-slot {
  min-width: 0;
  padding: 4px 6px;
  border-radius: 5px;
  background: var(--bg-surface);
  font-size: 11px;
  overflow-wrap: anywhere;
}
.pvm-gear-spec {
  display: flex;
  align-items: baseline;
  gap: 2px 6px;
  flex-wrap: wrap;
}
.pvm-refinements,
.pvm-affix-slot {
  display: flex;
  align-items: baseline;
  gap: 2px 6px;
  flex-wrap: wrap;
}
.pvm-refinements {
  margin-top: 7px;
}
.pvm-refinement,
.pvm-detail {
  color: var(--text-secondary);
  font-size: 11px;
}
.pvm-refinement {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--bg-surface);
}
.pvm-affixes {
  margin-top: 7px;
}
.pvm-cat-row {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 11px;
  padding: 3px 1px 0;
}
@container (max-width: 300px) {
  .pvm-outfit {
    grid-template-columns: minmax(0, 1fr);
  }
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
