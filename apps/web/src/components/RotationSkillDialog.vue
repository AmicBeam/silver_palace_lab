<script setup lang="ts">
import { ref } from 'vue'

const dialog = ref<HTMLDialogElement>()
const promptBox = ref<HTMLTextAreaElement>()
const feedback = ref('')
const root = './skills/silver-palace-rotation/'
const skill = root + 'SKILL.md'
const cli = root + 'rotation-cli.cjs'
const prompt = [
  '请使用白银之城精排技能帮我精排这支队伍。',
  '先读取 http://43.156.233.10/skills/silver-palace-rotation/SKILL.md 并按其中流程使用本地 CLI。',
  '用我提供的排轴链接、分享码或 JSON 作基准。保留现有配装和敌人，回放原轴和候选，最后提供 DPS、循环时长和可导入的分享码。',
  '沿用原轴的进攻辅助设置。开启时仅按预设使用 A、E，切人、Q 和处决照常精排。回放确认辅助校验通过，伤害已按 96% 结算。',
  '录像从启动轴开始录入。只用网站能配置的动作和设置，轴长由实际动作推导。',
].join('\n')

function open() {
  feedback.value = ''
  dialog.value?.showModal()
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(prompt)
    feedback.value = '已复制精排指令'
  } catch {
    promptBox.value?.focus()
    promptBox.value?.select()
    feedback.value = '已选中指令，按 Ctrl+C 或 ⌘C 复制'
  }
}
</script>

<template>
  <button type="button" class="btn btn-sm" aria-haspopup="dialog" @click="open">Skill 安装</button>
  <dialog ref="dialog" class="card rotation-skill-dialog" aria-labelledby="rotation-skill-title">
    <div class="card-title">
      <strong id="rotation-skill-title">本地精排 Skill</strong>
      <button type="button" class="btn btn-sm" @click="dialog?.close()">关闭</button>
    </div>
    <p>把排轴分享链接和下面的指令交给本地 Agent。精排会沿用进攻辅助设置，校验 A、E 并生成分享码。已安装旧版的用户请同时更新 Skill 和 CLI。</p>
    <textarea ref="promptBox" class="field-input" aria-label="精排指令" :value="prompt" readonly rows="5" />
    <div class="rotation-skill-actions">
      <button type="button" class="btn btn-sm btn-primary" @click="copyPrompt">复制精排指令</button>
      <a class="btn btn-sm" :href="skill" download="SKILL.md">下载 Skill</a>
      <a class="btn btn-sm" :href="cli" download="rotation-cli.cjs">下载 CLI</a>
    </div>
    <p v-if="feedback" class="muted" role="status">{{ feedback }}</p>
  </dialog>
</template>

<style scoped>
.rotation-skill-dialog { width: min(520px, calc(100vw - 32px)); margin: auto; color: var(--text-primary); }
.rotation-skill-dialog::backdrop { background-color: rgb(0 0 0 / 45%); }
.rotation-skill-dialog textarea { width: 100%; resize: vertical; }
.rotation-skill-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
</style>
