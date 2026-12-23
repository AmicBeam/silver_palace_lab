<script setup lang="ts">
import { getRevelationResearchLevels, getSkillLevelCap } from '@sp-lab/engine'

const skillLevel = defineModel<number>({ required: true })
const allSkillsBonus = getRevelationResearchLevels('allSkillLevels').at(-1) ?? 0
const individualSkillBonus = getRevelationResearchLevels('skillLevel').at(-1) ?? 0
const maxSkillLevel = getSkillLevelCap({ level: 80 }) + allSkillsBonus + individualSkillBonus
</script>

<template>
  <label class="skill-level">
    技能等级
    <select v-model.number="skillLevel" class="field-select">
      <option v-for="level in maxSkillLevel" :key="level" :value="level">Lv.{{ level }}</option>
    </select>
  </label>
</template>

<style scoped>
.skill-level { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
.skill-level .field-select { width: auto; }
</style>
