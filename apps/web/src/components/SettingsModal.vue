<script setup lang="ts">
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()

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
        <strong>计算引擎与战斗口径参数</strong>
        <label class="setting-row">
          <span>绝技充能后台队友分享比例（《导论》§4.2 与解包表均未写明后台分享系数，默认 0%，支持 0%–100% 手动校准）</span>
          <div style="display: flex; align-items: center; gap: 8px">
            <input
              v-model.number="store.formulaConfig.value.offFieldUltShareRatio"
              type="range"
              min="0"
              max="1"
              step="0.05"
              @change="onConfigChange"
            />
            <strong>{{ Math.round(store.formulaConfig.value.offFieldUltShareRatio * 100) }}%</strong>
          </div>
        </label>

        <label class="setting-row">
          <span>开局初始反应釜能量（默认 0 点空釜起手，可按需校准 0–200）</span>
          <div style="display: flex; align-items: center; gap: 8px">
            <input
              :value="store.formulaConfig.value.initialReactorEnergy ?? 0"
              type="range"
              min="0"
              max="200"
              step="5"
              @input="store.formulaConfig.value.initialReactorEnergy = Number(($event.target as HTMLInputElement).value)"
              @change="onConfigChange"
            />
            <strong>{{ Math.round(store.formulaConfig.value.initialReactorEnergy ?? 0) }} / 200</strong>
          </div>
        </label>

        <label class="setting-check">
          <input
            v-model="store.formulaConfig.value.useEnhancedAmplitude"
            type="checkbox"
            @change="onConfigChange"
          />
          <span>谐振振幅使用「强化振幅档（期望 3.0 段）」（关闭时为常规振幅 2.0 段）</span>
        </label>

        <label class="setting-check">
          <input
            v-model="store.formulaConfig.value.includeHitstopInDuration"
            type="checkbox"
            @change="onConfigChange"
          />
          <span>动作时长自动叠加上 `DT_AttackEffect` 自身顿帧时长</span>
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
