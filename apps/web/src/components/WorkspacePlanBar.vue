<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useLabStore } from '../composables/useLabStore'
import { canPublish, linkedPublication, publishDialog } from '../composables/plazaPublishing'
import { structuredToySharing } from '../storage/shareLocation'
import { toyRotationTitle } from '../storage/shareCode'

defineProps<{ compact?: boolean }>()
const store = useLabStore()
const saving = ref(false)
const status = ref('')
const published = computed(() => linkedPublication(store.activePlanId.value))
let dismissTimer: ReturnType<typeof setTimeout> | undefined

onUnmounted(() => clearTimeout(dismissTimer))

async function savePlan() {
  saving.value = true
  clearTimeout(dismissTimer)
  status.value = ''
  try {
    const title = structuredToySharing ? toyRotationTitle(store.team.value) : store.planTitle.value
    await store.saveCurrentPlan(title, structuredToySharing ? '' : store.planNote.value)
    status.value = '已保存到本地'
  } catch (error) {
    status.value = error instanceof Error ? error.message : '保存失败'
  } finally {
    saving.value = false
    dismissTimer = setTimeout(() => { status.value = '' }, 3000)
  }
}
</script>

<template>
  <section class="workspace-plan-bar" :class="{ compact, card: !compact, 'save-only': structuredToySharing }" aria-label="排轴保存与上传">
    <template v-if="!compact && !structuredToySharing">
      <input v-model="store.planTitle.value" type="text" class="field-input" maxlength="60" aria-label="方案标题" placeholder="方案标题" />
      <input v-model="store.planNote.value" type="text" class="field-input" maxlength="280" aria-label="方案备注" placeholder="备注" />
    </template>
    <div class="save-actions">
      <button type="button" class="btn btn-sm btn-primary" :disabled="saving" @click="savePlan()">保存到本地</button>
      <button v-if="canPublish" type="button" class="btn btn-sm" :disabled="saving || !store.steps.value.length"
        @click="publishDialog = { mode: 'publish', workspace: true, plan: store.snapshotWorkspace(store.planTitle.value, store.planNote.value) }">
        {{ published ? '更新到广场' : '上传到广场' }}
      </button>
      <button v-if="canPublish && published" type="button" class="btn btn-sm btn-danger" :disabled="saving"
        @click="publishDialog = { mode: 'withdraw', item: published }">下架</button>
    </div>
    <span class="save-status" :class="{ visible: status }" role="status">{{ status }}</span>
  </section>
</template>

<style scoped>
.workspace-plan-bar {
  position: relative;
  display: grid;
  grid-template-columns: minmax(130px, 1fr) minmax(150px, 2fr) auto;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.workspace-plan-bar input {
  min-width: 0;
}
.workspace-plan-bar.compact,
.workspace-plan-bar.save-only {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
}
.save-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.save-status {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 5;
  max-width: 100%;
  opacity: 0;
  pointer-events: none;
  font-size: 12px;
}
.save-status.visible {
  padding: 6px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--bg-surface);
  box-shadow: var(--shadow-md);
  opacity: 1;
}
@media (max-width: 620px) {
  .workspace-plan-bar {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
