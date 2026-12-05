<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  CHARACTER_MAP,
  ELEMENTS,
  ELEMENT_ICON_MAP,
  ENEMIES,
  MOTIVE_MAP,
  SUIT_MAP,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import {
  fetchPlazaRotations,
  getLikedPlazaIds,
  likePlazaRotation,
  type PlazaRotationItem,
} from '../storage/plazaAdapter'

const store = useLabStore()

function resolveDisplayChar(charId: string | null) {
  if (!charId) return null
  const mappedId = charId === '1001' || charId === '1002' ? store.activeDetectiveId.value : charId
  return CHARACTER_MAP.get(mappedId) ?? CHARACTER_MAP.get(charId) ?? null
}

const items = ref<PlazaRotationItem[]>([])
const loading = ref(false)
const backendMode = ref<'sqlite' | 'local'>('local')
const likedIds = ref<Set<string>>(getLikedPlazaIds())
const compareAddedId = ref<string | null>(null)

// ZZZ Analytics + NTE Plaza multi-dimensional filters
const selectedCharIds = ref<string[]>([])
const filterEnemyId = ref<string>('')
const filterElement = ref<string>('')
const filterMaxGold = ref<number>(0)
const filterMaxConst = ref<string>('')
const filterPhaseOnly = ref<boolean>(false)
const filterQuery = ref<string>('')
const sortBy = ref<'dps' | 'likes' | 'imports' | 'newest'>('dps')

const maxDps = computed(() => Math.max(1, ...items.value.map((x) => x.dps)))

async function loadPlaza() {
  loading.value = true
  try {
    const res = await fetchPlazaRotations({
      charIds: selectedCharIds.value,
      enemyId: filterEnemyId.value || undefined,
      element: filterElement.value || undefined,
      maxGold: filterMaxGold.value > 0 ? filterMaxGold.value : undefined,
      maxConst: filterMaxConst.value !== '' ? Number(filterMaxConst.value) : null,
      phaseOnly: filterPhaseOnly.value,
      q: filterQuery.value.trim() || undefined,
      sort: sortBy.value,
    })
    items.value = res.items
    backendMode.value = res.backendMode
  } finally {
    loading.value = false
  }
}

function toggleCharFilter(cid: string) {
  if (selectedCharIds.value.includes(cid)) {
    selectedCharIds.value = selectedCharIds.value.filter((x) => x !== cid)
  } else if (selectedCharIds.value.length < 4) {
    selectedCharIds.value = [...selectedCharIds.value, cid]
  }
}

function resetFilters() {
  selectedCharIds.value = []
  filterEnemyId.value = ''
  filterElement.value = ''
  filterMaxGold.value = 0
  filterMaxConst.value = ''
  filterPhaseOnly.value = false
  filterQuery.value = ''
  sortBy.value = 'dps'
}

async function handleLike(item: PlazaRotationItem) {
  if (likedIds.value.has(item.id)) return
  const nextCount = await likePlazaRotation(item.id)
  likedIds.value = getLikedPlazaIds()
  if (nextCount !== null) item.likeCount = nextCount
}

function handleAddCompare(item: PlazaRotationItem) {
  store.addPlazaToCompare(item)
  compareAddedId.value = item.id
  setTimeout(() => {
    if (compareAddedId.value === item.id) compareAddedId.value = null
  }, 1500)
}

watch(
  [
    selectedCharIds,
    filterEnemyId,
    filterElement,
    filterMaxGold,
    filterMaxConst,
    filterPhaseOnly,
    filterQuery,
    sortBy,
    () => store.plazaRefreshVersion.value,
  ],
  () => {
    loadPlaza()
  },
  { deep: true },
)

onMounted(() => {
  loadPlaza()
})
</script>

