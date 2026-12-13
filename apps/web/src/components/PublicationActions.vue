<script setup lang="ts">
import { computed } from 'vue'
import { linkedPublication, publications, publishDialog } from '../composables/plazaPublishing'
import type { SavedRotationPlan } from '../storage/storageAdapter'

const props = defineProps<{
  item: { id: string; source: string; plan?: SavedRotationPlan }
  disabled: boolean
}>()
const owned = computed(() => props.item.source === 'local'
  ? linkedPublication(props.item.id)
  : publications.value.find(entry => entry.id === props.item.id))
</script>

<template>
  <button v-if="item.plan" type="button" class="btn btn-sm"
    :disabled="disabled || !item.plan.steps.length" @click="publishDialog = { mode: 'publish', plan: item.plan }">
    {{ owned ? '更新' : '上传' }}
  </button>
  <button v-if="owned" type="button" class="btn btn-sm btn-danger"
    :disabled="disabled" @click="publishDialog = { mode: 'withdraw', item: owned }">下架</button>
</template>
