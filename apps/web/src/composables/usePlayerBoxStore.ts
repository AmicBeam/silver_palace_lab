import { computed, reactive, ref } from 'vue'
import type { FormulaConfig, PlayerBoxSnapshot, RotationSearchMode, RotationSearchPolicy } from '@sp-lab/engine'
import { createDefaultFormulaConfig } from '../../../../packages/engine/src/equipmentCatalog'
import { createStarterPlayerBox, DEFAULT_OPTIMIZER_TOP_K, ensureDefaultBoxOwnership } from '../../../../packages/engine/src/playerBox'
import { storage } from '../storage/storageAdapter'

function readDetectiveGender() {
  try {
    return localStorage.getItem('sp-lab-detective-gender') === 'male' ? 'male' : 'female'
  } catch {
    return 'female'
  }
}

const detectiveGender = ref<'male' | 'female'>(readDetectiveGender())
const hiddenDetectiveId = computed(() => detectiveGender.value === 'male' ? '1001' : '1002')
const formulaConfig = ref<FormulaConfig>(createDefaultFormulaConfig())
const boxes = ref<PlayerBoxSnapshot[]>([createStarterPlayerBox(detectiveGender.value === 'male' ? '1002' : '1001')])
const activeBoxId = ref('box_default')
const activeBox = computed(() => boxes.value.find(({ id }) => id === activeBoxId.value) ?? boxes.value[0])
const optimizerRunning = ref(false)
const optimizerOptions = reactive({
  lockedCharacterIds: [] as string[],
  bannedCharacterIds: [] as string[],
  disallowDuplicateMotives: true,
  twoTeams: false,
  requireSurvivalSlot: true,
  rotationPolicy: 'standard' as RotationSearchPolicy,
  searchMode: 'deep' as RotationSearchMode,
  holdResourcesForStun: false,
  allowComboResumes: false,
  topK: DEFAULT_OPTIMIZER_TOP_K,
})

let initialization: Promise<void> | undefined

async function loadPlayerBoxes() {
  const [loadedBoxes, loadedConfig] = await Promise.all([storage.loadBoxes(), storage.loadFormulaConfig()])
  if (loadedConfig) {
    const defaults = createDefaultFormulaConfig()
    formulaConfig.value = {
      ...defaults,
      ...loadedConfig,
      offFieldUltShareRatio: defaults.offFieldUltShareRatio,
      includeHitstopInDuration: true,
      initialReactorEnergy: 0,
    }
  }

  if (!loadedBoxes.length) {
    await storage.saveBox(activeBox.value).catch(() => undefined)
    return
  }
  boxes.value = loadedBoxes.map(ensureDefaultBoxOwnership)
  activeBoxId.value = boxes.value[0].id
  for (const [index, box] of boxes.value.entries()) {
    if ((loadedBoxes[index].schemaVersion ?? 1) < (box.schemaVersion ?? 1)) {
      await storage.saveBox(box).catch(() => undefined)
    }
  }
  if (detectiveGender.value === 'male') await migrateBoxesDetective('1001', '1002').catch(() => undefined)
}

function initializePlayerBoxes() {
  return initialization ??= loadPlayerBoxes()
}

async function migrateBoxesDetective(oldId: string, newId: string) {
  for (const box of boxes.value) {
    if (!box.characters.some(({ characterId }) => characterId === oldId)) continue
    if (box.characters.some(({ characterId }) => characterId === newId)) {
      box.characters = box.characters.filter(({ characterId }) => characterId !== oldId)
    } else {
      for (const character of box.characters) {
        if (character.characterId === oldId) character.characterId = newId
      }
    }
    await storage.saveBox(box)
  }
}

async function persistActiveBox() {
  const box = activeBox.value
  box.updatedAt = new Date().toISOString()
  await storage.saveBox(box)
}

export function usePlayerBoxStore() {
  return {
    activeBox, activeBoxId, boxes, detectiveGender, hiddenDetectiveId, formulaConfig, optimizerOptions, optimizerRunning,
    initializePlayerBoxes, migrateBoxesDetective, persistActiveBox,
  }
}
