import type { Settings, TrackerState } from '../shared'
import { extractJson, mergeState, obj, slug, text, type Dict } from './state'

const entity = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#39);/gi, (_, k: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" })[k.toLowerCase()] ?? _)
function tags(input: string, name: string) {
  return [...input.matchAll(new RegExp(`<${name}(?=\\s|>)((?:[^>"']|"[^"]*"|'[^']*')*)>([\\s\\S]*?)<\\/${name}\\s*>`, 'gi'))].map(m => ({
    body: m[2], attrs: Object.fromEntries([...m[1].matchAll(/([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(a => [a[1].toLowerCase(), entity(a[2] ?? a[3])])) as Dict,
  }))
}
const inside = (input: string, name: string) => tags(input,name).map(x => x.body).join('\n')
const bodyText = (s: string) => text(entity(s))

function ledgerPatch(raw: Dict): Dict {
  const ledger = obj(raw.ledger)
  const choices = ledger.majorChoices ?? raw.major_choices
  const hidden = raw.hidden_plots
  return {
    ...raw,
    plots: raw.plots ?? (Array.isArray(hidden) ? hidden.map(r => {
      const p = obj(r)
      return { ...p, title: p.title ?? p.name, detail: p.detail ?? p.description, unlock: p.unlock ?? p.condition }
    }) : undefined),
    personaStats: raw.personaStats ?? raw.persona_stats,
    ledger: {
      flags: ledger.flags ?? raw.flags,
      revealedPlots: ledger.revealedPlots ?? raw.revealed_plots,
      majorChoices: Array.isArray(choices) ? choices.map(c => typeof c === 'string' ? { choice: c } : c) : undefined,
    },
  }
}

/** Only the selected assistant replies are evidence. CYOA tags are proposals, not choices. */
export function harvest(old: TrackerState, messages: ReadonlyArray<{role: string; content: string}>, settings: Settings): TrackerState {
  let state = old
  for (const m of messages) {
    if (m.role !== 'assistant') continue
    const header = inside(m.content,'scene'), dash = inside(m.content,'dashboard'), plots = inside(m.content,'hiddenplots')
    for (const tag of tags(m.content,'json')) {
      const parsed = extractJson(tag.body)
      if (parsed) state = mergeState(state, ledgerPatch(parsed), settings)
    }
    const scene: Dict = {}
    for (const key of ['datetime','location','weather']) {
      const value = tags(header,key).at(-1)
      if (value && bodyText(value.body)) scene[key] = bodyText(value.body)
    }
    const time = `${text(scene.location)} ${text(scene.datetime)}`.match(/\b(morning|afternoon|evening|night)\b/i)?.[1]
    if (time) scene.timeOfDay = time.toLowerCase()
    const weather = text(scene.weather)
    if (weather) {
      const match = /\b(thunder\w*|storm\w*|snow\w*|blizzard|rain\w*|drizzl\w*|fog\w*|mist\w*|wind\w*|breez\w*|overcast|cloud\w*|partly|heat\w*|hot|cold|freez\w*|clear|sunny)\b/i.exec(weather)?.[1].toLowerCase() ?? ''
      const groups = { storm: /^(thunder|storm)/, snow: /^(snow|blizzard)/, rain: /^(rain|drizzl)/, fog: /^(fog|mist)/, wind: /^(wind|breez)/, partly: /^partly/, cloudy: /^(overcast|cloud)/, heat: /^(heat|hot)/, cold: /^(cold|freez)/, clear: /^(clear|sunny)/ }
      scene.weatherKind = Object.keys(groups).find(k => groups[k as keyof typeof groups].test(match))
    }
    const outfits = tags(inside(dash,'outfits'),'outfit').map(({attrs,body}) => ({character: attrs.char, look: attrs.look, description: bodyText(body)}))
    const relationships = tags(inside(dash,'relationships'),'rel').map(({attrs,body}) => {
      const [from,to] = text(attrs.name).split(/\s*(?:→|->|↔|↦)\s*/)
      return {...attrs, from, to, note: bodyText(body)}
    })
    const secrets = tags(inside(dash,'secrets'),'secret').map(({attrs,body}) => ({...attrs, detail: bodyText(body), ...(/^everyone$/i.test(text(attrs.knows)) ? {revealed: true} : {})}))
    state = mergeState(state, { scene, outfits, relationships, secrets, plots: tags(plots,'plot').map(({attrs,body}) => ({...attrs, detail: bodyText(body), revealed: state.ledger.revealedPlots.includes(slug(attrs.title))})) }, settings)
  }
  return state
}
