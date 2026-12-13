<script setup lang="ts">
import { computed } from 'vue'
import {
  REVELATION_ENCHANTMENT_POOLS, REVELATION_ENCHANTMENT_PROTECTION, REVELATION_RESEARCH_SLOTS, REVELATION_RESEARCH_TERMS,
  formatRevelationResearchRank, getRevelationResearchEffects, getRevelationResearchLevels, normalizeRevelationResearch,
} from '@sp-lab/engine'
import type { RevelationResearch, RevelationResearchEntry } from '@sp-lab/engine'

const props = defineProps<{ modelValue?: RevelationResearch; pools?: number[] }>()
const emit = defineEmits<{ 'update:modelValue': [research: RevelationResearch] }>()
const entries = computed(() => {
  const research = normalizeRevelationResearch(props.modelValue)
  return Array.from({ length: REVELATION_RESEARCH_SLOTS }, (_, index) => research[index] ?? null)
})
const preferredTerms = computed(() => new Set((props.pools ?? []).flatMap((id) =>
  (REVELATION_ENCHANTMENT_POOLS[id] ?? []).filter(([, weight, effective]) => effective && weight > 0)
    .map(([term]) => term),
)))
const effects = computed(() => new Map(getRevelationResearchEffects(entries.value).map((effect) => [effect.id, effect])))
const termGroups = computed(() => [
  { name: '适配池', terms: REVELATION_RESEARCH_TERMS.filter(({ id }) => preferredTerms.value.has(id)) },
  { name: '其余通用词条', terms: REVELATION_RESEARCH_TERMS.filter(({ id }) => !preferredTerms.value.has(id)) },
].filter(({ terms }) => terms.length))

function update(index: number, entry: RevelationResearchEntry | null) {
  const next = [...entries.value]
  next[index] = entry
  emit('update:modelValue', normalizeRevelationResearch(next))
}

function choose(index: number, id: string) {
  const [level] = getRevelationResearchLevels(id)
  update(index, level === undefined ? null : { id, level })
}

</script>

<template>
  <div class="research-editor">
    <span class="field-label">附记</span>
    <p v-if="preferredTerms.size" class="muted pool-help">连续 {{ REVELATION_ENCHANTMENT_PROTECTION }} 次抽到非有效词条后，下次使用适配池。</p>
    <div class="research-grid">
      <div v-for="(entry, index) in entries" :key="index" class="research-slot">
        <div class="research-row">
          <select class="field-select" :aria-label="`附记槽 ${index + 1}`" :value="entry?.id ?? ''"
            @change="choose(index, ($event.target as HTMLSelectElement).value)">
            <option value="">未选词条</option>
            <optgroup v-for="group in termGroups" :key="group.name" :label="group.name">
              <option v-for="term in group.terms" :key="term.id" :value="term.id"
                :disabled="entries.some((other, otherIndex) => otherIndex !== index && other?.id === term.id)">
                {{ term.name }}
              </option>
            </optgroup>
          </select>
          <select v-if="entry" class="field-select research-level" :aria-label="`附记槽 ${index + 1} 等级`" :value="entry.level"
            @change="update(index, { ...entry, level: Number(($event.target as HTMLSelectElement).value) })">
            <option v-for="level in getRevelationResearchLevels(entry.id)" :key="level" :value="level">
              {{ formatRevelationResearchRank(level) }}
            </option>
          </select>
        </div>
        <small v-if="entry" class="muted research-effect">{{ effects.get(entry.id)?.label }}</small>
      </div>
    </div>
  </div>
</template>

<style scoped>
.research-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 10px; }
.research-slot { min-width: 0; }
.research-row { display: flex; align-items: center; gap: 5px; }
.research-row .field-select { flex: 1; min-width: 0; }
.research-row .research-level { flex: 0 0 auto; width: auto; }
.research-effect { font-size: 11px; }
.pool-help { margin: 2px 0 6px; font-size: 11px; }
@media (max-width: 600px) {
  .research-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
