<script setup lang="ts">
import { computed } from 'vue'
import {
  formatGearAttribute, getCharacterGrowth, getCharacterTalentTree, getSkillLevelCap, getSkillUpgradeCost, MOTIVE_MAP,
  RELEASE_CHARACTER_MOTIVES, ACTIONS_BY_CHAR,
  type CharacterDef, type GUIDE_ROSTER, type ReleaseCharacterInfo,
} from '@sp-lab/engine'
import CatalogActionTables from './CatalogActionTables.vue'

const props = defineProps<{
  character: ReleaseCharacterInfo
  simulation?: CharacterDef
  guideStats?: (typeof GUIDE_ROSTER)[number]
}>()
const emit = defineEmits<{ openMotive: [id: string] }>()
const motiveEntry = computed(() => RELEASE_CHARACTER_MOTIVES[props.character.id])
const linkedMotive = computed(() => MOTIVE_MAP.get(motiveEntry.value?.motiveId ?? ''))
const tree = computed(() => getCharacterTalentTree(props.character.id))
const passive = computed(() => tree.value.nodes.find((node) => node.passive))
const attributeNodes = computed(() => tree.value.nodes.filter((node) => node.key))
const weapons = computed(() => {
  const resource = props.simulation?.weaponResource
  return resource ? [
    { name: resource.name, max: resource.max },
    { name: resource.secondaryName, max: resource.secondaryMax },
    { name: resource.auxiliaryName, max: resource.auxiliaryMax },
    { name: resource.reserveName, max: resource.reserveMax },
  ].filter(({ name }) => name) : []
})
const growth = getCharacterGrowth({ level: 80 })
const maxSkillLevel = getSkillLevelCap({ level: 80 })
const hasSkillTables = computed(() => Boolean(
  props.simulation && ACTIONS_BY_CHAR.get(props.simulation.id)?.length,
))
const stats = computed(() => [
  { name: '生命', value: props.guideStats?.hp ?? props.character.rawBase.hp * growth[0] },
  { name: '攻击', value: props.guideStats?.atk ?? props.character.rawBase.atk * growth[1] },
  { name: '防御', value: props.guideStats?.defense ?? props.character.rawBase.def * growth[2] },
])
const format = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const ultimateReactorGains = computed(() => [...new Set((ACTIONS_BY_CHAR.get(props.character.id) ?? [])
  .filter(({ skillType }) => skillType === 'Ultimate').map(({ reactorGain }) => reactorGain))])

const skillCategories = ['普攻', '技能', '绝技', '奇袭技']
</script>

