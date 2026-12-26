/** Journal-only metadata. Do not send these rules to either model. */
import type { TrackerState } from './shared'

export const rowIdentity = {
  outfits: ['character'], relationships: ['from','to'], stats: ['label'], personaStats: ['label'],
  npcs: ['name'], secrets: ['holder','topic'], plots: ['title'], motives: ['who','wants'],
} as const
export type RowSection = keyof typeof rowIdentity
export type CorrectionSection = RowSection | 'scene' | 'weather'
export const isScenePart = (section: CorrectionSection): section is 'scene'|'weather' => section === 'scene' || section === 'weather'
export const isSection = (s: unknown): s is CorrectionSection => typeof s === 'string' && (s === 'scene' || s === 'weather' || Object.hasOwn(rowIdentity,s))
export interface CorrectionRule {
  section: CorrectionSection
  id: string
  mode: 'locked'|'removed'
  label: string
  /** Natural keys, including previous names after a correction. Scoped to this chat and section. */
  aliases: string[]
}
export interface CorrectionCommand {
  type: 'correct_entry'
  chatId: string
  section: CorrectionSection
  id: string
  op: 'edit'|'remove'|'unlock'
  /** Compare the displayed entry and rule, not the timestamp for the whole journal. */
  expected: string
  changes?: Record<string,unknown>
}
export function scenePart(s: TrackerState['scene'], part: 'scene'|'weather') {
  return part === 'scene' ? {datetime:s.datetime,location:s.location,timeOfDay:s.timeOfDay} : {weather:s.weather,weatherKind:s.weatherKind}
}
export function correctionExpected(state: TrackerState, section: CorrectionSection, id: string) {
  const entry = isScenePart(section) ? scenePart(state.scene,section) : state[section].find(r=>r.id===id)
  const rule = state.corrections?.find(r=>r.section===section && r.id===id)
  return JSON.stringify([entry ?? null,rule?.mode ?? null])
}
