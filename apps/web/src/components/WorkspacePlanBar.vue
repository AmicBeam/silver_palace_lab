<script setup lang="ts">
import { ref } from 'vue'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const saving = ref(false)
const status = ref('')

async function savePlan() {
  saving.value = true
  status.value = ''
  try {
    await store.saveCurrentPlan(store.planTitle.value, store.planNote.value.trim())
    status.value = '已保存到本地'
  } catch (error) {
    status.value = error instanceof Error ? error.message : '保存失败'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="card workspace-plan-bar" aria-label="排轴保存与上传">
    <input v-model="store.planTitle.value" type="text" class="field-input" maxlength="60" aria-label="方案标题" placeholder="方案标题" />
    <input v-model="store.planNote.value" type="text" class="field-input" maxlength="280" aria-label="方案备注" placeholder="备注" />
    <button type="button" class="btn btn-sm" :disabled="saving" @click="savePlan">保存到本地</button>
    <button type="button" class="btn btn-sm btn-primary" :disabled="!store.steps.value.length" @click="store.publishModalOpen.value = true">
      上传到广场
    </button>
    <span v-if="status" class="muted" role="status">{{ status }}</span>
  </section>
</template>

<style scoped>
.workspace-plan-bar {
  display: grid;
  grid-template-columns: minmax(130px, 1fr) minmax(150px, 2fr) auto auto;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.workspace-plan-bar input {
  min-width: 0;
}
.workspace-plan-bar [role="status"] {
  grid-column: 1 / -1;
  font-size: 12px;
}
@media (max-width: 620px) {
  .workspace-plan-bar {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
