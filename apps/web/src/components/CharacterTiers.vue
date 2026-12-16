<script setup lang="ts">
import { computed, ref } from 'vue'
import { rankedCharacters, readChanges, roles, tiers, type Changes, type Tier } from '../data/characterTiers'
import meta from '../../../../packages/engine/src/data/meta.json'

const storageKey = 'sp-lab-personal-tiers-v1'
const changes = ref<Changes>({})
const notice = ref('')
try {
  changes.value = readChanges(localStorage.getItem(storageKey))
} catch {
  notice.value = '浏览器存储不可用，调整仅在本页有效。'
}

const personal = computed(() => Object.keys(changes.value).length > 0)
const rows = computed(() => {
  const list = rankedCharacters.map(c => ({ ...c, ...changes.value[c.id] }))
  return tiers.map(tier => ({
    tier,
    cells: roles.map(role => list.filter(c => c.role === role && c.tier === tier)),
  }))
})
const roleIcons = {
  输出: 'M3 21 9 15 M5 12 12 19 M8 13 17 4 21 3 20 7 11 16',
  压制: 'M13 2 5 12h6l-1 10 9-12h-7z M3 5v3 M21 16v3',
  支援: 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z M19 2v5 M16.5 4.5h5',
  生存: 'M12 2 21 6Q21 18 12 22Q3 18 3 6Z M12 8v8 M8 12h8',
}
const dialog = ref<HTMLDialogElement>()
const selected = ref(rankedCharacters[0])
const tier = ref<Tier>('T0')
const ceiling = ref(false)

function edit(id: string) {
  const character = rankedCharacters.find(c => c.id === id)!
  selected.value = character
  tier.value = changes.value[id]?.tier ?? character.tier
  ceiling.value = changes.value[id]?.ceiling ?? character.ceiling
  dialog.value?.showModal()
}

function persist(next: Changes) {
  changes.value = next
  notice.value = ''
  try {
    if (personal.value) localStorage.setItem(storageKey, JSON.stringify(next))
    else localStorage.removeItem(storageKey)
  } catch {
    notice.value = '浏览器存储不可用，调整仅在本页有效。'
  }
}

function apply() {
  const c = selected.value
  const next = { ...changes.value }
  if (tier.value === c.tier && ceiling.value === c.ceiling) delete next[c.id]
  else next[c.id] = { tier: tier.value, ceiling: ceiling.value }
  persist(next)
  dialog.value?.close()
}

function reset() {
  if (window.confirm('清除本机调档和角标，恢复参考榜？')) persist({})
}

