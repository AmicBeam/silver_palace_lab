<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CHARACTER_MAP, computeTeamInvestmentCost } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()

const title = ref('')
const authorName = ref('匿名侦探')
const description = ref('')
const selectedTags = ref<string[]>([])
const submitting = ref(false)
const errorMsg = ref('')
const successMsg = ref('')

const PRESET_TAGS = ['三色相变', '低金推荐', '破韧爆发', '奇袭速切', '谐振振幅', '长轴稳定', '高配冲榜']

const invCost = computed(() => computeTeamInvestmentCost(store.team.value))

watch(
  () => store.publishModalOpen.value,
  (isOpen) => {
    if (!isOpen) return
    errorMsg.value = ''
    successMsg.value = ''
    title.value = store.planTitle.value
    description.value = store.planNote.value
    if (!title.value.trim()) {
      const names = store.team.value
        .map((m) => (m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : null))
        .filter(Boolean)
        .slice(0, 2)
        .join('')
      title.value = `【${store.enemy.value.category}】${names} 4人排轴`
    }
    if (store.timelineResult.value.phaseTransitionActive && !selectedTags.value.includes('三色相变')) {
      selectedTags.value = ['三色相变']
    }
  },
)

function toggleTag(t: string) {
  if (selectedTags.value.includes(t)) {
    selectedTags.value = selectedTags.value.filter((x) => x !== t)
  } else if (selectedTags.value.length < 5) {
    selectedTags.value = [...selectedTags.value, t]
  }
}

async function handlePublish() {
  errorMsg.value = ''
  successMsg.value = ''
  if (!title.value.trim()) {
    errorMsg.value = '请填写轴标题'
    return
  }
  if (!store.steps.value.length) {
    errorMsg.value = '当前时间轴为空，请先编排或生成动作轴'
    return
  }
  submitting.value = true
  const metadata = {
    title: title.value.trim(),
    description: description.value.trim(),
    authorName: authorName.value.trim() || '匿名侦探',
    tags: [...selectedTags.value],
  }
  try {
    const { backendMode } = await store.publishCurrentToPlaza(metadata)
    store.planTitle.value = metadata.title
    store.planNote.value = metadata.description
    successMsg.value =
      backendMode === 'sqlite'
        ? '已上传到轴广场'
        : '已保存，可在轴广场的「本地」查看'
    setTimeout(() => {
      store.publishModalOpen.value = false
      store.activePage.value = 'plaza'
    }, 900)
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div
    v-if="store.publishModalOpen.value"
    class="modal-backdrop"
    @click.self="store.publishModalOpen.value = false"
  >
    <div class="modal-panel publish-panel">
      <div class="card-title">
        <span>🌐 发布当前排轴至轴广场</span>
        <button type="button" class="btn btn-sm" @click="store.publishModalOpen.value = false">关闭</button>
      </div>

      <!-- Immutable Snapshot Summary -->
      <div class="pub-summary">
        <div class="pub-team-row">
          <div
            v-for="m in store.team.value.filter((x) => x.characterId)"
            :key="m.slot"
            class="pub-char-pill"
          >
            <img :src="CHARACTER_MAP.get(m.characterId!)?.avatarUrl" class="pub-av" alt="" />
            <span>{{ CHARACTER_MAP.get(m.characterId!)?.name }}</span>
            <span class="muted">本性{{ m.constellation }}</span>
          </div>
        </div>
        <div class="pub-metrics">
          <span>期望 DPS <strong style="color: var(--accent)">{{ store.timelineResult.value.dps.toLocaleString() }}</strong></span>
          <span>总伤 <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong></span>
          <span>轴长 <strong>{{ store.timelineResult.value.totalSeconds }}s</strong></span>
          <span>成本 <strong>{{ invCost.goldCost }} 金</strong>（最高本性 {{ invCost.maxConstellation }} 阶）</span>
          <span>目标 <strong>{{ store.enemy.value.name }}</strong></span>
        </div>
      </div>

      <div class="pub-form">
        <label>
          <span class="field-label">排轴标题 *</span>
          <input v-model="title" class="field-input" maxlength="60" placeholder="例：【假想实验】三色相变·侦探厄什栗破韧爆发轴" />
        </label>

        <label>
          <span class="field-label">作者昵称</span>
          <input v-model="authorName" class="field-input" maxlength="24" placeholder="匿名侦探" />
        </label>

        <label>
          <span class="field-label">简介</span>
          <textarea
            v-model="description"
            class="field-input"
            rows="3"
            maxlength="280"
            placeholder="简述开局手法、破韧时机、奇袭轮转或配装注意点..."
          />
        </label>

        <div>
          <span class="field-label">筛选标签（最多 5 个）</span>
          <div class="tag-row">
            <button
              v-for="t in PRESET_TAGS"
              :key="t"
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': selectedTags.includes(t) }"
              @click="toggleTag(t)"
            >
              {{ t }}
            </button>
          </div>
        </div>

        <div v-if="errorMsg" class="pub-msg pub-err">{{ errorMsg }}</div>
        <div v-if="successMsg" class="pub-msg pub-ok">{{ successMsg }}</div>

        <div class="pub-actions">
          <span class="muted" style="font-size: 11px">发布时自动保存当前队伍、动机、演绎、启示与时间轴快照并去重校验。</span>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="submitting"
            @click="handlePublish"
          >
            {{ submitting ? '发布中...' : '确认发布至轴广场' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.publish-panel {
  width: min(640px, 94vw);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pub-summary {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pub-team-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pub-char-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.pub-av {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  object-fit: cover;
}
.pub-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
.pub-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 4px;
}
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pub-msg {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
}
.pub-err {
  background: rgba(209, 59, 59, 0.1);
  color: var(--danger);
}
.pub-ok {
  background: rgba(22, 163, 74, 0.12);
  color: var(--success);
}
.pub-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}
</style>
