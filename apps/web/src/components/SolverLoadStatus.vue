<script setup lang="ts">
defineProps<{ error?: Error }>()

function reload() {
  window.location.reload()
}
</script>

<template>
  <section class="card" aria-label="仓库智能寻优">
    <div v-if="error" class="card-title" role="alert">
      <span>寻优引擎加载失败</span>
      <button type="button" class="btn btn-sm" @click="reload">重新加载</button>
    </div>
    <p v-else class="muted" role="status">正在后台加载寻优引擎…</p>
  </section>
</template>
