<script setup lang="ts">
import { computed } from 'vue'
import { CHARACTER_MAP, MAX_TEAM_CATALYST_POWER, MIN_TEAM_CATALYST_POWER, getTeamCatalystPowerLimit } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import { toyShortSharesEnabled } from '../storage/shareLocation'

const store = useLabStore()
const femaleDetective = CHARACTER_MAP.get('1001')
const maleDetective = CHARACTER_MAP.get('1002')
const catalystPower = computed(() => getTeamCatalystPowerLimit(store.formulaConfig.value.maxTeamCatalystPower))

async function onConfigChange() {
  await store.persistFormulaConfig()
}

function setCatalystPower(event: Event) {
  const input = event.target as HTMLInputElement
  store.formulaConfig.value.maxTeamCatalystPower = getTeamCatalystPowerLimit(input.valueAsNumber)
}
</script>

<template>
  <div v-if="store.settingsOpen.value" class="modal-backdrop" @click.self="store.settingsOpen.value = false">
    <div class="modal-panel">
      <div class="card-title">
        <span>站点设置</span>
        <button type="button" class="btn btn-sm" @click="store.settingsOpen.value = false">关闭</button>
      </div>

      <div v-if="!toyShortSharesEnabled" class="setting-block">
        <label class="author-signature-setting">
          <strong>作者署名</strong>
          <input
            v-model.trim="store.authorSignature.value"
            type="text"
            class="field-input"
            maxlength="24"
            placeholder="匿名侦探"
            aria-describedby="author-signature-help"
          />
        </label>
        <p id="author-signature-help" class="muted">分享或上传排轴时使用此署名，留空则匿名。</p>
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
            <span>女侦探</span>
          </button>
          <button
            type="button"
            class="btn detective-choice"
            :class="{ 'btn-primary': store.detectiveGender.value === 'male' }"
            @click="store.setDetectiveGender('male')"
          >
            <img v-if="maleDetective" :src="maleDetective.avatarUrl" class="detective-av" alt="" />
            <span>男侦探</span>
          </button>
        </div>
      </div>

      <div class="setting-block">
        <strong>战斗设置</strong>
        <p class="muted" style="margin: 6px 0 0; font-size: 12px">
          绝技按自身准备效率充能，后台各得原始命中充能的 50%。常规玩法中，每名角色的反应釜独立累计，奇袭消耗该角色的 100 点。谐振暴击按谐振暴击率与谐振暴击倍率计算。
        </p>

        <div class="setting-row">
          <div class="setting-range-heading">
            <label for="catalyst-power-limit">队伍反应釜催化剂最大总功率</label>
            <output for="catalyst-power-limit">{{ catalystPower }}</output>
          </div>
          <input id="catalyst-power-limit" type="range" :min="MIN_TEAM_CATALYST_POWER" :max="MAX_TEAM_CATALYST_POWER" step="1"
            :value="catalystPower" @input="setCatalystPower" @change="onConfigChange" />
        </div>

      </div>

    </div>
  </div>
</template>

<style scoped>
.setting-block {
  padding: 12px 0;
  border-top: 1px solid var(--border-subtle);
}
.author-signature-setting {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.author-signature-setting input {
  max-width: 240px;
}
#author-signature-help {
  margin: 6px 0 0;
  font-size: 12px;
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
.setting-range-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.setting-range-heading output {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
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
