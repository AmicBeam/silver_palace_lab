<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CHARACTERS,
  CHARACTER_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const expandedCandidateIdx = ref<number | null>(0)
const newMotiveId = ref(MOTIVES[0]?.id ?? '')
const newRevId = ref(REVELATIONS[0]?.id ?? '')
const importText = ref('')
const showImport = ref(false)
const statusTip = ref('')

const ownedCharMap = computed(
  () => new Map(store.activeBox.value.characters.map((c) => [c.characterId, c])),
)

async function toggleOwnedChar(charId: string) {
  const box = store.activeBox.value
  const idx = box.characters.findIndex((c) => c.characterId === charId)
  if (idx >= 0) {
    if (box.characters.length <= 1) return
    box.characters.splice(idx, 1)
  } else {
    box.characters.push({ characterId: charId, level: 80, constellation: 0, skillLevel: 10 })
  }
  await store.persistActiveBox()
}

async function addMotiveToBox() {
  if (!newMotiveId.value) return
  store.activeBox.value.motives.push({
    uid: `m_${Date.now()}`,
    motiveId: newMotiveId.value,
    refinement: 1,
  })
  await store.persistActiveBox()
}

async function removeMotive(uid: string) {
  store.activeBox.value.motives = store.activeBox.value.motives.filter((m) => m.uid !== uid)
  await store.persistActiveBox()
}

async function addRevToBox() {
  if (!newRevId.value) return
  store.activeBox.value.revelations.push({
    uid: `r_${Date.now()}`,
    revelationId: newRevId.value,
    studyLevels: [3, 3, 3],
  })
  await store.persistActiveBox()
}

async function removeRev(uid: string) {
  store.activeBox.value.revelations = store.activeBox.value.revelations.filter((r) => r.uid !== uid)
  await store.persistActiveBox()
}

async function toggleSuit(suitId: string) {
  const arr = store.activeBox.value.availableSuitIds
  const idx = arr.indexOf(suitId)
  if (idx >= 0) arr.splice(idx, 1)
  else arr.push(suitId)
  await store.persistActiveBox()
}

function toggleLockedChar(charId: string) {
  const arr = store.optimizerOptions.lockedCharacterIds
  const idx = arr.indexOf(charId)
  if (idx >= 0) arr.splice(idx, 1)
  else if (arr.length < 3) arr.push(charId)
}

