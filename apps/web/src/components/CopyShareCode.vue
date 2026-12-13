<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import type { PlazaRotationItem } from '../storage/plazaAdapter'
import { encodeShareCode } from '../storage/shareCode'

const props = defineProps<{ item: PlazaRotationItem; author: string; disabled: boolean }>()
const code = ref('')
const error = ref('')
const copied = ref(false)
const manual = ref(false)
const button = ref<HTMLButtonElement>()
let timer: ReturnType<typeof setTimeout> | undefined

// Prepare while rendering the card. A click must write during the user gesture.
watchEffect((onCleanup) => {
  let active = true
  onCleanup(() => {
    active = false
    clearTimeout(timer)
  })
  code.value = error.value = ''
  manual.value = copied.value = false
  if (!props.item.steps.length) return
  encodeShareCode(props.item, props.author).then(value => {
    if (active) code.value = value
  }, reason => {
    if (active) error.value = reason instanceof Error ? reason.message : '生成分享码失败'
  })
})

function copySelection(value: string) {
  const input = document.createElement('textarea')
  input.value = value
  input.readOnly = true
  input.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  const container = button.value?.closest('dialog') ?? document.body
  container.appendChild(input)
  try {
    input.focus({ preventScroll: true })
    input.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    input.remove()
    button.value?.focus({ preventScroll: true })
  }
}

async function copy() {
  const value = code.value
  if (!value) return
  // Toy embeds us without clipboard-write permission. Copy the selection synchronously there.
  const embedded = window.self !== window.top
  let ok = embedded && copySelection(value)
  if (!ok) {
    try {
      await navigator.clipboard.writeText(value)
      ok = true
    } catch {
      if (!embedded) ok = copySelection(value)
    }
  }
  if (value !== code.value) return
  manual.value = !ok
  copied.value = ok
  clearTimeout(timer)
  if (ok) timer = setTimeout(() => { copied.value = false }, 1600)
}
</script>

<template>
  <button ref="button" type="button" class="btn btn-sm" :disabled="disabled || !code" @click="copy" aria-live="polite">
    {{ copied ? '已复制' : '复制分享码' }}
  </button>
  <span v-if="error" class="muted" role="status">{{ error }}</span>
  <label v-if="manual" class="manual-copy">
    请手动复制
    <input :value="code" class="field-input" readonly aria-label="分享码" @focus="($event.target as HTMLInputElement).select()" />
  </label>
</template>

<style scoped>
.manual-copy {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.manual-copy input { width: min(18rem, 40vw); }
</style>
