import type { Settings, TrackerState } from '../shared'

export const BRIEF_SENTINEL = 'LI-TRACKER WRITER BRIEF'
const words = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const key = (value: string) => words(value).replace(/ /g, '')

/** A read-only view of the current record. Never summarize arbitrary journal prose. */
export function writerBrief(state: TrackerState, settings: Settings): string {
  const t = settings.trackers
  if (!settings.enabled || (!t.scene && !t.weather && !t.ledger)) return ''

  // Check even paused sections. Turning off a section must not make its confidential
  // label eligible for export from a location, name or choice. Never emit this list.
  const blocked = new Set([
    ...state.secrets.flatMap(s => [s.id, s.topic, s.detail]),
    ...state.plots.flatMap(p => [p.id, p.title, p.detail, p.unlock]),
    ...state.motives.flatMap(m => [m.wants, m.why]),
  ].map(key).filter(Boolean))
  const fact = (raw: string, maxLength: number) => {
    const value = raw.trim().replace(/\s+/gu, ' '), normalized = key(value)
    // Omit overlong or compound markup rather than truncate it into a different fact.
    if (!normalized || value.length > maxLength || /[<>{}\p{Cf}]/u.test(raw) || /^(?:unknown|unspecified|unavailable|notknown|notstated|notrecorded|none|na|tbd|null)$/u.test(normalized)) return ''
    for (const hidden of blocked) if (normalized.includes(hidden)) return ''
    return value
  }
  const {scene} = state, lines: string[] = []
  const place = t.scene ? fact(scene.location, 140) : ''
  if (place) lines.push(`Place: ${place}`)
  if (t.scene) {
    const date = fact(scene.datetime, 100), period = fact(scene.timeOfDay, 12)
    const time = [date, period && !words(date).split(' ').includes(period) ? period : ''].filter(Boolean).join(' · ')
    if (time) lines.push(`Time: ${time}`)
  }
  const weather = t.weather ? fact(scene.weather, 100) : ''
  if (weather) lines.push(`Weather: ${weather}`)

  // NPCs, relationships and costumes accumulate across scenes. Only a status that
  // explicitly locates this person at the current place is evidence of presence.
  if (place && t.npcs) {
    const locationText = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
    const statuses = new Set(['at', 'present at', 'currently at'].map(prefix => `${prefix} ${locationText(place)}`))
    const names = new Set<string>()
    for (const npc of state.npcs) {
      if (!statuses.has(locationText(npc.status).replace(/\.$/u, ''))) continue
      const name = fact(npc.name, 60)
      if (name) names.add(name)
      if (names.size === 4) break
    }
    if (names.size) lines.push(`At this place: ${[...names].join(', ')}`)
  }

  // The recorder stores the selected Crossroads text, not an outcome. A bare ledger
  // entry or a staged plan is not evidence that a promise was made in public.
  if (t.ledger && settings.cyoa.enabled && settings.cyoa.major) {
    const last = state.ledger.majorChoices.at(-1)
    if (last?.messageId && last.at > 0 && last.choice === state.cyoa.lastMajor && /^I publicly (?:promise|pledge|agree|commit) to [\p{L}\p{N}][\p{L}\p{N} ’'\-]*[.!]?$/iu.test(last.choice)) {
      const choice = fact(last.choice, 180)
      if (choice) lines.push(`Last public choice: ${choice}`)
    }
  }
  return lines.length ? [BRIEF_SENTINEL, ...lines].join('\n') : ''
}
