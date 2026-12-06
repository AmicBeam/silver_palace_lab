<script setup lang="ts">
import { computed, ref } from 'vue'
import { CHARACTER_MAP } from '@sp-lab/engine'
import type { RotationResource, RotationStartResources } from '@sp-lab/engine'

const props = defineProps<{ characterIds: string[]; fullUltimate?: boolean; disabled?: boolean }>()
const model = defineModel<RotationStartResources | undefined>()
const dialog = ref<HTMLDialogElement | null>(null)
const draft = ref<RotationStartResources>({})
const selected = ref('')
const characters = computed(() => [...new Set(props.characterIds)].flatMap((id) => {
  const character = CHARACTER_MAP.get(id)
  return character ? [character] : []
}))
const character = computed(() => characters.value.find(({ id }) => id === selected.value))
const fields = computed(() => {
  if (!character.value) return []
  const resource = character.value.weaponResource
  const fields: Array<{ key: RotationResource; label: string; max: number; initial?: number }> = [
    { key: 'ultimate', label: '绝技能量', max: character.value.ultMax, initial: props.fullUltimate ? character.value.ultMax : 0 },
    { key: 'primary', label: resource?.name || '个人资源', max: resource?.max ?? 0, initial: resource?.initial },
    { key: 'secondary', label: resource?.secondaryName || '第二资源', max: resource?.secondaryMax ?? 0, initial: resource?.secondaryInitial },
    { key: 'auxiliary', label: resource?.auxiliaryName || '第三资源', max: resource?.auxiliaryMax ?? 0, initial: resource?.auxiliaryInitial },
  ]
  return fields.filter(({ max }) => max > 0)
})
function open() {
  draft.value = JSON.parse(JSON.stringify(model.value ?? {}))
  if (!characters.value.some(({ id }) => id === selected.value)) selected.value = characters.value[0]?.id ?? ''
  dialog.value?.showModal()
}
function update(key: RotationResource, event: Event, max: number) {
  const input = event.target as HTMLInputElement
  const values = draft.value[selected.value] ?? {}
  if (input.value === '' || !Number.isFinite(input.valueAsNumber)) delete values[key]
  else values[key] = Math.min(max, Math.max(0, input.valueAsNumber))
  draft.value[selected.value] = values
}
function save() {
  model.value = Object.fromEntries(Object.entries(draft.value).filter(([, values]) => Object.keys(values).length))
  dialog.value?.close()
}
</script>

<template>
  <button type="button" class="btn btn-sm" :disabled="disabled || !characters.length" @click="open">起始资源</button>
  <Teleport to="body">
    <dialog ref="dialog" class="modal-panel start-resource-dialog" aria-label="循环轴起始资源">
      <form class="start-resource-form" @submit.prevent="save">
        <h2>循环轴起始资源</h2>
        <label>
          角色
          <select v-model="selected" class="field-select">
            <option v-for="character in characters" :key="character.id" :value="character.id">{{ character.name }}</option>
          </select>
        </label>
        <label v-for="field in fields" :key="field.key">
          {{ field.label }}
          <input type="number" min="0" :max="field.max" step="any" class="field-input"
            :value="draft[selected]?.[field.key] ?? ''"
            :placeholder="field.initial === undefined ? '默认' : String(field.initial)"
            @change="update(field.key, $event, field.max)" />
        </label>
        <p class="muted">留空使用默认值，填 0 从零开始。</p>
        <div class="start-resource-actions">
          <button type="button" class="btn btn-sm" @click="dialog?.close()">取消</button>
          <button type="submit" class="btn btn-sm btn-primary">确认</button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.start-resource-dialog { margin: auto; width: min(390px, 92vw); }
.start-resource-dialog::backdrop { background: rgb(5 12 25 / 58%); }
.start-resource-form { display: grid; gap: 12px; }
.start-resource-form h2, .start-resource-form p { margin: 0; }
.start-resource-form label { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.start-resource-form input, .start-resource-form select { width: 140px; }
.start-resource-actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
