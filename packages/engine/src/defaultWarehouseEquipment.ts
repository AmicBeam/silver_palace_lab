import type { OwnedRevelationItem, PlayerBoxSnapshot, WarehouseLoadoutMember } from './types'

const revelations: OwnedRevelationItem[] = [
  { uid: 'owned_72500009_1', revelationId: '72500009', studyLevels: [5, 5, 5], fixedRarity: true,
    research: [{ id: 'atkPct', level: 0 }, { id: 'allSkillLevels', level: 1 }, { id: 'critRate', level: 0 }, { id: 'ampRate', level: 1 }] },
  { uid: 'owned_72500011_1', revelationId: '72500011', studyLevels: [5, 0, 0], fixedRarity: true,
    research: [{ id: 'critRate', level: 0 }, { id: 'ampRate', level: 0 }, { id: 'atkPct', level: 0 }, { id: 'flatAtk', level: 0 }] },
  { uid: 'owned_72500011_2', revelationId: '72500011', studyLevels: [5, 0, 0], fixedRarity: true,
    research: [{ id: 'stunDmgBonus', level: 0 }, { id: 'atkPct', level: 0 }, { id: 'chargeDmg', level: 0 }, { id: 'skillDmg', level: 0 }] },
  { uid: 'owned_72500011_3', revelationId: '72500011', studyLevels: [5, 5, 5], fixedRarity: true,
    research: [{ id: 'skillDmg', level: 0 }, { id: 'flatAtk', level: 0 }, { id: 'critRate', level: 0 }, { id: 'atkPct', level: 0 }] },
]

const previousLoadout: WarehouseLoadoutMember[] = [
  { characterId: '1001', motiveId: '12051001', suitId: '10', revelationUid: 'owned_72500009_1',
    catalystIds: ['21501028', '21501029', '21501030'] },
  { characterId: '1505', motiveId: '12056001', suitId: '15', revelationUid: 'owned_72500011_1', catalystIds: [] },
  { characterId: '1009', motiveId: '12045001', suitId: '15', revelationUid: 'owned_72500011_2', catalystIds: [] },
  { characterId: '1003', motiveId: '12042005', suitId: '15', revelationUid: 'owned_72500011_3',
    catalystIds: ['21501037', '21501025', '21501026'] },
]

const loadout = previousLoadout.map((member): WarehouseLoadoutMember => {
  if (member.characterId === '1001') return { ...member, suitId: '7', catalystIds: ['21501028', '21501029', '21501023'] }
  if (member.characterId === '1009') return { ...member, motiveId: '12055003' }
  if (member.characterId === '1003') return { ...member, catalystIds: ['21501037', '21501030', '21501025'] }
  return member
})

export function getWarehouseLoadoutPresets(box: PlayerBoxSnapshot): WarehouseLoadoutMember[][] {
  if (!Array.isArray(box.loadoutPresets)) return []
  return box.loadoutPresets.flatMap((preset) => {
    const isPrevious = Array.isArray(preset) && preset.length === previousLoadout.length && previousLoadout.every((member, index) => {
      const saved = preset[index]
      return saved?.characterId === member.characterId && saved.motiveId === member.motiveId && saved.suitId === member.suitId &&
        saved.revelationUid === member.revelationUid && Array.isArray(saved.catalystIds) &&
        saved.catalystIds.length === member.catalystIds.length && member.catalystIds.every((id, index) => saved.catalystIds[index] === id)
    })
    return isPrevious ? [loadout, preset] : [preset]
  })
}

export function recordDefaultWarehouseEquipment(box: PlayerBoxSnapshot): PlayerBoxSnapshot {
  const recordedRevelations = new Set(box.revelations.map(({ uid }) => uid))
  const recordedMotives = new Set(box.motives.map(({ motiveId }) => motiveId))
  const presets = Array.isArray(box.loadoutPresets) ? box.loadoutPresets : []
  const hasPreset = presets.some((preset) => Array.isArray(preset) && preset.length === loadout.length &&
    preset.every((member, index) => member?.revelationUid === loadout[index].revelationUid))
  return {
    ...box,
    revelations: [...box.revelations, ...revelations.filter(({ uid }) => !recordedRevelations.has(uid))
      .map((item): OwnedRevelationItem => ({
        ...item, studyLevels: [...item.studyLevels], research: item.research?.map((entry) => entry && { ...entry }),
      }))],
    motives: [...box.motives, ...loadout.filter(({ motiveId }) => !recordedMotives.has(motiveId))
      .map(({ motiveId }) => ({ uid: `m_default_${motiveId}`, motiveId, refinement: 1 }))],
    availableSuitIds: [...new Set([...box.availableSuitIds, ...loadout.map(({ suitId }) => suitId)])],
    availableCatalystIds: [...new Set([...(box.availableCatalystIds ?? []), ...loadout.flatMap(({ catalystIds }) => catalystIds)])],
    loadoutPresets: hasPreset ? presets : [...presets, loadout.map((member) => ({ ...member, catalystIds: [...member.catalystIds] }))],
  }
}