<template>
  <div class="plaza-shell">
    <!-- Header & Publish Callout -->
    <section class="card plaza-header-card">
      <div class="card-title">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
          <span>🌐 轴广场 & 阵容 DPS 榜单</span>
          <span class="pill" :class="backendMode === 'sqlite' ? 'pill-success' : 'pill-accent'">
            {{ backendMode === 'sqlite' ? '共享 SQLite 后端已连接' : '本地广场模式（启动 dev:server 可切换共享后端）' }}
          </span>
          <span class="pill">共 {{ items.length }} 条匹配排轴</span>
        </div>
        <div style="display: flex; gap: 8px">
          <button type="button" class="btn btn-sm" @click="resetFilters">重置筛选</button>
          <button type="button" class="btn btn-sm btn-primary" @click="store.publishModalOpen.value = true">
            + 发布当前排轴至广场
          </button>
        </div>
      </div>

      <!-- ZZZ Analytics-style Avatar Multi-Filter -->
      <div class="filter-block">
        <div class="filter-label">
          <span>按队伍包含角色筛选（最多选 4 人，已选 {{ selectedCharIds.length }}/4）</span>
          <button
            v-if="selectedCharIds.length"
            type="button"
            class="btn btn-sm"
            @click="selectedCharIds = []"
          >
            清空角色筛选
          </button>
        </div>
        <div class="char-filter-grid">
          <button
            v-for="c in store.visibleCharacters.value"
            :key="c.id"
            type="button"
            class="char-filter-chip"
            :class="{ active: selectedCharIds.includes(c.id) }"
            :title="`${c.name} · ${c.element} · ${c.profession}`"
            @click="toggleCharFilter(c.id)"
          >
            <img :src="c.avatarUrl" class="cf-av" alt="" />
            <img :src="c.elementIconUrl" class="cf-el" alt="" />
            <span>{{ c.name }}</span>
          </button>
        </div>
      </div>

      <!-- Multi-Dimensional Filter Controls -->
      <div class="filter-controls-row">
        <input
          v-model="filterQuery"
          class="field-input"
          style="min-width: 190px; flex: 1"
          placeholder="搜索标题 / 作者 / 标签..."
        />

        <select v-model="filterEnemyId" class="field-select" style="width: 185px">
          <option value="">全部敌对目标</option>
          <option v-for="en in ENEMIES" :key="en.id" :value="en.id">{{ en.name }}</option>
        </select>

        <select v-model="filterElement" class="field-select" style="width: 120px">
          <option value="">全部元素</option>
          <option v-for="el in ELEMENTS" :key="el" :value="el">{{ el }}</option>
        </select>

        <select v-model.number="filterMaxGold" class="field-select" style="width: 135px">
          <option :value="0">不限金数成本</option>
          <option :value="4">≤ 4 金（平民）</option>
          <option :value="6">≤ 6 金（低金）</option>
          <option :value="8">≤ 8 金（中金）</option>
          <option :value="12">≤ 12 金</option>
        </select>

        <select v-model="filterMaxConst" class="field-select" style="width: 135px">
          <option value="">不限本性阶数</option>
          <option value="0">全员本性 0 阶</option>
          <option value="1">最高本性 ≤ 1 阶</option>
          <option value="2">最高本性 ≤ 2 阶</option>
          <option value="3">最高本性 ≤ 3 阶</option>
        </select>

        <select v-model="sortBy" class="field-select" style="width: 130px">
          <option value="dps">按 DPS 排行</option>
          <option value="likes">按点赞排序</option>
          <option value="imports">按导入热度</option>
          <option value="newest">按最新发布</option>
        </select>

        <label class="phase-check">
          <input v-model="filterPhaseOnly" type="checkbox" />
          <span>仅看三色相变</span>
        </label>
      </div>
    </section>

    <!-- Leaderboard List -->
    <section v-if="loading && !items.length" class="card muted" style="text-align: center; padding: 30px">
      正在加载轴广场榜单...
    </section>

    <section v-else-if="!items.length" class="card" style="text-align: center; padding: 36px">
      <p style="margin: 0 0 8px; font-weight: 600">当前筛选条件下暂无公开排轴</p>
      <p class="muted" style="margin: 0 0 14px">可以放宽筛选条件，或直接发布你的排轴抢占首榜！</p>
      <button type="button" class="btn btn-primary" @click="store.publishModalOpen.value = true">
        + 发布当前排轴
      </button>
    </section>

    <section v-else class="plaza-list">
      <article v-for="(item, idx) in items" :key="item.id" class="card plaza-card">
        <div class="pz-head">
          <div class="pz-title-area">
            <span class="pz-rank" :class="`rank-${idx + 1}`">#{{ idx + 1 }}</span>
            <div>
              <div class="pz-title-line">
                <strong>{{ item.title }}</strong>
                <span class="pill pill-gold">{{ item.goldCost }} 金</span>
                <span class="pill">最高本性 {{ item.maxConstellation }} 阶</span>
                <span v-if="item.phaseTransition" class="pill pill-accent">三色相变</span>
                <span v-for="t in item.tags.filter((x) => x !== '三色相变')" :key="t" class="pill">
                  {{ t }}
                </span>
              </div>
              <div class="muted pz-sub">
                作者：{{ item.authorName }} · 目标：{{ item.enemyName }} · 轴长 {{ item.totalSeconds }}s ·
                {{ item.steps.length }} 步动作
              </div>
            </div>
          </div>

          <div class="pz-dps-box">
            <div class="pz-dps-num">{{ item.dps.toLocaleString() }}</div>
            <div class="muted" style="font-size: 11px">期望 DPS</div>
          </div>
        </div>

        <p v-if="item.description" class="muted pz-desc">{{ item.description }}</p>

        <!-- Stacked Direct vs Resonance DPS Bar (Scaled to #1) -->
        <div class="pz-bar-track">
          <div
            class="pz-bar-direct"
            :style="{
              width: `${(item.dps / maxDps) * (item.totalDamage > 0 ? (item.directDamage / item.totalDamage) * 100 : 100)}%`,
            }"
            :title="`直伤：${item.directDamage.toLocaleString()}`"
          />
          <div
            class="pz-bar-res"
            :style="{
              width: `${(item.dps / maxDps) * (item.totalDamage > 0 ? (item.resonanceDamage / item.totalDamage) * 100 : 0)}%`,
            }"
            :title="`谐振：${item.resonanceDamage.toLocaleString()}`"
          />
        </div>

        <!-- 4-Character Roster with Investment, Gear Icons & Share % -->
        <div class="pz-team-grid">
          <div v-for="m in item.team" :key="m.slot" class="pz-member">
            <template v-if="resolveDisplayChar(m.characterId)">
              <div class="pz-av-wrap">
                <img :src="resolveDisplayChar(m.characterId)!.avatarUrl" class="pz-av" alt="" />
                <img
                  :src="ELEMENT_ICON_MAP[resolveDisplayChar(m.characterId)!.element]"
                  class="pz-el-badge"
                  alt=""
                />
              </div>
              <div class="pz-member-meta">
                <div class="pz-m-head">
                  <strong>{{ resolveDisplayChar(m.characterId)!.name }}</strong>
                  <span class="muted">本性{{ m.constellation }} · {{ item.slotShare[m.slot] ?? 0 }}%</span>
                </div>
                <div class="pz-m-gear muted">
                  <img
                    v-if="m.motiveId && MOTIVE_MAP.get(m.motiveId)?.iconUrl"
                    :src="MOTIVE_MAP.get(m.motiveId)!.iconUrl"
                    class="pz-gear-ic"
                    alt=""
                  />
                  <span>{{ m.motiveId ? MOTIVE_MAP.get(m.motiveId)?.name : '无动机' }}</span>
                  <span v-if="m.motiveId">({{ m.motiveRefinement }}阶)</span>
                  <span v-if="m.suitId">· {{ SUIT_MAP.get(m.suitId)?.name }}</span>
                </div>
                <div class="progress-track" style="height: 4px; margin-top: 2px">
                  <div
                    class="progress-fill"
                    :style="{ width: `${item.slotShare[m.slot] ?? 0}%`, background: 'var(--accent)' }"
                  />
                </div>
              </div>
            </template>
          </div>
        </div>

        <!-- Footer Actions -->
        <div class="pz-footer">
          <div class="pz-stats muted">
            <span>总伤 <strong>{{ item.totalDamage.toLocaleString() }}</strong></span>
            <span>直伤 {{ item.directDamage.toLocaleString() }}</span>
            <span>谐振 {{ item.resonanceDamage.toLocaleString() }}</span>
            <span>破韧 {{ item.stunCount }} 次</span>
            <span>谐振 {{ item.resonanceCount }} 次</span>
            <span>导入 {{ item.importCount }} 次</span>
          </div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': likedIds.has(item.id) }"
              @click="handleLike(item)"
            >
              👍 {{ item.likeCount }}
            </button>
            <button type="button" class="btn btn-sm" @click="handleAddCompare(item)">
              {{ compareAddedId === item.id ? '已加入对比 ✓' : '+ 加入对比' }}
            </button>
            <button type="button" class="btn btn-sm btn-primary" @click="store.importPlazaRotation(item, 'timeline')">
              导入排轴复现
            </button>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>

