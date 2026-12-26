export const rowIdentity = {
  outfits: ['character'], relationships: ['from','to'], stats: ['label'], personaStats: ['label'],
  npcs: ['name'], secrets: ['holder','topic'], plots: ['title'], motives: ['who','wants'],
} as const
export type RowSection = keyof typeof rowIdentity

export type Dict = Record<string, unknown>
export const obj = (v: unknown): Dict => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Dict : {}
export const text = (v: unknown, fallback = '') => typeof v === 'string' ? v.trim().slice(0, 4000) : typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? String(v) : fallback
export const slug = (v: unknown) => text(v).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 100)
export const identityLabel = (section: RowSection, row: Dict) => rowIdentity[section].map(k=>text(row[k])).join(' · ')
export const identity = (section: RowSection) => (row: Dict) => {
  const keys = rowIdentity[section]
  return keys.every(k=>text(row[k])) ? slug(keys.map(k=>text(row[k])).join('-')) : ''
}
