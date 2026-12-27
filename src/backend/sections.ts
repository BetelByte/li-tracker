import { emptyState, type TrackerState, type Settings } from '../shared'
import { visibleRevealLinks } from './correction-rules'

export const scansEnabled = (s: Settings) => s.enabled && Object.values(s.trackers).some(Boolean)

/** Project story data for prompts without changing the saved record. */
export function storySections(s: TrackerState, t: Settings['trackers']) {
  const {datetime,location,timeOfDay,weather,weatherKind} = s.scene
  const {flags,majorChoices,revealedPlots} = s.ledger
  return {
    ...(t.scene || t.weather ? {scene:{...(t.scene && {datetime,location,timeOfDay}), ...(t.weather && {weather,weatherKind})}} : {}),
    ...(t.outfits && {outfits:s.outfits}), ...(t.relationships && {relationships:s.relationships}),
    ...(t.secrets && {secrets:s.secrets}), ...(t.stats && {stats:s.stats}), ...(t.personaStats && {personaStats:s.personaStats}),
    ...(t.npcs && {npcs:s.npcs}), ...(t.plots && {plots:s.plots}), ...(t.motives && {motives:s.motives}),
    ...(t.ledger && {ledger:{flags,majorChoices,...(t.plots && {revealedPlots:visibleRevealLinks(s,revealedPlots)})}}),
  }
}

/** The drawer contract requires complete objects; fill paused fields with empty values, not stored facts. */
export function drawerState(s: TrackerState, settings: Settings): TrackerState {
  const blank = emptyState(s.chatId), visible = storySections(s,settings.trackers)
  const focus=s.writerFocus
  return {...blank,...visible,...(settings.enabled && settings.trackers.plots && focus && s.plots.some(p=>p.revealed && p.id===focus.id && p.title===focus.title) && {writerFocus:focus}),updatedAt:s.updatedAt,messageCount:s.messageCount,scan:s.scan,
    ...(s.corrections && {corrections:s.corrections.filter(r=>settings.enabled && settings.trackers[r.section])}),
    scene:{...blank.scene,...visible.scene},ledger:{...blank.ledger,...visible.ledger},
    cyoa:{staged:settings.cyoa.enabled ? s.cyoa.staged : [],lastMajor:settings.trackers.ledger ? s.cyoa.lastMajor : null}}
}
