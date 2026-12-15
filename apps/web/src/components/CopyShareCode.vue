<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import type { PlazaRotationItem } from '../storage/plazaAdapter'
import { createShortShareLink, createToyShortShareLink, encodeShareCode, encodeToyShareCode } from '../storage/shareCode'
import { shortSharesEnabled, structuredToySharing, toyShareLink, toyShortSharesEnabled } from '../storage/shareLocation'

const props = defineProps<{ item: PlazaRotationItem; author: string; disabled: boolean }>()
const code = ref('')
const link = ref('')
const creating = ref(false)
const onToy = window.location.hostname === 'www.bilibilitoy.com'
const toyLink = computed(() => onToy && !shortSharesEnabled && !toyShortSharesEnabled ? toyShareLink(code.value) : '')
const shareLabel = computed(() => shortSharesEnabled || toyShortSharesEnabled || toyLink.value ? '分享链接' : '分享码')
const error = ref('')
const copied = ref(false)
const manualValue = ref('')
const button = ref<HTMLButtonElement>()
let timer: ReturnType<typeof setTimeout> | undefined

// Prepare while rendering the card. A click must write during the user gesture.
watchEffect((onCleanup) => {
  let active = true
  onCleanup(() => {
    active = false
    clearTimeout(timer)
  })
  code.value = link.value = error.value = ''
  manualValue.value = ''
  copied.value = false
  if (!props.item.steps.length) return
  const prepared = structuredToySharing
    ? encodeToyShareCode(props.item)
    : encodeShareCode(props.item, props.author)
  prepared.then(value => {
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
  const preparedCode = code.value
  if (!preparedCode || creating.value) return
  let value = link.value || toyLink.value || preparedCode
  if ((shortSharesEnabled || toyShortSharesEnabled) && !link.value) {
    creating.value = true
    error.value = ''
    try {
      const created = await (toyShortSharesEnabled ? createToyShortShareLink(props.item) : createShortShareLink(preparedCode))
      if (preparedCode !== code.value) return
      link.value = value = created
    } catch {
      if (preparedCode !== code.value) return
      if (shortSharesEnabled) {
        error.value = '短链接暂不可用，请稍后重试。'
        return
      }
      error.value = '短链接暂不可用，已改用分享码。'
    } finally {
      creating.value = false
    }
  }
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
  if (preparedCode !== code.value) return
  manualValue.value = ok ? '' : value
  copied.value = ok
  clearTimeout(timer)
  if (ok) timer = setTimeout(() => { copied.value = false }, 1600)
}
</script>

<template>
  <button ref="button" type="button" class="btn btn-sm" :disabled="disabled || !code || creating" @click="copy" aria-live="polite">
    {{ copied ? '已复制' : creating ? '生成中…' : `复制${shareLabel}` }}
  </button>
  <span v-if="error" class="muted" role="status">{{ error }}</span>
  <label v-if="manualValue" class="manual-copy">
    请手动复制
    <input :value="manualValue" class="field-input" readonly
      :aria-label="manualValue.startsWith('SP1-') ? '分享码' : '分享链接'" @focus="($event.target as HTMLInputElement).select()" />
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
