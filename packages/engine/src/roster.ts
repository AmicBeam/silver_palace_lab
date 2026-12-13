import charactersRaw from './data/characters.json'
import newCharactersRaw from './data/release-new-character-stats.json'
import characterBanners from './data/characterBanners.json'
import limitedCharacterReleaseOrder from './data/limitedCharacterReleaseOrder.json'
import releaseRoster from './data/release-roster.json'
import type { CharacterDef, ElementType } from './types'

export interface ReleaseCharacterInfo {
  id: string
  name: string
  title: string
  skills?: { category: string; name: string; description: string }[]
  rarity: number
  element: ElementType
  profession: CharacterDef['profession']
  rawBase: CharacterDef['rawBase']
  baseCombatStats: Omit<CharacterDef['statsLv80'], 'hp' | 'atk' | 'def'>
  roleTags: Exclude<CharacterDef['roleTag'], ''>[]
  ultMax: number
  constellations: CharacterDef['constellations']
}

export const RELEASE_ROSTER = releaseRoster as unknown as ReleaseCharacterInfo[]
const bannersByCharacter = characterBanners as Record<string, CharacterDef['banner']>
const limitedReleaseRank = new Map((limitedCharacterReleaseOrder as string[]).map((id, index) => [id, index]))

function rosterGroup(id: string): number {
  if (id === '1001') return 0
  if (id === '1002') return 1
  const banner = bannersByCharacter[id]
  return banner === 'limited' || (!banner && limitedReleaseRank.has(id)) ? 2 : 3
}

export const ORDERED_RELEASE_ROSTER = [...RELEASE_ROSTER].sort((a, b) => {
  const group = rosterGroup(a.id)
  return group - rosterGroup(b.id) || (group === 2
    ? (limitedReleaseRank.get(a.id) ?? -1) - (limitedReleaseRank.get(b.id) ?? -1)
    : b.rarity - a.rarity)
})

type CharacterRecord = Pick<CharacterDef, 'id' | 'numericId' | 'code' | 'avatarUrl' | 'skillIcons' | 'weaponResource'>
  & Partial<Pick<CharacterDef, 'elementIconUrl' | 'professionIconUrl'>>
export const characterRecords = [
  ...charactersRaw as unknown as CharacterRecord[],
  ...newCharactersRaw as unknown as CharacterRecord[],
]

const characterRecordsById = new Map(characterRecords.map((character) => [character.id, character]))

export const warehouseCharacters = ORDERED_RELEASE_ROSTER.flatMap(({ id, name, element, profession, roleTags }) => {
  const character = characterRecordsById.get(id)
  return character ? [{ id, name, element, profession, roleTag: roleTags[0], avatarUrl: character.avatarUrl }] : []
})
