<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { activePage, pageLoadingProgress, plazaStartupQuery, selectPlazaStartupItem, workspaceStorageKey } from '../composables/workspaceNavigation'
import { fetchPlazaPreview, previewSharedRotation, type PlazaPreviewItem } from '../storage/plazaPreview'

defineProps<{ error?: Error }>()

const items = ref<PlazaPreviewItem[]>([])
const shared = ref<PlazaPreviewItem>()
const shareToken = ref('')
const selected = ref('')
const loading = ref(activePage.value === 'plaza')
const failed = ref(false)
let request: AbortController | undefined
const progress = computed(() => pageLoadingProgress[activePage.value] ?? 0)

const filtered = computed(() => {
  const query = plazaStartupQuery.value.trim().toLowerCase()
  return items.value.filter(({ title, authorName, description, tags }) =>
    [title, authorName, description, ...tags].some((text) => text.toLowerCase().includes(query)))
})

function readWorkspacePreview() {
  try {
    const saved = JSON.parse(localStorage.getItem(workspaceStorageKey) ?? 'null')
    if (!Array.isArray(saved?.steps) || !saved.steps.length) return
    const names: string[] = Array.isArray(saved.previewNames) ? saved.previewNames.filter((name: unknown) => typeof name === 'string') : []
    return {
      title: typeof saved.title === 'string' && saved.title.trim() ? saved.title : '当前排轴',
      note: typeof saved.note === 'string' ? saved.note : '',
      names,
      size: Array.isArray(saved.team) ? saved.team.filter((member: { characterId?: string } | null) => member?.characterId).length : 0,
      actions: saved.steps.length,
    }
  } catch {
    return undefined
  }
}
const workspace = activePage.value === 'timeline' || activePage.value === 'build' ? readWorkspacePreview() : undefined

async function loadPreview() {
  request?.abort()
  const controller = new AbortController()
  request = controller
  shareToken.value = new URLSearchParams(location.hash.slice(1)).get('share') ?? ''
  shared.value = undefined
  loading.value = true
  failed.value = false
  const timeout = window.setTimeout(() => controller.abort(), 7000)
  try {
    if (shareToken.value) {
      const item = await previewSharedRotation(shareToken.value)
      if (request === controller) shared.value = item
    } else {
      const result = await fetchPlazaPreview(controller.signal)
      if (request === controller) items.value = result
    }
  } catch {
    if (request === controller) failed.value = true
  } finally {
    window.clearTimeout(timeout)
    if (request === controller) loading.value = false
  }
}

function selectItem(id: string) {
  selected.value = id
  selectPlazaStartupItem(id)
}

onMounted(() => {
  if (activePage.value !== 'plaza') return
  window.addEventListener('hashchange', loadPreview)
  void loadPreview()
})
onUnmounted(() => {
  request?.abort()
  request = undefined
  window.removeEventListener('hashchange', loadPreview)
})

function reload() {
  window.location.reload()
}
</script>

<template>
  <section v-if="activePage === 'plaza'" class="card startup-preview">
    <h2>{{ shareToken ? '分享排轴' : '轴广场' }}</h2>
    <template v-if="shareToken">
      <article v-if="shared" class="startup-card">
        <strong>{{ shared.title }}</strong>
        <p class="muted">{{ shared.authorName }} · {{ shared.enemyName }} · {{ shared.totalSeconds }} 秒 · DPS {{ shared.dps.toLocaleString() }}</p>
        <p v-if="shared.description">{{ shared.description }}</p>
      </article>
    </template>
    <template v-else>
      <label class="startup-search">
        <span>搜索排轴</span>
        <input v-model="plazaStartupQuery" class="field-input" placeholder="标题、作者或标签" />
      </label>
      <ul v-if="filtered.length" class="startup-list">
        <li v-for="item in filtered" :key="item.id" class="startup-card">
          <button type="button" class="startup-title" :aria-pressed="selected === item.id" @click="selectItem(item.id)">{{ item.title }}</button>
          <p class="muted">{{ item.authorName }} · {{ item.enemyName }} · {{ item.totalSeconds }} 秒 · DPS {{ item.dps.toLocaleString() }}</p>
          <p v-if="selected === item.id && item.description">{{ item.description }}</p>
          <p v-if="selected === item.id" class="muted">完整页面加载后打开详情。</p>
        </li>
      </ul>
      <p v-else-if="!loading && !failed" class="muted">{{ plazaStartupQuery ? '当前预览无匹配排轴' : '暂无公开排轴' }}</p>
    </template>
    <p v-if="failed" class="muted" role="status">排轴概要暂时无法获取。</p>
  </section>
  <section v-else-if="workspace" class="card startup-preview" aria-label="已保存的排轴概要">
    <h2>{{ workspace.title }}</h2>
    <p v-if="workspace.note">{{ workspace.note }}</p>
    <p class="muted">{{ workspace.names.length ? workspace.names.join(' / ') : `${workspace.size} 名角色` }} · {{ workspace.actions }} 个动作</p>
  </section>
  <div v-if="error" class="card page-load-status" role="alert">
    <span>完整页面加载失败</span>
    <button type="button" class="btn btn-sm" @click="reload">重新加载</button>
  </div>
  <div v-else class="card muted">
    <div class="page-load-label">
      <span role="status">{{ activePage === 'plaza' || workspace ? '正在加载完整工具…' : '正在加载页面…' }}</span>
      <output aria-hidden="true">{{ progress }}%</output>
    </div>
    <progress class="page-load-progress" :value="progress" max="100" aria-label="页面加载进度"></progress>
  </div>
</template>

<style scoped>
.page-load-status {
  display: flex;
  align-items: center;
  gap: 10px;
}
.page-load-label {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}
.page-load-label output { font-variant-numeric: tabular-nums; }
.page-load-progress { display: block; width: 100%; height: 10px; accent-color: var(--accent); }
.startup-preview { margin-bottom: 10px; }
.startup-preview h2 { font-size: 16px; margin: 0 0 10px; }
.startup-search { display: grid; gap: 4px; max-width: 320px; }
.startup-list { list-style: none; margin: 12px 0 0; padding: 0; }
.startup-card { padding: 8px 0; border-top: 1px solid var(--border-subtle); }
.startup-card p, .startup-preview > p { margin: 4px 0; overflow-wrap: anywhere; white-space: pre-line; }
.startup-title { border: 0; background: transparent; color: var(--accent); font: inherit; font-weight: 600; padding: 0; text-align: left; }
</style>
