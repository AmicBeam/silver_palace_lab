<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

export interface AssetPickerOption {
  value: string | null
  label: string
  selectedLabel?: string
  sublabel?: string
  iconUrl?: string
  badgeIcons?: string[]
  rarity?: number
  tag?: string
  tagClass?: string
  meta?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string | null
    options: AssetPickerOption[]
    placeholder?: string
    searchable?: boolean
    columns?: 1 | 2
    multilineSublabel?: boolean
    hideSelectedSublabel?: boolean
    hideEmptyIcon?: boolean
  }>(),
  {
    placeholder: '请选择',
    searchable: true,
    columns: 1,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', val: string | null): void
}>()

const open = ref(false)
const query = ref('')
const rootRef = ref<HTMLElement | null>(null)

const selectedOption = computed(() => props.options.find((o) => o.value === props.modelValue) ?? null)
const selectedSublabel = computed(() => props.hideSelectedSublabel ? undefined : selectedOption.value?.sublabel)

const filteredOptions = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.options
  return props.options.filter(
    (o) =>
      o.label.toLowerCase().includes(q) ||
      (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
      (o.tag && o.tag.toLowerCase().includes(q)) ||
      (o.meta && o.meta.toLowerCase().includes(q)),
  )
})

function openPicker() {
  query.value = ''
  open.value = true
}

defineExpose({ openPicker })

function toggle() {
  if (open.value) {
    open.value = false
  } else {
    openPicker()
  }
}

function select(opt: AssetPickerOption) {
  emit('update:modelValue', opt.value)
  open.value = false
}

function onDocClick(ev: MouseEvent) {
  if (!open.value) return
  if (rootRef.value && !rootRef.value.contains(ev.target as Node)) {
    open.value = false
  }
}

function onDocKey(ev: KeyboardEvent) {
  if (open.value && ev.key === 'Escape') {
    open.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocClick)
  document.addEventListener('keydown', onDocKey)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocClick)
  document.removeEventListener('keydown', onDocKey)
})
</script>

