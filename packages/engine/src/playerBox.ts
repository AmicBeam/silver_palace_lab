import { CATALYSTS, CATALYST_MAP, MOTIVES, REVELATIONS, REVELATION_MAP, SUITS,
  getMaxRevelationStudyLevels, getStandardRevelation } from './equipmentCatalog'
import { GEAR_RARITIES, getGearRefinement } from './gear'
import { recordDefaultWarehouseEquipment } from './defaultWarehouseEquipment'
import { characterRecords } from './roster'
import type { OwnedRevelationItem, PlayerBoxSnapshot } from './types'

export const DEFAULT_BOX_GEAR_RARITY = 3
export const DEFAULT_BOX_GEAR_LEVEL = 60
const BOX_SCHEMA_VERSION = 4
export const DEFAULT_OPTIMIZER_TOP_K = 6

export function createBoxRevelation(id: string, rarity: number, uid: string): OwnedRevelationItem {
  const book = getStandardRevelation(id, rarity) ?? REVELATION_MAP.get(id)
  return { uid, revelationId: book?.id ?? id, studyLevels: getMaxRevelationStudyLevels(book) }
}

export function resolveOwnedRevelationAtRarity(
  item: OwnedRevelationItem,
  rarity: number | undefined,
  mode: PlayerBoxSnapshot['mode'],
): OwnedRevelationItem | undefined {
  if (rarity === undefined || REVELATION_MAP.get(item.revelationId)?.rarity === rarity) return item
  if (mode === 'exact' || item.fixedRarity) return undefined
  const variant = getStandardRevelation(item.revelationId, rarity)
  return variant && { ...item, revelationId: variant.id, studyLevels: getMaxRevelationStudyLevels(variant) }
}

export function normalizeBoxRevelations(box: PlayerBoxSnapshot): PlayerBoxSnapshot {
  const rarity = GEAR_RARITIES.find((grade) => grade === box.quickGearRarity) ?? DEFAULT_BOX_GEAR_RARITY
  const research = box.revelationResearchLevel
  const revelationResearchLevel = typeof research === 'number' && Number.isInteger(research) && research >= 0 && research <= 4
    ? research : null
  const revelations = box.revelations.flatMap((item) => {
    const book = REVELATION_MAP.get(item.revelationId)
    if (!book) return []
    const exact = box.mode === 'exact' || item.fixedRarity === true
    const variant = exact ? book : getStandardRevelation(book.id, rarity) ?? book
    return [{ ...item, revelationId: variant.id,
      studyLevels: exact ? item.studyLevels : getMaxRevelationStudyLevels(variant) }]
  })
  return { ...box, quickGearRarity: rarity, revelationResearchLevel, revelations }
}

export function getBoxCharacterLevelLimit(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(80, Math.trunc(value))) : 60
}

export function createStarterPlayerBox(detectiveId: '1001' | '1002' = '1001'): PlayerBoxSnapshot {
  const otherDetectiveId = detectiveId === '1001' ? '1002' : '1001'
  return recordDefaultWarehouseEquipment({
    id: 'box_default',
    name: '默认主号仓库',
    schemaVersion: BOX_SCHEMA_VERSION,
    importSource: 'manual',
    mode: 'quick',
    updatedAt: new Date().toISOString(),
    quickGearRarity: DEFAULT_BOX_GEAR_RARITY,
    quickGearLevel: DEFAULT_BOX_GEAR_LEVEL,
    quickGearRefinement: 0,
    revelationResearchLevel: null,
    maxCharacterLevel: getBoxCharacterLevelLimit(),
    characters: characterRecords.filter(({ id }) => id !== otherDetectiveId).map(({ id }) => ({
      characterId: id,
      level: 80,
      constellation: 0,
      skillLevel: 10,
    })),
    motives: MOTIVES.map(({ id }) => ({ uid: `m_default_${id}`, motiveId: id, refinement: 1 })),
    revelations: REVELATIONS.filter(({ level }) => level === 1)
      .map(({ id }) => createBoxRevelation(id, DEFAULT_BOX_GEAR_RARITY, `r_all_${id}`)),
    availableSuitIds: SUITS.map((s) => s.id),
    availableCatalystIds: CATALYSTS.map(({ id }) => id),
    exactGears: [],
  })
}

/** Retain inventory copies from the current revelation catalog. */
export function ensureDefaultBoxOwnership(box: PlayerBoxSnapshot): PlayerBoxSnapshot {
  const catalystIds = Array.isArray(box.availableCatalystIds)
    ? [...new Set(box.availableCatalystIds.filter((id) => CATALYST_MAP.has(id)))]
    : CATALYSTS.map(({ id }) => id)
  const previousVersion = box.schemaVersion ?? 1
  box = normalizeBoxRevelations({
    ...box, schemaVersion: BOX_SCHEMA_VERSION, availableCatalystIds: catalystIds,
    maxCharacterLevel: getBoxCharacterLevelLimit(box.maxCharacterLevel),
    quickGearRarity: box.quickGearRarity ?? DEFAULT_BOX_GEAR_RARITY,
    quickGearLevel: box.quickGearLevel ?? DEFAULT_BOX_GEAR_LEVEL,
    quickGearRefinement: getGearRefinement(box.quickGearRefinement),
  })
  if (previousVersion < BOX_SCHEMA_VERSION && box.id === 'box_default' && box.importSource === 'manual') {
    box = recordDefaultWarehouseEquipment(box)
  }
  if (previousVersion >= 2) return box
  const existingMotiveIds = new Set(box.motives.map((m) => m.motiveId))
  const missing3Stars = MOTIVES.filter((m) => m.rarity <= 3 && !existingMotiveIds.has(m.id)).map((m) => ({
    uid: `m_3s_${m.id}`,
    motiveId: m.id,
    refinement: 1,
  }))
  const existingRevIds = new Set(box.revelations.map(({ revelationId }) => REVELATION_MAP.get(revelationId)?.familyId))
  const missingRevs = REVELATIONS.filter(({ id, level }) => level === 1 && !existingRevIds.has(id))
    .map(({ id }) => createBoxRevelation(id, box.quickGearRarity ?? DEFAULT_BOX_GEAR_RARITY, `r_all_${id}`))
  const suitSet = new Set(box.availableSuitIds)
  for (const s of SUITS) suitSet.add(s.id)
  return {
    ...box,
    motives: [...box.motives, ...missing3Stars],
    revelations: [...box.revelations, ...missingRevs],
    availableSuitIds: Array.from(suitSet),
  }
}
