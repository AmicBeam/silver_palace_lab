<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

defineProps<{ showSubmission: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const message = ref('')
const sending = ref(false)
const error = ref('')
const reference = ref('')
const canSubmit = computed(() => message.value.trim().length > 0 && !sending.value)
const qqGroup = import.meta.env.VITE_FEEDBACK_QQ_GROUP?.trim() || '1139139831'
let draft: { requestId: string; message: string } | undefined

onMounted(() => dialog.value?.showModal())

async function send() {
  if (!canSubmit.value) return
  const text = message.value.trim()
  if (draft?.message !== text) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const requestId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    draft = { requestId, message: text }
  }

  sending.value = true
  error.value = ''
  reference.value = ''
  const controller = new AbortController()
  const deadline = window.setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
      signal: controller.signal,
    })
    if (response.status === 429) throw new Error('提交太频繁，请稍后再试。')
    if (response.status === 413) throw new Error('反馈内容过长。')
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || '反馈提交失败，请稍后重试。')
    if (!/^FB-[1-9]\d*$/.test(result.reference)) throw new Error('未收到反馈编号，请稍后重试。')
    reference.value = result.reference
    message.value = ''
    draft = undefined
  } catch (cause) {
    error.value = cause instanceof Error && !(cause instanceof SyntaxError || cause instanceof TypeError || controller.signal.aborted)
      ? cause.message : '暂时无法提交，已保留填写内容。'
  } finally {
    clearTimeout(deadline)
    sending.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialog" class="modal-panel feedback-dialog" aria-labelledby="feedback-title"
    @close="emit('close')" @cancel="sending && $event.preventDefault()"
  >
    <header class="card-title">
      <span id="feedback-title">反馈</span>
      <form method="dialog"><button type="submit" class="btn btn-sm" :disabled="sending">关闭</button></form>
    </header>
    <div class="feedback-channels">
      <a v-if="showSubmission" class="btn btn-sm" href="https://github.com/AmicBeam/silver_palace_lab/issues" target="_blank" rel="noopener noreferrer">GitHub Issues</a>
      <span class="feedback-group">QQ 群 <strong>{{ qqGroup }}</strong></span>
    </div>
    <form v-if="showSubmission" class="feedback-form" @submit.prevent="send">
      <label for="feedback-message">反馈内容</label>
      <textarea
        id="feedback-message" v-model="message" class="field-input" rows="5" maxlength="2000"
        placeholder="描述问题或建议，可附上排轴分享链接。"
        :disabled="sending" aria-describedby="feedback-destination" @input="reference = ''; error = ''"
      />
      <p id="feedback-destination" class="muted">提交后由项目维护者在站内收件箱查阅。</p>
      <div class="feedback-submit">
        <span v-if="error" class="feedback-error" role="alert">{{ error }}</span>
        <span v-else-if="reference" role="status">已提交，编号 {{ reference }}</span>
        <button type="submit" class="btn btn-sm btn-primary" :disabled="!canSubmit">
          {{ sending ? '提交中…' : '提交反馈' }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.feedback-dialog { color: inherit; margin: auto; width: min(480px, calc(100% - 32px)); }
.feedback-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.feedback-channels { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin: 0 0 14px; }
.feedback-channels a { text-decoration: none; }
.feedback-group strong { user-select: all; }
.feedback-form { display: grid; gap: 7px; }
.feedback-form label { font-weight: 650; }
.feedback-form textarea { width: 100%; min-height: 100px; resize: vertical; font: inherit; }
.feedback-form p { margin: 0; }
.feedback-submit { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.feedback-submit button { white-space: nowrap; margin-left: auto; }
.feedback-error { color: var(--danger); }
</style>
