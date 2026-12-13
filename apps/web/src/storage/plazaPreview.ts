import type { PlazaRotationItem } from './plazaAdapter'
import curated from '../../../plaza-seeds/curated.json'
import retired from '../../../plaza-seeds/retired.json'

export type PlazaPreviewItem = Pick<PlazaRotationItem,
  'id' | 'title' | 'description' | 'authorName' | 'enemyName' | 'tags' | 'dps' | 'totalSeconds'>

// JSON imports widen fixed-length study tuples and timeBasis. The plaza tests replay the catalog.
export const curatedRotations = (curated as unknown as PlazaRotationItem[]).filter(({ id }) => !retired.includes(id))
