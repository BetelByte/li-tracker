import { DEFAULT_SETTINGS, SCAN_TIMEOUT_SECONDS, emptyState, type Settings, type TrackerState } from '../shared'

import { identity, obj, slug, text, type Dict } from './record-keys'
import { loadRules, omitCorrectedInput, visibleRevealLinks } from './correction-rules'
export { obj, slug, text, type Dict } from './record-keys'
export const num = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN
export const int = (v: unknown, old: number, min = 0, max = 100) => Number.isFinite(num(v)) ? Math.min(max, Math.max(min, Math.round(num(v)))) : old
const bool = (v: unknown, old: boolean) => typeof v === 'boolean' ? v : old
const one = <T extends string>(v: unknown, old: T, options: readonly T[]): T => options.includes(v as T) ? v as T : old
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : []
const names = (v: unknown) => [...new Set((Array.isArray(v) ? v : text(v).split(/[,;]/)).map(x => text(x)).filter(x => x && !/^none$/i.test(x)))].slice(0, 100)
const weatherKinds = ['clear','partly','cloudy','rain','storm','snow','fog','wind','heat','cold'] as const
const times = ['morning','afternoon','evening','night','unknown'] as const
const tensions = ['low','medium','high'] as const

export function settingsPatch(old: Settings, patch: unknown): Settings {
  const p = obj(patch), c = obj(p.cyoa), i = obj(p.imageGen), t = obj(p.trackers)
  const connection = (v: unknown, fallback: string | null) => v === null ? null : typeof v === 'string' ? text(v) || null : fallback
  const trackers = { ...old.trackers }
  for (const key of Object.keys(trackers) as (keyof typeof trackers)[]) trackers[key] = bool(t[key], trackers[key])
  return {
    enabled: bool(p.enabled, old.enabled), debug: bool(p.debug, old.debug), connectionId: connection(p.connectionId, old.connectionId),
    model: text(p.model, old.model), scanMode: one(p.scanMode, old.scanMode, ['sidecar','harvest','both']),
    scanDepth: int(p.scanDepth, old.scanDepth, 1, 1000), scanEvery: int(p.scanEvery, old.scanEvery, 1, 1000),
    fullRescanEvery: int(p.fullRescanEvery, old.fullRescanEvery, 0, 1000), scanOnEdit: bool(p.scanOnEdit, old.scanOnEdit),
    scanTimeoutSeconds: int(p.scanTimeoutSeconds, old.scanTimeoutSeconds, SCAN_TIMEOUT_SECONDS.min, SCAN_TIMEOUT_SECONDS.max),
    tokenBudget: int(p.tokenBudget, old.tokenBudget, 256, 100000), trackers, spoilerGuard: bool(p.spoilerGuard, old.spoilerGuard),
    promptOutput: one(p.promptOutput, old.promptOutput, ['full','brief']),
    scenePulseMode: one(p.scenePulseMode, old.scenePulseMode, ['off','observe','nudge']),
    autoInject: bool(p.autoInject, old.autoInject), injectDepth: int(p.injectDepth, old.injectDepth, 0, 1000), weatherWidget: bool(p.weatherWidget, old.weatherWidget),
    cyoa: { enabled: bool(c.enabled, old.cyoa.enabled), major: bool(c.major, old.cyoa.major), style: one(c.style, old.cyoa.style, ['single','multi']), count: int(c.count, old.cyoa.count, 2, 4), flavor: one(c.flavor, old.cyoa.flavor, ['generic','rpg','dating','vn']) },
    imageGen: { connectionId: connection(i.connectionId, old.imageGen.connectionId), model: text(i.model, old.imageGen.model), size: text(i.size, old.imageGen.size), quality: text(i.quality, old.imageGen.quality), style: text(i.style, old.imageGen.style), count: int(i.count, old.imageGen.count, 1, 10), enhancePrompt: bool(i.enhancePrompt, old.imageGen.enhancePrompt) },
  }
}