function exportBoxJson() {
  const blob = new Blob([JSON.stringify(store.activeBox.value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `silver-palace-box-${Date.now()}.json`
  a.click()
  URL.revokeObjectURL(url)
}

async function importBoxJson() {
  try {
    const parsed = JSON.parse(importText.value)
    if (!parsed || !Array.isArray(parsed.characters)) throw new Error('无效的仓库 JSON 格式')
    parsed.id = store.activeBox.value.id
    parsed.importSource = 'json'
    Object.assign(store.activeBox.value, parsed)
    await store.persistActiveBox()
    showImport.value = false
    importText.value = ''
    statusTip.value = '仓库 JSON 导入成功并已缓存至 IndexedDB'
  } catch (err) {
    statusTip.value = `导入失败：${err instanceof Error ? err.message : String(err)}`
  }
}
</script>

<template>
  <div class="opt-grid">
    <!-- Left: Local Player Box Cache -->
    <section class="card">
      <div class="card-title">
        <span>我的本地仓库（IndexedDB 缓存 · 暂不接外部同步）</span>
        <div style="display: flex; gap: 6px">
          <button type="button" class="btn btn-sm" @click="exportBoxJson">导出 JSON</button>
          <button type="button" class="btn btn-sm" @click="showImport = !showImport">导入 JSON</button>
        </div>
      </div>

      <div v-if="statusTip" class="pill pill-success" style="margin-bottom: 10px">{{ statusTip }}</div>

      <div v-if="showImport" style="margin-bottom: 12px">
        <textarea
          v-model="importText"
          rows="4"
          class="field-input"
          placeholder="粘贴导出的仓库 JSON 内容..."
        />
        <button type="button" class="btn btn-sm btn-primary" style="margin-top: 6px" @click="importBoxJson">
          确认覆盖导入
        </button>
      </div>

      <div class="box-mode-row">
        <label style="flex: 1">
          <span class="muted">仓库名称</span>
          <input
            v-model="store.activeBox.value.name"
            class="field-input"
            @change="store.persistActiveBox()"
          />
        </label>
        <label>
          <span class="muted">副词条估测档位</span>
          <select
            v-model="store.activeBox.value.quickSubstatTier"
            class="field-select"
            @change="store.persistActiveBox()"
          >
            <option value="starter">开荒词条</option>
            <option value="standard">常规毕业</option>
            <option value="endgame">极限词条</option>
          </select>
        </label>
      </div>

      <!-- Owned Characters -->
      <h3 class="sub-h3">1. 已拥有角色（已选 {{ store.activeBox.value.characters.length }} / 15）</h3>
      <div class="char-box-grid">
        <div
          v-for="ch in CHARACTERS"
          :key="ch.id"
          class="char-box-item"
          :class="{ owned: ownedCharMap.has(ch.id) }"
        >
          <div class="char-box-top" @click="toggleOwnedChar(ch.id)">
            <img :src="ch.avatarUrl" class="avatar" alt="" />
            <div style="flex: 1; min-width: 0">
              <strong>{{ ch.name }}</strong>
              <div class="muted">{{ ch.element }} · {{ ch.profession }}</div>
            </div>
            <input type="checkbox" :checked="ownedCharMap.has(ch.id)" @click.stop="toggleOwnedChar(ch.id)" />
          </div>
          <div v-if="ownedCharMap.has(ch.id)" class="char-box-controls">
            <label>
              <span>本性</span>
              <input
                v-model.number="ownedCharMap.get(ch.id)!.constellation"
                type="number"
                min="0"
                max="6"
                class="field-input"
                @change="store.persistActiveBox()"
              />
            </label>
            <label>
              <span>技能</span>
              <input
                v-model.number="ownedCharMap.get(ch.id)!.skillLevel"
                type="number"
                min="1"
                max="20"
                class="field-input"
                @change="store.persistActiveBox()"
              />
            </label>
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': store.optimizerOptions.lockedCharacterIds.includes(ch.id) }"
              title="锁定为寻优必带角色"
              @click="toggleLockedChar(ch.id)"
            >
              {{ store.optimizerOptions.lockedCharacterIds.includes(ch.id) ? '已必带' : '必带' }}
            </button>
          </div>
        </div>
      </div>

      <!-- Owned Motives -->
      <h3 class="sub-h3">2. 动机库存（{{ store.activeBox.value.motives.length }} 件）</h3>
      <div class="inline-add-row">
        <select v-model="newMotiveId" class="field-select">
          <option v-for="m in MOTIVES" :key="m.id" :value="m.id">
            {{ '★'.repeat(m.rarity) }} [{{ m.profession }}] {{ m.name }}
          </option>
        </select>
        <button type="button" class="btn btn-sm btn-primary" @click="addMotiveToBox">+ 添加</button>
      </div>
      <div class="tag-wrap">
        <span v-for="om in store.activeBox.value.motives" :key="om.uid" class="inv-chip">
          {{ MOTIVE_MAP.get(om.motiveId)?.name }} · 共感{{ om.refinement }}
          <button type="button" class="chip-x" @click="removeMotive(om.uid)">×</button>
        </span>
      </div>

      <!-- Owned Revelations -->
      <h3 class="sub-h3">3. 启示库存（{{ store.activeBox.value.revelations.length }} 件）</h3>
      <div class="inline-add-row">
        <select v-model="newRevId" class="field-select">
          <option v-for="r in REVELATIONS" :key="r.id" :value="r.id">{{ r.name }}（{{ r.mainStat.label }}）</option>
        </select>
        <button type="button" class="btn btn-sm btn-primary" @click="addRevToBox">+ 添加</button>
      </div>
      <div class="tag-wrap">
        <span v-for="or in store.activeBox.value.revelations" :key="or.uid" class="inv-chip">
          {{ REVELATION_MAP.get(or.revelationId)?.name }} ({{ or.studyLevels.join('/') }})
          <button type="button" class="chip-x" @click="removeRev(or.uid)">×</button>
        </span>
      </div>

      <!-- Available 演绎 Suits -->
      <h3 class="sub-h3">4. 可用演绎套装（点击勾选）</h3>
      <div class="tag-wrap">
        <button
          v-for="s in SUITS"
          :key="s.id"
          type="button"
          class="btn btn-sm"
          :class="{ 'btn-primary': store.activeBox.value.availableSuitIds.includes(s.id) }"
          @click="toggleSuit(s.id)"
        >
          {{ s.name }}
        </button>
      </div>
    </section>

    <!-- Right: Optimal DPS Solver & ZZZ-Analytics-style Leaderboard -->
    <section class="card">
      <div class="card-title">
        <span>仓库智能寻优 · 最优 DPS 打法榜单</span>
        <span class="pill pill-accent">纯前端 Web Worker 求解</span>
      </div>

      <div class="solver-controls">
        <label>
          <span class="muted">模拟轴长(s)</span>
          <input
            v-model.number="store.optimizerOptions.targetDurationSec"
            type="number"
            min="20"
            max="120"
            class="field-input"
            style="width: 80px"
          />
        </label>
        <label>
          <span class="muted">榜单数量</span>
          <input
            v-model.number="store.optimizerOptions.topK"
            type="number"
            min="1"
            max="10"
            class="field-input"
            style="width: 70px"
          />
        </label>
        <label style="display: flex; align-items: center; gap: 6px; font-size: 12px">
          <input v-model="store.optimizerOptions.enforceUniqueGear" type="checkbox" />
          <span>严格独占装备（不重复穿戴）</span>
        </label>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="store.optimizerRunning.value"
          @click="store.runBoxOptimizer()"
        >
          {{ store.optimizerRunning.value ? '多线程求解中...' : '开始计算最优 DPS 打法' }}
        </button>
      </div>

      <div v-if="!store.optimizerResult.value" class="empty-opt">
        点击「开始计算最优 DPS 打法」，浏览器将根据左侧缓存的玩家仓库自动筛选 4 人组合、独占分配动机/演绎/启示并模拟多种打法策略，输出 Top-K 最优榜单。
      </div>

      <div v-else>
        <p class="muted" style="margin: 8px 0 12px">
          已评估 {{ store.optimizerResult.value.evaluatedTeams }} 套高协同 4 人组合 ×
          {{ store.optimizerResult.value.evaluatedStrategies }} 次策略模拟 · 耗时
          {{ store.optimizerResult.value.elapsedMs }} ms（目标：{{ store.enemy.value.name }}）
        </p>

        <div class="leaderboard-list">
          <div
            v-for="(cand, idx) in store.optimizerResult.value.candidates"
            :key="cand.rank"
            class="lb-card"
          >
            <div class="lb-head" @click="expandedCandidateIdx = expandedCandidateIdx === idx ? null : idx">
              <div class="lb-rank">#{{ cand.rank }}</div>
              <div class="lb-avatars">
                <img
                  v-for="m in cand.team"
                  :key="m.slot"
                  :src="CHARACTER_MAP.get(m.characterId!)?.avatarUrl"
                  class="avatar"
                  :title="CHARACTER_MAP.get(m.characterId!)?.name"
                  alt=""
                />
              </div>
              <div class="lb-main">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                  <strong>{{ cand.gearAssignments.map((g) => g.characterName).join(' / ') }}</strong>
                  <span v-if="cand.phaseTransitionActive" class="pill pill-gold">三色相变</span>
                  <span class="pill">{{ cand.strategy.name }}</span>
                </div>
                <div class="muted">
                  总伤 {{ cand.timeline.totalDamage.toLocaleString() }} · 破韧 {{ cand.timeline.stunCount }} 次 · 谐振
                  {{ cand.timeline.resonanceCount }} 次
                </div>
              </div>
              <div class="lb-dps">
                <strong style="color: var(--accent); font-size: 18px">{{ cand.timeline.dps.toLocaleString() }}</strong>
                <span class="muted">期望 DPS</span>
              </div>
            </div>

            <div v-if="expandedCandidateIdx === idx" class="lb-detail">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>角色</th>
                    <th>分配动机</th>
                    <th>演绎套装</th>
                    <th>分配启示</th>
                    <th>伤害占比</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="g in cand.gearAssignments" :key="g.slot">
                    <td><strong>{{ g.characterName }}</strong></td>
                    <td>{{ g.motiveName }}</td>
                    <td>{{ g.suitName }}</td>
                    <td>{{ g.revelationName }}</td>
                    <td>{{ cand.timeline.slotShare[g.slot] }}%</td>
                  </tr>
                </tbody>
              </table>

              <div v-if="cand.upgradeHints.length" class="hints-box">
                <strong>基于当前仓库的养成提升建议</strong>
                <div v-for="h in cand.upgradeHints" :key="h.title" class="hint-row">
                  <span>{{ h.title }} — {{ h.detail }}</span>
                  <span class="pill pill-success">+{{ h.estimatedGainPct }}%</span>
                </div>
              </div>

              <div style="display: flex; gap: 8px; margin-top: 10px">
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  @click="store.loadCandidateIntoWorkspace(idx, 'timeline')"
                >
                  载入配装与动作轴到排轴页
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  @click="store.loadCandidateIntoWorkspace(idx, 'build')"
                >
                  载入到配装页查看面板
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.opt-grid {
  display: grid;
  grid-template-columns: 460px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
@media (max-width: 1120px) {
  .opt-grid {
    grid-template-columns: 1fr;
  }
}
.box-mode-row {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}
.sub-h3 {
  font-size: 13px;
  margin: 14px 0 8px;
  color: var(--text-secondary);
}
.char-box-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
}
.char-box-item {
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
  padding: 7px 8px;
  background: var(--bg-subtle);
  opacity: 0.72;
}
.char-box-item.owned {
  background: var(--bg-surface);
  border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  opacity: 1;
}
.char-box-top {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}
.char-box-controls {
  display: flex;
  gap: 6px;
  align-items: flex-end;
  margin-top: 6px;
}
.char-box-controls label {
  flex: 1;
  font-size: 11px;
  color: var(--text-secondary);
}
.inline-add-row {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}
.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.inv-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.chip-x {
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--danger);
  font-weight: 700;
  padding: 0 2px;
}
.solver-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-end;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.empty-opt {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
}
.leaderboard-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lb-card {
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-surface);
}
.lb-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
  background: var(--bg-subtle);
}
.lb-rank {
  font-size: 16px;
  font-weight: 800;
  color: var(--accent);
  min-width: 28px;
}
.lb-avatars {
  display: flex;
  gap: 4px;
}
.lb-main {
  flex: 1;
  min-width: 0;
}
.lb-dps {
  text-align: right;
  display: flex;
  flex-direction: column;
}
.lb-detail {
  padding: 12px;
  border-top: 1px solid var(--border-subtle);
}
.hints-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--success-soft);
  font-size: 12px;
}
.hint-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}
</style>