const board = ref<HTMLElement>()
const exporting = ref(false)
async function saveImage() {
  const target = board.value
  if (!target || exporting.value) return
  exporting.value = true
  try {
    const { toPng } = await import('html-to-image')
    await Promise.all(Array.from(target.querySelectorAll('img'), image => image.decode()))
    const anchor = document.createElement('a')
    anchor.download = '白银之城角色强度榜-' + (personal.value ? '个人榜' : '参考榜') + '.png'
    anchor.href = await toPng(target, { pixelRatio: Math.min(3, Math.max(2, 1800 / target.clientWidth)), skipFonts: true })
    anchor.click()
  } catch {
    notice.value = '榜图生成失败，请刷新后重试。'
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="tiers-page">
    <div class="actions">
      <span>点头像查看简评、调整档位或标记「上限」。修改仅保存在本机。</span>
      <button v-if="personal" type="button" class="btn btn-sm" @click="reset">恢复参考榜</button>
      <button type="button" class="btn btn-primary" :disabled="exporting" @click="saveImage">{{ exporting ? '生成中…' : '保存榜图' }}</button>
    </div>
    <p v-if="notice" role="status">{{ notice }}</p>
    <section ref="board" class="board" aria-labelledby="tier-heading">
      <header>
        <svg viewBox="0 0 80 80" class="crest" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="40" cy="40" r="31" /><circle cx="40" cy="40" r="27" stroke-dasharray="1 3.24"/>
          <path d="M40 1 50 30 79 40 50 50 40 79 30 50 1 40 30 30Z M14 14 40 25 66 14 55 40 66 66 40 55 14 66 25 40Z"/>
          <path fill="currentColor" d="M40 13 45 35 60 40 45 45 40 67 35 45 20 40 35 35Z"/>
        </svg>
        <div class="title">
          <div class="kicker">SILVER PALACE</div>
          <h1 id="tier-heading">白银之城<span>角色强度榜</span></h1>
        </div>
        <div class="edition">
          <strong>{{ personal ? '个人榜' : '开服参考榜' }}</strong>
          <div>版本 {{ meta.gameVersion }}</div>
        </div>
      </header>
      <table aria-labelledby="tier-heading">
        <thead>
          <tr>
            <th scope="col">梯度</th>
            <th v-for="role in roles" :key="role" scope="col">
              <div class="role">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
                  <path :d="roleIcons[role]" />
                </svg>{{ role }}
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.tier" :class="row.tier">
            <th scope="row"><span>{{ row.tier }}</span></th>
            <td v-for="(cell, index) in row.cells" :key="roles[index]">
              <div v-if="cell.length" class="portraits">
                <button v-for="c in cell" :key="c.id" type="button" class="portrait"
                  :title="c.element + ' · ' + c.roleTag" aria-haspopup="dialog" @click="edit(c.id)">
                  <img :src="c.avatarUrl" alt="" />
                  <span v-if="c.ceiling" class="ceiling">上限</span>
                  <span class="name">{{ c.name }}</span>
                </button>
              </div>
              <span v-else class="empty">—</span>
            </td>
          </tr>
        </tbody>
      </table>
      <footer>
        <span>按定位比较 · 同档不分先后 · 男女侦探合并</span>
        <span>白银之城排轴实验室</span>
      </footer>
    </section>
    <details>
      <summary>评级说明与参考资料</summary>
      <p>按开服常规配队评估。输出看持续伤害和爆发，压制看破势效率与出手时间，支援看增益与队伍适配，生存看保护能力和额外贡献。评级综合公开攻略和站内图鉴，由编辑判断，未按模拟 DPS 排序。</p>
      <p>T0 优先培养，T1 表现稳定，T2 适合特定阵容，T3 适用场景较少。「上限」表示在特定配队、投入或操作下有更高表现，独立于常规评级。</p>
      <p>参考了 <a href="https://gachaowl.com/zh/games/silver-palace/tier-list/" target="_blank" rel="noopener noreferrer">GachaOwl</a> 与
        <a href="https://www.ldplayer.tw/blog/silver-palace-tier-list.html" target="_blank" rel="noopener noreferrer">雷电模拟器开服攻略</a>，定位以站内公测图鉴为准。</p>
    </details>
    <dialog ref="dialog" aria-labelledby="character-title">
      <form @submit.prevent="apply">
        <div class="profile">
          <img :src="selected.avatarUrl" alt="" />
          <div><h2 id="character-title">{{ selected.name }}</h2>{{ selected.element }} · {{ selected.roleTag }} · 参考 {{ selected.tier }}</div>
        </div>
        <p>{{ selected.note }}</p>
        <div class="choices" role="group" aria-label="个人档位">
          <button v-for="item in tiers" :key="item" class="btn" type="button" :aria-pressed="item === tier"
            :class="{ 'btn-primary': item === tier }" @click="tier = item">{{ item }}</button>
        </div>
        <label><input v-model="ceiling" type="checkbox" /> 在头像右上角标记「上限」</label>
        <div class="actions">
          <button type="button" class="btn" @click="dialog?.close()">取消</button>
          <button class="btn btn-primary" type="submit">应用到个人榜</button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.tiers-page { max-width: 1080px; margin: 0 auto; }
.actions, .profile, .choices { display: flex; align-items: center; gap: 10px; }
.actions { justify-content: flex-end; margin-bottom: 12px; }
.actions > span { flex: 1; color: var(--text-secondary); font-size: 13px; }
.board {
  --gold-ink: #efcf91;
  --line: #ffffff20;
  --portrait: clamp(60px, 8vw, 92px);
  --serif: 'Songti SC', 'Noto Serif CJK SC', SimSun, serif;
  padding: 0 22px;
  color: #f9f5e9;
  background: radial-gradient(ellipse at 72% 0%, #284451, transparent 52%), #101c2b;
  box-shadow: inset 0 0 0 5px #101c2b, inset 0 0 0 6px #b29b6c;
  border-radius: 8px;
}
header, footer { display: flex; align-items: center; }
header { gap: 16px; padding: 20px 8px 16px; }
.crest { width: 64px; color: var(--gold-ink); }
.title { flex: 1; }
.kicker { color: var(--gold-ink); font: 600 11px/1.4 Georgia, serif; letter-spacing: .34em; }
h1 { margin: 0; font: 700 30px/1.45 var(--serif); letter-spacing: .08em; }
h1 span { margin-left: .6em; padding-left: .6em; border-left: 1px solid #caaa6b99; }
.edition { font-size: 12px; color: #c1cfdd; text-align: right; }
.edition strong { color: var(--gold-ink); font: 700 18px/1.8 var(--serif); letter-spacing: .12em; }
table { border-spacing: 0; border-collapse: collapse; width: 100%; table-layout: fixed; text-align: center; }
th, td { padding: 0; border: 1px solid var(--line); }
thead th { padding: 9px 0; background: #0a1526ad; color: var(--gold-ink); }
thead th:first-child { width: 11%; letter-spacing: .12em; }
.role { display: flex; justify-content: center; align-items: center; gap: 10px; font: 700 19px/1.5 var(--serif); letter-spacing: .16em; }
.role svg { width: 22px; }
.T0 { --tint: #ffce83; }
.T1 { --tint: #86e0d7; }
.T2 { --tint: #99c5ff; }
.T3 { --tint: #c5b5ee; }
tbody tr { background: linear-gradient(90deg, color-mix(in srgb, var(--tint) 9%, transparent), #ffffff02); }
tbody th { background: color-mix(in srgb, var(--tint) 11%, transparent); color: var(--tint); }
tbody th span { font: italic 700 clamp(26px, 4vw, 45px)/1.1 Georgia, serif; }
td { padding: 12px 3px 10px; }
.empty { font-size: 20px; color: #ffffff45; }
.portraits { display: flex; align-items: center; flex-wrap: wrap; justify-content: center; gap: 12px; }
.portrait {
  width: var(--portrait);
  position: relative;
  padding: 0;
  background: #0c1624;
  border: 1px solid color-mix(in srgb, var(--tint) 65%, #172536);
  border-radius: 10px 2px;
  box-shadow: 0 3px 8px #030b1659;
  cursor: pointer;
  color: #fff;
}
.portrait:focus-visible, .portrait:hover { outline: 2px solid var(--tint); outline-offset: 2px; }
.portrait img { display: block; width: 100%; aspect-ratio: 1.12; object-fit: cover; border-radius: 9px 1px 0 0; }
.name { display: block; font-size: clamp(11px, 1.3vw, 14px); font-weight: 600; line-height: 1.8; white-space: nowrap; }
.ceiling {
  position: absolute;
  top: -8px;
  right: -3px;
  padding: 0 5px;
  background: #ffe2a3;
  color: #412411;
  box-shadow: 0 1px 3px #0008;
  border: 1px solid #fff1bc;
  border-radius: 5px 1px;
  font-size: 12px;
  font-weight: 800;
  line-height: 1.4;
}
footer { justify-content: space-between; padding: 12px 4px 16px; color: #c4d1dd; font-size: 13px; }
footer span:last-child { color: var(--gold-ink); letter-spacing: .1em; }
details { color: var(--text-secondary); margin: 12px 0; font-size: 13px; }
summary, label { cursor: pointer; }
a { color: var(--accent); }
dialog { width: min(380px, 94%); padding: 20px; background: var(--bg-surface); border: 1px solid var(--border-strong); border-radius: 12px; color: var(--text-primary); }
dialog::backdrop { background: #040b1c99; }
.profile img { width: 62px; border-radius: 8px; }
h2 { margin: 0 0 4px; font-size: 19px; }
dialog p { color: var(--text-secondary); }
.choices .btn { flex: 1; }
label { display: flex; align-items: center; gap: 5px; margin: 16px 0; }
dialog .actions { margin: 0; }
@media (max-width: 760px) {
  .tiers-page { margin: 0 -12px; }
  .board { padding: 0 10px; --portrait: clamp(61px, 15vw, 68px); }
  header { padding: 16px 3px 10px; gap: 6px; }
  .crest { width: 36px; }
  h1 { font-size: clamp(15px, 4vw, 24px); letter-spacing: .02em; }
  h1 span { margin-left: .35em; padding-left: .35em; }
  .kicker { font-size: 9px; }
  .edition { font-size: 10px; }
  .edition strong { font-size: 12px; }
  .role { font-size: 15px; gap: 4px; letter-spacing: .04em; }
  .role svg { width: 16px; }
  thead th:first-child { font-size: 11px; letter-spacing: 0; }
  tbody th span { font-size: 21px; }
  .portraits { gap: 10px 6px; }
  td { padding: 10px 1px 6px; }
  .ceiling { font-size: 10px; padding: 0 3px; }
  footer { gap: 3px; padding: 9px 0 12px; flex-wrap: wrap; font-size: 10px; }
  .actions { flex-wrap: wrap; gap: 6px; }
  .actions > span { font-size: 12px; min-width: 140px; }
  .name { font-size: 11px; }
}
@media (max-width: 370px) {
  .crest, .role svg { display: none; }
  .board { --portrait: 55px; }
  .name { font-size: 10px; }
  tbody th span { font-size: 18px; }
}
</style>
