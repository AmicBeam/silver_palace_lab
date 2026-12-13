import type { PlazaRotationItem } from './plazaAdapter'
import curated from '../../../plaza-seeds/curated.json'
import retired from '../../../plaza-seeds/retired.json'

export type PlazaPreviewItem = Pick<PlazaRotationItem,
  'id' | 'title' | 'description' | 'authorName' | 'enemyName' | 'tags' | 'dps' | 'totalSeconds'>

export const curatedRotations = (curated as PlazaRotationItem[]).filter(({ id }) => !retired.includes(id))