<style scoped>
.plaza-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plaza-header-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.filter-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.filter-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-secondary);
}
.char-filter-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.char-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px 3px 4px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 12px;
  cursor: pointer;
}
.char-filter-chip:hover {
  border-color: var(--accent);
}
.char-filter-chip.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  font-weight: 700;
}
.cf-av {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  object-fit: cover;
}
.cf-el {
  width: 14px;
  height: 14px;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.78);
  padding: 1px;
}
.filter-controls-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.phase-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  cursor: pointer;
}
.plaza-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.plaza-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.pz-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}
.pz-title-area {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.pz-rank {
  min-width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 13px;
  flex-shrink: 0;
}
.pz-rank.rank-1 {
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fff;
  border-color: #d97706;
}
.pz-rank.rank-2 {
  background: linear-gradient(135deg, #94a3b8, #64748b);
  color: #fff;
  border-color: #64748b;
}
.pz-rank.rank-3 {
  background: linear-gradient(135deg, #d97706, #92400e);
  color: #fff;
  border-color: #92400e;
}
.pz-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 14px;
}
.pz-sub {
  font-size: 11px;
  margin-top: 2px;
}
.pz-desc {
  margin: 0;
  font-size: 12px;
}
.pz-dps-box {
  text-align: right;
}
.pz-dps-num {
  font-size: 21px;
  font-weight: 800;
  color: var(--accent);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.pz-bar-track {
  height: 10px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
  display: flex;
}
.pz-bar-direct {
  height: 100%;
  background: linear-gradient(90deg, #2563eb, #3b82f6);
}
.pz-bar-res {
  height: 100%;
  background: linear-gradient(90deg, #d97706, #f59e0b);
}
.pz-team-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 960px) {
  .pz-team-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.pz-member {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.pz-av-wrap {
  position: relative;
  flex-shrink: 0;
}
.pz-av {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  object-fit: cover;
}
.pz-el-badge {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  padding: 1px;
}
.pz-member-meta {
  flex: 1;
  min-width: 0;
}
.pz-m-head {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
}
.pz-m-gear {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pz-gear-ic {
  width: 14px;
  height: 14px;
  object-fit: cover;
  border-radius: 3px;
}
.pz-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}
.pz-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
</style>
