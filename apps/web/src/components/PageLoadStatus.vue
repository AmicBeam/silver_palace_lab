<script setup lang="ts">
defineProps<{ error?: Error }>()

function reload() {
  window.location.reload()
}
</script>

<template>
  <div v-if="error" class="card page-load-status" role="alert">
    <span>页面加载失败</span>
    <button type="button" class="btn btn-sm" @click="reload">重新加载</button>
  </div>
  <div v-else class="card page-load-status muted" role="status">正在加载页面…</div>
</template>

<style scoped>
.page-load-status {
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