function rows<T extends {id: string}>(old: T[], value: unknown, key: (o: Dict) => string, make: (o: Dict, id: string, prev?: T) => T, replace: boolean): T[] {
  if (!Array.isArray(value)) return old
  const previous = new Map(old.map(row => [row.id, row]))
  const keyed = new Map(old.map(row => [key(obj(row)), row]))
  const next = replace ? new Map<string, T>() : new Map(previous)
  let invalid = false
  for (const raw of value) {
    const o = obj(raw), identity = key(o), provided = slug(o.id)
    const prev = previous.get(provided) ?? keyed.get(identity)
    const id = prev?.id || provided || identity
    if (!id || (!identity && !prev)) { invalid = true; continue }
    const row = make(o,id,next.get(id) ?? prev)
    if (!key(obj(row))) { invalid = true; continue }
    next.set(id,row)
  }
  return [...(replace && invalid ? new Map([...previous, ...next]) : next).values()]
}
const scalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const stat = (o: Dict, id: string, p?: TrackerState['stats'][number]) => {
  const max = Number.isFinite(num(o.max)) && num(o.max) > 0 ? num(o.max) : p?.max
  const value = typeof o.value === 'number' && Number.isFinite(o.value) ? (max === undefined ? o.value : Math.min(max, Math.max(0,o.value))) : typeof o.value === 'string' ? text(o.value) : p?.value ?? ''
  return { id, label: text(o.label, p?.label), value, max, icon: text(o.icon, p?.icon) || undefined, group: text(o.group, p?.group) || undefined }
}

/** Scans upsert supplied records. A UI patch may explicitly replace lists. Ledger history is append-only. */
export function mergeState(old: TrackerState, input: unknown, settings = DEFAULT_SETTINGS, mode: 'scan' | 'patch' | 'stored' = 'scan'): TrackerState {
  const o = mode === 'scan' ? omitCorrectedInput(old,obj(input)) : obj(input), t = mode === 'stored' ? DEFAULT_SETTINGS.trackers : settings.trackers
  const s = obj(o.scene), l = obj(o.ledger), c = obj(o.cyoa)
  const next = { ...old, scene: { ...old.scene }, ledger: { ...old.ledger }, cyoa: { ...old.cyoa } }
  const replace = mode !== 'scan'
  if (t.scene) {
    next.scene.datetime = text(s.datetime, old.scene.datetime)
    next.scene.location = text(s.location, old.scene.location)
    next.scene.timeOfDay = one(s.timeOfDay, old.scene.timeOfDay, times)
  }
  if (t.weather) {
    next.scene.weather = text(s.weather, old.scene.weather)
    next.scene.weatherKind = one(s.weatherKind, old.scene.weatherKind, weatherKinds)
  }
  if (t.outfits) next.outfits = rows(old.outfits, o.outfits, identity('outfits'), (x,id,p) => ({ id, character: text(x.character,p?.character), look: text(x.look,p?.look), description: text(x.description,p?.description) }), replace)
  if (t.relationships) next.relationships = rows(old.relationships, o.relationships, identity('relationships'), (x,id,p) => {
    const bond = int(x.bond,p?.bond ?? 0)
    const history = mode === 'stored' ? list(x.history).filter(v => Number.isFinite(num(v))).map(v => int(v,0)) : [...(p?.history ?? [])]
    if (history.at(-1) !== bond) history.push(bond)
    return { id, from: text(x.from,p?.from), to: text(x.to,p?.to), stage: text(x.stage,p?.stage), bond, trust: int(x.trust,p?.trust ?? 0), arousal: int(x.arousal,p?.arousal ?? 0), mood: text(x.mood,p?.mood), tension: one(x.tension,p?.tension ?? 'low',tensions), note: text(x.note,p?.note), history: history.slice(-12) }
  }, replace)
  if (t.secrets) next.secrets = rows(old.secrets, o.secrets, identity('secrets'), (x,id,p) => ({ id, holder: text(x.holder,p?.holder), topic: text(x.topic,p?.topic), knows: x.knows === undefined ? p?.knows ?? [] : names(x.knows), unaware: x.unaware === undefined ? p?.unaware ?? [] : names(x.unaware), detail: text(x.detail,p?.detail), revealed: bool(x.revealed,p?.revealed ?? false) }), replace)
  if (t.stats) next.stats = rows(old.stats, o.stats, identity('stats'), stat, replace)
  if (t.personaStats) next.personaStats = rows(old.personaStats, o.personaStats, identity('personaStats'), stat, replace)
  if (t.npcs) next.npcs = rows(old.npcs, o.npcs, identity('npcs'), (x,id,p) => ({ id, name: text(x.name,p?.name), role: text(x.role,p?.role), description: text(x.description,p?.description), status: text(x.status,p?.status), firstSeen: text(x.firstSeen,p?.firstSeen) }), replace)
  if (t.plots) next.plots = rows(old.plots, o.plots, identity('plots'), (x,id,p) => ({ id, title: text(x.title,p?.title), detail: text(x.detail,p?.detail), unlock: text(x.unlock,p?.unlock), progress: int(x.progress,p?.progress ?? 0), revealed: (p?.revealed ?? false) || bool(x.revealed,false) }), replace)
  if (t.motives) next.motives = rows(old.motives, o.motives, identity('motives'), (x,id,p) => ({ id, who: text(x.who,p?.who), wants: text(x.wants,p?.wants), why: text(x.why,p?.why), status: text(x.status,p?.status) }), replace)
  if (t.ledger) {
    const flags = { ...old.ledger.flags }
    for (const [rawKey,v] of Object.entries(obj(l.flags))) {
      const k = rawKey.slice(0,200)
      if (k && !['__proto__','constructor','prototype'].includes(k) && scalar(v)) flags[k] = typeof v === 'string' ? text(v) : v
    }
    next.ledger.flags = flags
    const choices = [...old.ledger.majorChoices]
    for (const item of list(l.majorChoices)) {
      const row = obj(item), choice = text(row.choice), messageId = text(row.messageId), id = slug(row.id) || slug(choice)
      if (!id || !choice || choices.some(p => p.id === id || (p.choice === choice && (!p.messageId || !messageId || p.messageId === messageId)))) continue
      choices.push({ id, choice, at: int(row.at, 0, 0, Number.MAX_SAFE_INTEGER), ...(messageId ? { messageId } : {}) })
    }
    next.ledger.majorChoices = choices
  }
  // Reveal links belong to both trackers. Do not copy paused facts into the active one.
  // Loading must preserve the two records as saved (one tracker may have been paused).
  if (mode === 'stored') next.ledger.revealedPlots = [...new Set(list(l.revealedPlots).map(v => text(v)).filter(Boolean))]
  else if (t.ledger && t.plots) {
    next.ledger.revealedPlots = [...new Set([...old.ledger.revealedPlots, ...names(l.revealedPlots).map(v => next.plots.find(p => slug(p.title) === slug(v))?.id ?? slug(v)).filter(Boolean), ...next.plots.filter(p => p.revealed).map(p => p.id)])]
    next.ledger.revealedPlots = visibleRevealLinks(next,next.ledger.revealedPlots)
    next.plots = next.plots.map(p => !p.revealed && next.ledger.revealedPlots.some(v => v === p.id || slug(v) === slug(p.title)) ? { ...p, revealed: true } : p)
  }
  if (replace && (mode === 'stored' || settings.cyoa.enabled) && Array.isArray(c.staged)) {
    next.cyoa.staged = []
    for (const raw of c.staged) {
      const row = obj(raw), title = text(row.title), cost = int(row.cost, 0, 1, 3)
      if (title && cost && !next.cyoa.staged.some(p => p.title === title) && next.cyoa.staged.reduce((n,p) => n + p.cost,0) + cost <= 3) next.cyoa.staged.push({title,cost})
    }
  }
  if (replace && t.ledger && (mode === 'stored' || settings.cyoa.enabled)) {
    if (c.lastMajor === null) next.cyoa.lastMajor = null
    else if (typeof c.lastMajor === 'string') next.cyoa.lastMajor = text(c.lastMajor) || null
  }
  return next
}

