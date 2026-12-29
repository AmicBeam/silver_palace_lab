<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { CHARACTER_MAP, ENEMY_MAP, alignCoaxialSwitches, computeTeamInvestmentCost, getDefaultEnemy, replayRotation } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import {
  linkedPublication, publications, publishDialog, publicationError, recordPublication, refreshPublications,
} from '../composables/plazaPublishing'
import { upload, withdraw, type Submission } from '../storage/onlinePlaza'
import { ROTATION_ROUND_TAGS } from '../storage/plazaAdapter'
import { toyRotationTitle } from '../storage/shareCode'
import { structuredToyPublishing } from '../storage/shareLocation'

type ToyWindow = Window & { toy?: { getUserProfile: () => Promise<{ nickname?: string }> } }

const store = useLabStore()
const dialog = ref<HTMLDialogElement>()
const target = publishDialog.value!
const plan = target.mode === 'publish' ? target.plan : undefined
const published = computed(() => linkedPublication(plan?.id ?? null))
const enemy = computed(() => ENEMY_MAP.get(plan?.enemyId ?? '') ?? getDefaultEnemy())
const preview = computed(() => {
  if (!plan) return
  const config = store.formulaConfig.value
  const initialSlot = plan.team.find(({ characterId }) => characterId)?.slot
  const { steps } = alignCoaxialSwitches(plan.steps, config, initialSlot)
  return replayRotation(plan.team, steps, enemy.value, config, 0, plan.rotationSettings)
})
const invCost = computed(() => computeTeamInvestmentCost(plan?.team ?? []))
const title = ref(plan?.title ?? '')
const description = ref(plan?.note ?? '')
const authorName = ref(store.authorSignature.value || published.value?.authorName || '匿名侦探')
const toyNickname = ref('')
const authorizing = ref(false)
const publicationTitle = computed(() => structuredToyPublishing && plan ? toyRotationTitle(plan.team) : title.value.trim())
const presetTags = structuredToyPublishing ? ROTATION_ROUND_TAGS :
  [...ROTATION_ROUND_TAGS, '低金推荐', '破韧爆发', '奇袭速切', '谐振振幅', '长轴稳定', '高配冲榜']
const selectedTags = ref((published.value?.tags ?? plan?.tags ?? []).filter(tag => presetTags.includes(tag)))
const submitting = ref(false)
const errorMsg = ref('')
const removing = ref<Submission | undefined>(target.mode === 'withdraw' ? target.item : undefined)
const updating = computed(() => Boolean(published.value))

onMounted(() => {
  dialog.value?.showModal()
  if (target.mode === 'manage') void refreshPublications()
})

function toggleTag(tag: string) {
  selectedTags.value = selectedTags.value.includes(tag)
    ? selectedTags.value.filter(value => value !== tag)
    : [...selectedTags.value, tag].slice(0, 5)
}

function closePublish() {
  if (submitting.value || authorizing.value) return
  dialog.value?.close()
  publishDialog.value = undefined
}

async function readToyNickname() {
  if (authorizing.value) return
  authorizing.value = true
  errorMsg.value = ''
  try {
    const profile = await (window as ToyWindow).toy?.getUserProfile()
    const nickname = profile?.nickname?.trim()
    if (!nickname || [...nickname].length > 24) throw new Error('无法取得可用的 B 站昵称')
    toyNickname.value = nickname
  } catch {
    errorMsg.value = '未取得 B 站昵称，请在哔哩哔哩 Toy 页面登录并同意授权后重试。'
  } finally {
    authorizing.value = false
  }
}

