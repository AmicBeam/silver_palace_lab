<script setup lang="ts">
import { CHARACTER_MAP } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()
const femaleDetective = CHARACTER_MAP.get('1001')
const maleDetective = CHARACTER_MAP.get('1002')

async function onConfigChange() {
  await store.persistFormulaConfig()
}

async function resetOverrides() {
  store.formulaConfig.value.durationOverrides = {}
  await store.persistFormulaConfig()
}
</script>

<template>
  <div v-if="store.settingsOpen.value" class="modal-backdrop" @click.self="store.settingsOpen.value = false">
    <div class="modal-panel">
      <div class="card-title">
        <span>站点设置</span>
        <button type="button" class="btn btn-sm" @click="store.settingsOpen.value = false">关闭</button>
      </div>

      <div class="setting-block">
        <strong>外观主题（默认浅色）</strong>
        <div style="display: flex; gap: 8px; margin-top: 8px">
          <button
            type="button"
            class="btn"
            :class="{ 'btn-primary': store.theme.value === 'light' }"
            @click="store.setTheme('light')"
          >
            浅色模式（默认）
          </button>
          <button
            type="button"
            class="btn"
            :class="{ 'btn-primary': store.theme.value === 'dark' }"
            @click="store.setTheme('dark')"
          >
            夜间模式（深色背景）
          </button>
        </div>
      </div>

      <div class="setting-block">
        <strong>侦探形象（男 / 女切换 · 全站仅显示 1 位侦探）</strong>
        <p class="muted" style="margin: 4px 0 0; font-size: 12px">
          切换后自动将当前配装、动作轴、本地仓库与图鉴中的侦探形象无损同步为所选性别。
        </p>
        <div style="display: flex; gap: 10px; margin-top: 8px">
          <button
            type="button"
            class="btn detective-choice"
            :class="{ 'btn-primary': store.detectiveGender.value === 'female' }"
            @click="store.setDetectiveGender('female')"
          >
            <img v-if="femaleDetective" :src="femaleDetective.avatarUrl" class="detective-av" alt="" />
            <span>侦探（女）</span>
          </button>
          <button
            type="button"
            class="btn detective-choice"
            :class="{ 'btn-primary': store.detectiveGender.value === 'male' }"
            @click="store.setDetectiveGender('male')"
          >
            <img v-if="maleDetective" :src="maleDetective.avatarUrl" class="detective-av" alt="" />
            <span>侦探（男）</span>
          </button>
        </div>
      </div>

      <div class="setting-block">
        <strong>计算引擎与战斗口径参数</strong>
        <p class="muted" style="margin: 6px 0 0; font-size: 12px">
          绝技充能按 2026/12/06 导论 §4.2 计算。前台按自身「绝技准备效率」获得充能，每名存活后台队友固定获得基础充能的 50%。战场物理液滴汇入反应釜，开局默认 0 / 200。
        </p>

        <label class="setting-check">
          <input
            v-model="store.formulaConfig.value.useEnhancedAmplitude"
            type="checkbox"
            @change="onConfigChange"
          />
          <span>谐振振幅使用「强化振幅档（期望 3.0 段）」（关闭时为常规振幅 2.0 段）</span>
        </label>

        <div style="margin-top: 10px">
          <button type="button" class="btn btn-sm" @click="resetOverrides">
            重置全部自定义动作耗时覆写（当前 {{ Object.keys(store.formulaConfig.value.durationOverrides).length }} 项）
          </button>
        </div>
      </div>

      <div class="setting-block">
        <strong>数据与存储说明</strong>
        <p class="muted" style="margin: 4px 0 0">
          所有排轴计算、策略模拟与仓库寻优均在浏览器本地 JS / Web Worker 中完成；玩家仓库与保存的排轴缓存于浏览器 IndexedDB，当前不连接外部自动同步接口，架构已预留 `StorageAdapter` 便于后续接入账号与广场后端。
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.setting-block {
  padding: 12px 0;
  border-top: 1px solid var(--border-subtle);
}
.detective-choice {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.detective-av {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid rgba(255, 255, 255, 0.4);
}
.setting-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
  font-size: 13px;
}
.setting-check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  font-size: 13px;
  cursor: pointer;
}
</style>
