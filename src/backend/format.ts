import { CYOA_TAGS, MACROS, type MacroName, type Settings, type TrackerState } from '../shared'

import { storySections, scansEnabled } from './sections'
import { publicPlotCue, writerBrief } from './brief'
import { visibleRevealLinks } from './correction-rules'

export const TRACKER_SENTINEL = 'LI-TRACKER STATE'
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const section = (title: string, lines: string[]) => lines.length ? `${title}:\n${lines.map(line => `- ${clean(line)}`).join('\n')}` : ''
const flavors = {
  generic: 'Match the tone and stakes of the scene.',
  rpg: 'Use concrete approaches with distinct risks, resources, or consequences.',
  dating: 'Offer different emotional approaches and respect boundaries.',
  vn: 'Offer distinct dialogue or action that could open different routes.',
}

export function cyoaInstructions(settings: Settings): string {
  if (!settings.enabled || !settings.cyoa.enabled) return ''
  const { style, count, major, flavor } = settings.cyoa
  const { single, multi, major: majorTag } = CYOA_TAGS
  const labels = ['First option — a concrete action or line', 'Second option — a different approach', 'Third option — risky or unexpected', 'Fourth option — a different priority']
  const base = style === 'multi' ? [
    'CYOA preparation card — at planning moments, end your reply with this as the last visible element:',
    `<${multi}>\n<option cost="1">A small preparation</option>\n<option cost="2">A stronger preparation</option>\n<option cost="3">A major preparation</option>\n</${multi}>`,
    'Offer 3–5 options priced 1–3 by power; the user stages up to 3 points total and commits by sending their next message.',
  ] : [
    'CYOA choices — at genuine decision points (not every reply), end your reply with a choice card as the last visible element, after the story text and any dashboard:',
    `<${single}>\n${labels.slice(0,count).map(t => `<choice>${t}</choice>`).join('\n')}\n</${single}>`,
    `Offer ${count} distinct, meaningful choices that branch the scene; write each as a short first-person action or line the user could take.`,
  ]
  base.push(`${flavors[flavor]} Choices are suggestions. Never choose for the user or resolve a choice in the same reply.`)
  if (major) base.push(
    'CROSSROADS — when a decision would reshape the story for a long time, use this heavier card INSTEAD of the normal one:',
    `<${majorTag}>\n<mchoice>A consequential option</mchoice>\n<mchoice>A different consequential option</mchoice>\n</${majorTag}>`,
    'Offer 2–3 options, each pointing at a clearly different future. Signal in the prose that this one carries weight. Once chosen, honor the ledger and let the consequences echo through later scenes.',
  )
  return base.join('\n\n')
}

export function macroValues(state: TrackerState | null, settings: Settings, hasInput = true): Record<MacroName,string> {
  const out = Object.fromEntries(Object.values(MACROS).map(name => [name, ''])) as Record<MacroName,string>
  out.li_on = '0'
  if (!state || !settings.enabled) return out
  out.li_cyoa = cyoaInstructions(settings)
  if (!hasInput) return out
  const t = settings.trackers, s = state
  out.li_on = '1'
  out.li_ready = s.scan.lastAt ? '1' : '0'
  out.li_plot_cue = publicPlotCue(s,settings)
  out.li_brief = writerBrief(s, settings,out.li_plot_cue)
  if (settings.promptOutput === 'brief') {
    // Legacy compact presets call individual macros, including secrets and ledger.
    // Do not export the raw state or detail fields through this alternative path.
    out.li_tracker = out.li_brief
    return out
  }
  if (t.scene) out.li_scene = section('Scene', [s.scene.datetime, s.scene.location, s.scene.timeOfDay === 'unknown' ? '' : s.scene.timeOfDay].filter(Boolean))
  if (t.weather && s.scene.weather) out.li_weather = section('Weather', [s.scene.weather])
  if (t.outfits) out.li_outfits = section('Outfits', s.outfits.map(o => `${o.character}${o.look ? ` (${o.look})` : ''}: ${o.description}`))
  if (t.relationships) out.li_relationships = section('Relationships (bond/trust/arousal)', s.relationships.map(r => `${r.from} → ${r.to}: ${r.stage || 'unspecified'}, ${r.bond}/${r.trust}/${r.arousal}, mood: ${r.mood || 'unknown'}, tension: ${r.tension}${r.note ? ` — ${r.note}` : ''}`))
  if (t.secrets) out.li_secrets = section('Secrets', s.secrets.map(p => `${p.holder} — ${p.topic}: ${p.revealed ? 'revealed' : `known only to: ${p.knows.join(', ') || p.holder} — the player does not know`}${p.detail ? `; ${p.detail}` : ''}`))
  const stats = (items: TrackerState['stats']) => items.map(p => `${p.label}: ${p.value}${p.max !== undefined ? ` / ${p.max}` : ''}`)
  if (t.stats) out.li_stats = section('Character stats', stats(s.stats))
  if (t.personaStats) out.li_persona = section('Persona stats', stats(s.personaStats))
  if (t.npcs) out.li_npcs = section('NPCs', s.npcs.map(p => `${p.name}: ${[p.role,p.status,p.description].filter(Boolean).join('; ')}`))
  if (t.plots) out.li_plots = section('Plots', s.plots.map(p => `${p.title} (${p.revealed ? 'revealed' : `hidden, ${p.progress}%; unlock: ${p.unlock}`}) — ${p.detail}`))
  if (t.motives) out.li_motives = section('Motives', s.motives.map(p => `${p.who} wants ${p.wants}${p.why ? ` because ${p.why}` : ''}${p.status ? ` (${p.status})` : ''}`))
  const reveals = t.plots && t.ledger ? visibleRevealLinks(s,s.ledger.revealedPlots) : []
  if (t.ledger) out.li_ledger = section('Ledger', [
    ...Object.entries(s.ledger.flags).map(([k,v]) => `${k}: ${v}`),
    `Last crossroads choice: ${s.cyoa.lastMajor ?? s.ledger.majorChoices.at(-1)?.choice ?? 'none yet'}`,
    ...(s.ledger.majorChoices.length ? ['Major choices:', ...s.ledger.majorChoices.map(p => p.choice)] : []),
    ...(reveals.length ? [`Revealed plots: ${reveals.join(', ')}`] : []),
  ])
  if (!scansEnabled(settings)) return out
  out.li_tracker = [`${TRACKER_SENTINEL} — canon; stay consistent, never narrate this in the reply`, ...[
    out.li_scene,out.li_weather,out.li_outfits,out.li_relationships,out.li_secrets,out.li_stats,out.li_persona,out.li_npcs,out.li_plots,out.li_motives,out.li_ledger,out.li_plot_cue,
  ].filter(Boolean)].join('\n\n')
  out.li_state_json = JSON.stringify({version:s.version,chatId:s.chatId,updatedAt:s.updatedAt,messageCount:s.messageCount,
    scan:{...s.scan,error:null},...storySections(s,t),
    ...(settings.cyoa.enabled && {cyoa:{staged:s.cyoa.staged,...(t.ledger && {lastMajor:s.cyoa.lastMajor})}})})
  return out
}