async function handlePublish() {
  if (submitting.value || !plan || !preview.value || target.mode !== 'publish') return
  if (!publicationTitle.value) { errorMsg.value = '请填写轴标题'; return }
  if (structuredToyPublishing && !toyNickname.value) { errorMsg.value = '请先授权读取 B 站昵称'; return }
  if (!plan.steps.length) { errorMsg.value = '当前时间轴为空，请先编排动作'; return }
  if (plan.rotationSettings?.mode === 'opening_cycle' && !preview.value.rotationSegments) {
    errorMsg.value = '请先在时间轴上设置有效的循环起始标记'
    return
  }
  submitting.value = true
  errorMsg.value = ''
  const fields = {
    title: publicationTitle.value,
    description: structuredToyPublishing ? '' : description.value.trim(),
    authorName: structuredToyPublishing ? toyNickname.value : authorName.value.trim() || '匿名侦探',
    tags: [...selectedTags.value],
  }
  const stats = preview.value
  const localFields = structuredToyPublishing ? {} : { title: fields.title, note: fields.description }
  const saved = { ...plan, ...localFields, tags: fields.tags, dps: stats.dps,
    totalDamage: stats.totalDamage, updatedAt: new Date().toISOString() }
  try {
    await store.savePublicationPlan(saved, !!target.workspace)
    const result = await upload({ ...saved, ...fields, totalSeconds: stats.totalSeconds }, fields, saved.id)
    recordPublication(result, false, updating.value ? '已更新广场快照' : '已上传到轴广场')
    if (target.workspace) store.activePage.value = 'plaza'
    publishDialog.value = undefined
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '上传失败，请重试'
  } finally {
    submitting.value = false
  }
}

