<script setup lang="ts">
import { nextTick, ref, shallowRef } from 'vue'
import type { PlazaRotationItem } from '../storage/plazaAdapter'
import { mySubmissions, upload, withdraw, type Submission } from '../storage/onlinePlaza'

const emit = defineEmits<{ withdrawn: [id: string] }>()
const dialog = ref<HTMLDialogElement>()
const pending = shallowRef<PlazaRotationItem>()
const title = ref('')
const mine = ref<Submission[]>([])
const busy = ref(false)
const status = ref('')
const removing = ref('')

async function perform(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  status.value = ''
  try {
    await action()
  } catch (error) {
    status.value = error instanceof Error ? error.message : '操作失败，请重试'
  } finally {
    busy.value = false
  }
}

async function open(item?: PlazaRotationItem) {
  pending.value = item
  title.value = item?.title.slice(0, 60) ?? ''
  removing.value = status.value = ''
  mine.value = []
  await nextTick()
  dialog.value?.showModal()
  if (!item) void refresh()
}

function refresh() {
  return perform(async () => { mine.value = await mySubmissions() })
}

function submit() {
  const item = pending.value
  if (!item || !title.value.trim()) return
  return perform(async () => {
    const result = await upload(item, title.value.trim())
    pending.value = undefined
    mine.value = [result]
    status.value = result.approved ? '这条排轴已在广场展示' : '已提交，审核通过后会出现在广场'
    try { mine.value = await mySubmissions() } catch { status.value += '。投稿列表刷新失败，请稍后刷新' }
  })
}

function remove(item: Submission) {
  if (removing.value !== item.id) {
    removing.value = item.id
    return
  }
  return perform(async () => {
    await withdraw(item.id)
    mine.value = mine.value.filter(entry => entry.id !== item.id)
    removing.value = ''
    emit('withdrawn', item.id)
    status.value = item.approved ? '已下架，本地排轴不受影响' : '已撤回投稿'
  })
}

defineExpose({ open })
</script>

<template>
  <dialog ref="dialog" aria-labelledby="submission-heading" @cancel="busy && $event.preventDefault()">
    <header>
      <h2 id="submission-heading">{{ pending ? '上传到广场' : '我的投稿' }}</h2>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="dialog?.close()">关闭</button>
    </header>
    <form v-if="pending" @submit.prevent="submit">
      <label>公开标题<input v-model="title" class="field-input" maxlength="60" required /></label>
      <p class="muted">{{ pending.enemyName }} · {{ pending.steps.length }} 步动作 · {{ pending.totalSeconds }} 秒</p>
      <p>将标题、配装、目标和动作轴匿名提交到 amicbeam.fun，审核通过后公开。备注和署名保留在本机。</p>
      <button class="btn btn-primary" :disabled="busy || !title.trim()">{{ busy ? '提交中…' : '确认投稿' }}</button>
    </form>
    <template v-else>
      <p v-if="!mine.length && !status" class="muted">{{ busy ? '加载中…' : '此浏览器还没有投稿' }}</p>
      <div v-for="item in mine" :key="item.id" class="submission">
        <strong>{{ item.title }}</strong>
        <span class="pill">{{ item.approved ? '已公开' : '待审核' }}</span>
        <button v-if="removing === item.id" type="button" class="btn btn-sm" :disabled="busy" @click="removing = ''">取消</button>
        <button type="button" class="btn btn-sm btn-danger" :disabled="busy" @click="remove(item)">
          {{ (removing === item.id ? '确认' : '') + (item.approved ? '下架' : '撤回') }}
        </button>
      </div>
      <button type="button" class="btn btn-sm" :disabled="busy" @click="refresh">刷新投稿</button>
    </template>
    <p v-if="status" role="status">{{ status }}</p>
    <p class="muted">请在此浏览器管理投稿。清除站点数据会丢失管理凭据。</p>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(480px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  padding: 22px;
  color: var(--text-primary);
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 14px;
}
dialog::backdrop { background: rgba(12, 17, 27, 0.58); }
header, .submission { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
h2, strong { flex: 1; margin: 0; overflow-wrap: anywhere; }
h2 { font-size: 18px; }
p { margin: 12px 0; line-height: 1.6; }
input { width: 100%; margin-top: 6px; }
</style>