<template>
  <article class="wiki-profile">
    <header class="wiki-profile-head">
      <img v-if="simulation?.avatarUrl" :src="simulation.avatarUrl" class="wiki-portrait" alt="" />
      <div>
        <div class="wiki-heading"><h2>{{ character.name }}</h2><span v-if="character.title" class="muted">{{ character.title }}</span></div>
        <div class="wiki-tags">
          <span class="pill" :class="`elem-${character.element}`">{{ character.element }}</span>
          <span class="pill">{{ character.profession }}</span>
          <span v-for="role in character.roleTags" :key="role" class="pill pill-accent">{{ role }}</span>
          <span>{{ character.rarity }}★</span>
        </div>
      </div>
    </header>

    <div class="wiki-columns">
      <section class="wiki-main">
        <h3>技能</h3>
        <CatalogActionTables v-if="hasSkillTables && simulation" :character="simulation" :max-skill-level="maxSkillLevel" />
        <component :is="hasSkillTables ? 'details' : 'div'" v-if="tree.skills.length || character.skills?.length"
          :class="{ 'wiki-entry wiki-skill-reference': hasSkillTables }">
          <summary v-if="hasSkillTables">{{ tree.skills.length ? '技能说明与升级费用' : '技能说明' }}</summary>
          <details v-for="skill in tree.skills" :key="skill.nodeId" class="wiki-entry">
            <summary><span class="pill">{{ skillCategories[skill.nodeId - 1] }}</span> {{ skill.name }}</summary>
            <p>{{ skill.description }}</p>
            <div class="wiki-table">
              <table class="data-table">
                <thead><tr><th>目标等级</th><th>角色突破</th><th>盎司</th></tr></thead>
                <tbody>
                  <template v-for="level in maxSkillLevel - 1" :key="level">
                    <tr v-if="getSkillUpgradeCost(character.id, skill.nodeId, level + 1)">
                      <td>Lv.{{ level + 1 }}</td>
                      <td>{{ getSkillUpgradeCost(character.id, skill.nodeId, level + 1)?.breakStage }} 阶</td>
                      <td>{{ getSkillUpgradeCost(character.id, skill.nodeId, level + 1)?.money.toLocaleString() }}</td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </details>
          <details v-for="skill in tree.skills.length ? [] : (character.skills ?? [])" :key="skill.category" class="wiki-entry">
            <summary><span class="pill">{{ skill.category }}</span> {{ skill.name }}</summary>
            <p>{{ skill.description }}</p>
          </details>
        </component>

        <h3>天赋</h3>
        <details v-if="passive?.passive" class="wiki-entry" open>
          <summary><span class="pill pill-accent">被动</span> {{ passive.passive.name }}</summary>
          <p>{{ passive.passive.description }}</p>
        </details>
        <details v-if="attributeNodes.length" class="wiki-entry">
          <summary>属性节点</summary>
          <div class="wiki-table">
            <table class="data-table">
              <thead><tr><th>节点</th><th>属性效果</th><th>解锁等级</th><th>前置</th><th>盎司</th></tr></thead>
              <tbody>
                <tr v-for="node in attributeNodes" :key="node.id">
                  <td>{{ node.id }}</td>
                  <td>{{ formatGearAttribute({ key: node.key!, value: node.value }).label }} {{ formatGearAttribute({ key: node.key!, value: node.value }).valueText }}</td>
                  <td>Lv.{{ node.requiredLevel }}</td>
                  <td>{{ node.parents.map((id) => id === passive?.id ? passive.passive?.name ?? id : id).join('、') || '—' }}</td>
                  <td>{{ format.format(node.money) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
        <details v-if="character.constellations.length" class="wiki-entry wiki-constellations">
          <summary>本性</summary>
          <p v-for="entry in character.constellations" :key="entry.level">
            <strong>{{ entry.level }} · {{ entry.name }}</strong>{{ '\n' + entry.desc }}
          </p>
        </details>
      </section>

      <aside class="wiki-facts">
        <h3>角色资料</h3>
        <h4>{{ guideStats ? 'Lv.80 六突白值' : 'Lv.80 白值' }}</h4>
        <dl>
          <div v-for="stat in stats" :key="stat.name"><dt>{{ stat.name }}</dt><dd>{{ format.format(stat.value) }}</dd></div>
          <div v-if="guideStats"><dt>击破增势</dt><dd>{{ guideStats.breakBase }} → {{ guideStats.breakMax }}</dd></div>
          <div v-if="guideStats"><dt>破势系数</dt><dd>{{ guideStats.coefficient }}%</dd></div>
        </dl>
        <h4>战斗资源</h4>
        <dl>
          <div><dt>绝技能量上限</dt><dd>{{ character.ultMax }}</dd></div>
          <div v-if="ultimateReactorGains.length"><dt>绝技回釜</dt><dd>{{ ultimateReactorGains.map((value) => format.format(value)).join(' / ') }}</dd></div>
          <div v-for="weapon in weapons" :key="weapon.name"><dt>{{ weapon.name }}上限</dt><dd>{{ weapon.max }}</dd></div>
        </dl>
        <span class="pill" :class="{ 'pill-success': simulation }">{{ simulation ? '支持排轴' : '动作待校' }}</span>
        <template v-if="linkedMotive">
          <h4>专属动机</h4>
          <button type="button" class="btn btn-sm wiki-motive" @click="emit('openMotive', linkedMotive.id)">
            <img :src="linkedMotive.iconUrl" alt="" />
            <span>{{ linkedMotive.name }}</span>
          </button>
        </template>
      </aside>
    </div>
  </article>
</template>

<style scoped>
.wiki-profile { border: 1px solid var(--border-subtle); border-radius: 12px; overflow: hidden; }
.wiki-profile-head { display: flex; align-items: center; gap: 14px; padding: 18px; background: var(--bg-subtle); }
.wiki-portrait { width: 60px; height: 60px; object-fit: cover; border-radius: 12px; }
.wiki-heading, .wiki-tags { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; }
.wiki-heading h2 { margin: 0 0 5px; }
.wiki-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, .35fr); gap: 20px; align-items: start; padding: 16px; }
.wiki-main, .wiki-table { min-width: 0; }
.wiki-table { overflow-x: auto; }
.wiki-main h3 { margin: 14px 0 8px; font-size: 15px; }
.wiki-main h3:first-child, .wiki-facts h3 { margin-top: 0; }
.wiki-entry { margin: 0 0 6px; padding: 9px 11px; border: 1px solid var(--border-subtle); border-radius: 8px; }
.wiki-entry summary { cursor: pointer; font-weight: 650; }
.wiki-entry p { white-space: pre-line; line-height: 1.6; margin: 8px 0; }
.wiki-skill-reference { margin-top: 10px; }
.wiki-skill-reference > summary { margin-bottom: 0; }
.wiki-skill-reference[open] > summary { margin-bottom: 8px; }
.wiki-constellations { margin-top: 12px; }
.wiki-facts { padding: 14px; border-radius: 10px; background: var(--bg-subtle); }
.wiki-facts h3 { font-size: 15px; }
.wiki-facts h4 { margin: 8px 0 4px; }
.wiki-facts dl { margin: 0 0 12px; }
.wiki-facts dl div { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; }
.wiki-facts dt { color: var(--text-secondary); }
.wiki-facts dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
.wiki-motive { display: inline-flex; align-items: center; gap: 7px; }
.wiki-motive img { width: 27px; height: 27px; object-fit: contain; }
@media (max-width: 760px) { .wiki-columns { grid-template-columns: 1fr; } .wiki-facts { grid-row: 1; } }
</style>