async function remove() {
  const item = removing.value
  if (submitting.value || !item) return
  submitting.value = true
  errorMsg.value = ''
  try {
    await withdraw(item.id)
    recordPublication(item, true, '已下架，本地原轴已保留')
    publishDialog.value = undefined
  } catch (error) {
    errorMsg.value = error instanceof Error ? error.message : '下架失败，请重试'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="publish-heading" @cancel.prevent="closePublish" @click.self="closePublish">
    <div class="publish-panel">
      <div class="card-title">
        <span id="publish-heading">{{ removing ? '确认下架' : !plan ? '我的发布' : updating ? '更新广场快照' : '上传至轴广场' }}</span>
        <button type="button" class="btn btn-sm" :disabled="submitting || authorizing" @click="closePublish">关闭</button>
      </div>
      <template v-if="removing">
        <p>下架「{{ removing.title }}」？本地原轴会保留。</p>
        <div class="pub-actions">
          <button type="button" class="btn btn-sm" :disabled="submitting" @click="closePublish">取消</button>
          <button type="button" class="btn btn-danger" :disabled="submitting" @click="remove">确认下架</button>
        </div>
      </template>
      <template v-else-if="!plan">
        <div v-for="item in publications" :key="item.id" class="pub-actions">
          <strong>{{ item.title }}</strong>
          <span v-if="!item.publishedAt" class="muted">未公开</span>
          <button type="button" class="btn btn-sm btn-danger" @click="removing = item">下架</button>
        </div>
        <span class="muted">{{ publicationError || (publications.length ? '请在上传时使用的浏览器管理。清除站点数据会丢失管理凭据。' : '此浏览器还没有发布排轴') }}</span>
      </template>
      <template v-else-if="preview">

      <div class="pub-summary">
        <div class="pub-team-row">
          <div
            v-for="m in plan.team.filter((x) => x.characterId)"
            :key="m.slot"
            class="pub-char-pill"
          >
            <img :src="CHARACTER_MAP.get(m.characterId!)?.avatarUrl" class="pub-av" alt="" />
            <span>{{ CHARACTER_MAP.get(m.characterId!)?.name }}</span>
            <span class="muted">本性{{ m.constellation }}</span>
          </div>
        </div>
        <div class="pub-metrics">
          <template v-if="preview.rotationSegments">
            <span>循环轮 DPS <strong>{{ preview.rotationSegments.cycle.dps.toLocaleString() }}</strong></span>
            <span>首轮 DPS <strong>{{ preview.rotationSegments.opening.dps.toLocaleString() }}</strong></span>
          </template>
          <span v-else>期望 DPS <strong style="color: var(--accent)">{{ preview.dps.toLocaleString() }}</strong></span>
          <span>总伤 <strong>{{ preview.totalDamage.toLocaleString() }}</strong></span>
          <span>轴长 <strong>{{ preview.totalSeconds }}s</strong></span>
          <span>成本 <strong>{{ invCost.goldCost }} 金</strong>（最高本性 {{ invCost.maxConstellation }} 阶）</span>
          <span>目标 <strong>{{ enemy.name }}</strong></span>
        </div>
      </div>

      <div class="pub-form">
        <template v-if="structuredToyPublishing">
          <div><span class="field-label">排轴标题</span><strong>{{ publicationTitle }}</strong></div>
          <div>
            <span class="field-label">作者署名</span>
            <strong v-if="toyNickname">{{ toyNickname }}</strong>
            <button v-else type="button" class="btn btn-sm" :disabled="authorizing" @click="readToyNickname">
              {{ authorizing ? '正在读取昵称…' : '授权读取 B 站昵称' }}
            </button>
          </div>
        </template>
        <template v-else>
          <label>
            <span class="field-label">排轴标题 *</span>
            <input v-model="title" class="field-input" maxlength="60" aria-label="排轴标题" placeholder="填写排轴标题" />
          </label>

          <label>
            <span class="field-label">作者署名</span>
            <input v-model="authorName" class="field-input" maxlength="24" aria-label="作者署名" placeholder="匿名侦探" />
          </label>

          <label>
            <span class="field-label">简介</span>
            <textarea
              v-model="description"
              class="field-input"
              rows="3"
              maxlength="280" aria-label="简介"
              placeholder="简述开局手法、破韧时机、奇袭轮转或配装注意点..."
            />
          </label>

        </template>

        <div>
          <span class="field-label">{{ structuredToyPublishing ? '轮次标签' : '筛选标签（最多 5 个）' }}</span>
          <div class="tag-row">
            <button
              v-for="t in presetTags"
              :key="t"
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': selectedTags.includes(t) }"
              :aria-pressed="selectedTags.includes(t)"
              :disabled="!selectedTags.includes(t) && selectedTags.length >= 5"
              @click="toggleTag(t)"
            >
              {{ t }}
            </button>
          </div>
        </div>

        <div class="pub-actions">
          <span v-if="structuredToyPublishing" class="muted">确认后，系统生成的标题、B 站昵称、轮次标签、配装和动作轴将发送到 amicbeam.fun 并公开显示。</span>
          <span v-else class="muted">确认后立即公开标题、署名、简介、标签和排轴，并同步保存到本地。</span>
          <button type="button" class="btn btn-primary" :disabled="submitting || (structuredToyPublishing && !toyNickname)" @click="handlePublish">
            {{ submitting ? '正在发布…' : updating ? '确认更新' : '确认发布至轴广场' }}
          </button>
        </div>
      </div>
      </template>
      <div v-if="errorMsg" class="pub-msg pub-err" role="alert">{{ errorMsg }}</div>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(640px, 94vw);
  max-height: 92dvh;
  padding: 0;
  overflow: auto;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  color: var(--text-primary);
  background: var(--bg-surface);
}
dialog::backdrop { background: rgba(12, 17, 27, .6); }
.publish-panel { padding: 18px; overflow-wrap: anywhere; }
.card-title { display: flex; justify-content: space-between; align-items: center; }
.pub-actions .muted { flex: 1; font-size: 12px; line-height: 1.5; }
.pub-actions button { flex: none; }
.pub-form .field-input { width: 100%; }
.publish-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pub-summary {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pub-team-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pub-char-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
}
.pub-av {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  object-fit: cover;
}
.pub-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
.pub-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pub-msg {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
}
.pub-err {
  background: rgba(209, 59, 59, 0.1);
  color: var(--danger);
}
.pub-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}
</style>