export function loadState(chatId: string, raw: unknown): TrackerState {
  const out = mergeState(emptyState(chatId), raw, DEFAULT_SETTINGS, 'stored')
  const o = obj(raw), s = obj(o.scan), counter = (v: unknown) => int(v, 0, 0, Number.MAX_SAFE_INTEGER)
  const rules = o.chatId === chatId ? loadRules(o.corrections,out) : []
  return { ...out, ...(rules.length && {corrections:rules}), updatedAt: counter(o.updatedAt), messageCount: counter(o.messageCount), scan: {
    lastAt: counter(s.lastAt), durationMs: counter(s.durationMs), model: text(s.model), error: text(s.error) || null, full: bool(s.full, false), messages: counter(s.messages),
  } }
}

/** Find a complete JSON object without treating quoted braces as structural. */
export function extractJson(raw: string): Dict | null {
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1])
  for (const input of [...fenced, raw]) {
    for (let start = input.indexOf('{'); start >= 0;) {
      let depth = 0, quoted = false, escaped = false, end = start
      for (; end < input.length; end++) {
        const c = input[end]
        if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false }
        else if (c === '"') quoted = true
        else if (c === '{') depth++
        else if (c === '}' && --depth === 0) break
      }
      if (end >= input.length) break // Do not accept a nested fragment from a truncated object.
      try { return JSON.parse(input.slice(start,end+1)) as Dict } catch { start = input.indexOf('{',end+1) }
    }
  }
  return null
}