<template>
  <div ref="rootRef" class="ap-root">
    <button
      type="button"
      class="ap-trigger"
      :class="[selectedOption?.rarity ? `ap-r${selectedOption.rarity}` : '', { open }]"
      @click="toggle"
    >
      <div v-if="selectedOption?.iconUrl || !hideEmptyIcon" class="ap-thumb-wrap">
        <img v-if="selectedOption?.iconUrl" :src="selectedOption.iconUrl" class="ap-thumb" alt="" />
        <span v-else class="ap-thumb-empty">—</span>
      </div>
      <div class="ap-trigger-text">
        <div class="ap-trigger-main">
          <strong>{{ selectedOption?.selectedLabel || selectedOption?.label || placeholder }}</strong>
          <span v-if="selectedOption?.rarity" class="ap-stars">{{ '★'.repeat(selectedOption.rarity) }}</span>
        </div>
        <div v-if="selectedSublabel || selectedOption?.tag" class="ap-trigger-sub">
          <img
            v-for="(bi, i) in selectedOption?.badgeIcons || []"
            :key="i"
            :src="bi"
            class="ap-mini-icon"
            alt=""
          />
          <span v-if="selectedOption?.tag" class="pill" :class="selectedOption.tagClass">
            {{ selectedOption.tag }}
          </span>
          <span
            v-if="selectedSublabel"
            class="muted"
            :class="multilineSublabel ? 'ap-sublabel-lines' : 'ap-ellipsis'"
            :title="multilineSublabel ? selectedSublabel : undefined"
          >{{ selectedSublabel }}</span>
        </div>
      </div>
      <span class="ap-caret">▾</span>
    </button>

    <div v-if="open" class="ap-popover">
      <div v-if="searchable && options.length > 5" class="ap-search-bar">
        <input
          v-model="query"
          type="text"
          class="field-input ap-search-input"
          placeholder="搜索名称 / 属性 / 词条..."
          @keydown.stop
        />
      </div>
      <div class="ap-list" :class="{ 'ap-grid-2': columns === 2 }">
        <button
          v-for="opt in filteredOptions"
          :key="String(opt.value)"
          type="button"
          class="ap-item"
          :class="[
            opt.rarity ? `ap-r${opt.rarity}` : '',
            { selected: opt.value === modelValue },
          ]"
          @click="select(opt)"
        >
          <div v-if="opt.iconUrl || !hideEmptyIcon" class="ap-thumb-wrap ap-thumb-md">
            <img v-if="opt.iconUrl" :src="opt.iconUrl" class="ap-thumb" alt="" loading="lazy" />
            <span v-else class="ap-thumb-empty">无</span>
          </div>
          <div class="ap-item-body">
            <div class="ap-item-head">
              <strong class="ap-ellipsis">{{ opt.label }}</strong>
              <span v-if="opt.rarity" class="ap-stars">{{ '★'.repeat(opt.rarity) }}</span>
            </div>
            <div class="ap-item-sub">
              <img
                v-for="(bi, i) in opt.badgeIcons || []"
                :key="i"
                :src="bi"
                class="ap-mini-icon"
                alt=""
              />
              <span v-if="opt.tag" class="pill" :class="opt.tagClass">{{ opt.tag }}</span>
              <span
                v-if="opt.sublabel"
                class="muted"
                :class="multilineSublabel ? 'ap-sublabel-lines' : 'ap-ellipsis'"
                :title="multilineSublabel ? opt.sublabel : undefined"
              >{{ opt.sublabel }}</span>
            </div>
            <div v-if="opt.meta" class="ap-item-meta muted ap-ellipsis">{{ opt.meta }}</div>
          </div>
        </button>
        <div v-if="!filteredOptions.length" class="ap-empty muted">无匹配项</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ap-root {
  position: relative;
  width: 100%;
}
.ap-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}
.ap-trigger:hover,
.ap-trigger.open {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.ap-trigger.ap-r5 {
  border-left: 3px solid #d97706;
}
.ap-trigger.ap-r4 {
  border-left: 3px solid #7c3aed;
}
.ap-trigger.ap-r3 {
  border-left: 3px solid #2563eb;
}
.ap-thumb-wrap {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  overflow: hidden;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ap-thumb-md {
  width: 42px;
  height: 42px;
}
.ap-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ap-thumb-empty {
  font-size: 12px;
  color: var(--text-muted);
}
.ap-trigger-text,
.ap-item-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ap-trigger-main,
.ap-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 13px;
}
.ap-trigger-sub,
.ap-item-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  min-width: 0;
}
.ap-item-meta {
  font-size: 11px;
}
.ap-mini-icon {
  width: 16px;
  height: 16px;
  object-fit: contain;
  flex-shrink: 0;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.72);
  padding: 1px;
}
.ap-stars {
  font-size: 10px;
  letter-spacing: -1px;
  color: #d97706;
  flex-shrink: 0;
}
.ap-caret {
  font-size: 12px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.ap-ellipsis {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ap-sublabel-lines {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.ap-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  min-width: 280px;
  z-index: 60;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.22);
  padding: 8px;
}
.ap-search-bar {
  margin-bottom: 6px;
}
.ap-search-input {
  width: 100%;
  font-size: 12px;
  padding: 6px 8px;
}
.ap-list {
  max-height: 310px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ap-list.ap-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.ap-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 8px;
  border-radius: 9px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.ap-item:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.ap-item.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.ap-item.ap-r5 .ap-thumb-wrap {
  border-color: #d97706;
  background: linear-gradient(135deg, rgba(217, 119, 6, 0.22), rgba(245, 158, 11, 0.08));
}
.ap-item.ap-r4 .ap-thumb-wrap {
  border-color: #7c3aed;
  background: linear-gradient(135deg, rgba(124, 58, 237, 0.2), rgba(139, 92, 246, 0.06));
}
.ap-item.ap-r3 .ap-thumb-wrap {
  border-color: #2563eb;
  background: linear-gradient(135deg, rgba(37, 99, 235, 0.18), rgba(59, 130, 246, 0.06));
}
.ap-empty {
  text-align: center;
  padding: 16px;
  font-size: 12px;
}
</style>
