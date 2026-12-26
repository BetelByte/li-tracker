import type { Settings, TrackerState } from './shared'
import { loadState } from './backend/state'
import { identity, slug, type RowSection } from './backend/record-keys'
import { visibleRevealLinks } from './backend/correction-rules'

export type CorrectionSection = 'scene' | 'weather' | 'outfits' | 'relationships' | 'secrets' | 'stats' | 'personaStats' | 'npcs' | 'plots' | 'motives' | 'flags'
export type CorrectionCommand = {
  type: 'correct_record'; chatId: string; requestId: string; section: CorrectionSection
  operation: 'add' | 'edit' | 'delete' | 'unlock'; permanent?: true; id: string; before: string | null; fields: Record<string, string>
}

type Field = { key: string; label: string; kind: 'text' | 'long' | 'number' | 'select' | 'bool' | 'list'; options?: readonly string[]; required?: boolean }
type Form = Record<string, string>
type Row = { id: string; title: string; hidden: boolean; before: string; fields: Form }
// A durable rule needs an explicit lock request. An ordinary edit keeps its existing policy.
export type RuleSection = RowSection | 'scene' | 'weather'
export interface CorrectionRule { section: RuleSection; id: string; mode: 'locked' | 'removed'; label: string; aliases: string[] }
export function correctionUnlockBefore(state: TrackerState, section: CorrectionSection, id: string): string {
  const rule = state.corrections?.find(r => r.section === section && r.id === id)
  const row = correctionRows(state,section).find(r => r.id === id)
  return JSON.stringify([row?.before ?? null,rule ? [rule.mode,rule.label,rule.aliases] : null])
}
const field = (key: string, label: string, kind: Field['kind'] = 'text'): Field => ({key, label, kind})
const required = (key: string, label: string): Field => ({...field(key, label), required: true})
const select = (key: string, label: string, ...options: string[]): Field => ({key, label, kind: 'select', options})
const statFields = [required('label', 'Label'), select('valueType', 'Value type', 'string', 'number'), field('value', 'Value'), field('max', 'Maximum', 'number'), field('icon', 'Icon'), field('group', 'Group')]
const schema: Record<CorrectionSection, readonly Field[]> = {
  scene: [field('datetime', 'Date and time'), field('location', 'Location'), select('timeOfDay', 'Time of day', 'unknown', 'morning', 'afternoon', 'evening', 'night')],
  weather: [field('weather', 'Weather'), select('weatherKind', 'Weather type', 'clear', 'partly', 'cloudy', 'rain', 'storm', 'snow', 'fog', 'wind', 'heat', 'cold')],
  outfits: [required('character', 'Character'), field('look', 'Look'), field('description', 'Description', 'long')],
  relationships: [required('from', 'From'), required('to', 'To'), field('stage', 'Stage'), field('bond', 'Bond', 'number'), field('trust', 'Trust', 'number'), field('arousal', 'Arousal', 'number'), field('mood', 'Mood'), select('tension', 'Tension', 'low', 'medium', 'high'), field('note', 'Note', 'long')],
  secrets: [required('holder', 'Holder'), required('topic', 'Topic'), field('knows', 'Knows', 'list'), field('unaware', 'Unaware', 'list'), field('detail', 'Detail', 'long'), field('revealed', 'Revealed', 'bool')],
  stats: statFields, personaStats: statFields,
  npcs: [required('name', 'Name'), field('role', 'Role'), field('description', 'Description', 'long'), field('status', 'Status'), field('firstSeen', 'First seen')],
  plots: [required('title', 'Title'), field('detail', 'Detail', 'long'), field('unlock', 'Unlock', 'long'), field('progress', 'Progress', 'number'), field('revealed', 'Revealed', 'bool')],
  motives: [required('who', 'Who'), required('wants', 'Wants'), field('why', 'Why', 'long'), field('status', 'Status')],
  flags: [required('key', 'Flag name'), select('valueType', 'Value type', 'string', 'number', 'boolean'), field('value', 'Value')],
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
export function correctionFields(section: CorrectionSection): readonly Field[] {
  check(Object.hasOwn(schema, section), 'Unknown correction section.')
  return schema[section]
}
export function correctionDefaults(section: CorrectionSection): Form {
  return Object.fromEntries(correctionFields(section).map(f => [f.key, f.options?.[0] ?? (f.kind === 'bool' ? 'false' : f.kind === 'number' && f.key !== 'max' ? '0' : '')]))
}
export function correctionEnabled(settings: Settings, section: CorrectionSection): boolean {
  return settings.enabled === true && Object.hasOwn(schema, section) && settings.trackers[section === 'flags' ? 'ledger' : section] === true
}

// Keep comma-separated names easy to edit, but do not split a stored name that contains a separator.
function showList(names: string[]): string {
  return names.some(n => /[,;\n\r]/.test(n) || n.startsWith('[')) ? JSON.stringify(names) : names.join(', ')
}
function showRow(section: CorrectionSection, id: string, data: Record<string, unknown>): Row {
  const fields = Object.fromEntries(schema[section].map(({key}) => {
    const v = data[key]
    return [key, key === 'valueType' ? typeof data.value : Array.isArray(v) ? showList(v) : String(v ?? '')]
  }))
  const hidden = (section === 'secrets' || section === 'plots') && !data.revealed
  const title = schema[section].filter(f => f.required).map(f => fields[f.key]).join(' · ') || (section === 'scene' ? 'Scene' : 'Weather')
  // Include typed values and non-form data (e.g. bond history). Key order is not part of row identity.
  const before = JSON.stringify([section, id, Object.entries(data).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)])
  return {id, title, hidden, before, fields}
}
export function correctionRows(state: TrackerState, section: CorrectionSection): Row[] {
  const fields = correctionFields(section)
  if (section === 'scene' || section === 'weather') {
    const data = Object.fromEntries(fields.map(f => [f.key, state.scene[f.key as keyof TrackerState['scene']]]))
    return [showRow(section, section, data)]
  }
  if (section === 'flags') return Object.entries(state.ledger.flags).map(([key, value]) => showRow(section, key, {key, value}))
  return state[section].map(row => showRow(section, row.id, {...row}))
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
}
function numberValue(raw: string, key: string): number {
  check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) && Number.isFinite(Number(raw)), `Invalid number: ${key}.`)
  return Number(raw)
}
function boolValue(raw: string, key: string): boolean {
  check(raw === 'true' || raw === 'false', `Invalid boolean: ${key}.`)
  return raw === 'true'
}
function parseList(raw: string): string[] {
  let items: unknown
  if (raw.startsWith('[')) {
    try { items = JSON.parse(raw) } catch { throw new Error('Invalid name list.') }
  } else items = raw ? raw.split(/[,;\r\n]+/).map(n => n.trim()).filter(Boolean) : []
  check(Array.isArray(items) && items.length <= 100, 'Too many names or invalid name list.')
  const names = items.map(n => {
    check(typeof n === 'string' && n.trim() && n.trim().length <= 4000 && !/^none$/i.test(n.trim()), 'Invalid name.')
    return n.trim()
  })
  check(new Set(names).size === names.length, 'Duplicate name.')
  return names
}
function parseForm(section: CorrectionSection, form: Form): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of schema[section]) {
    const raw = f.key === 'key' ? form.key : form[f.key].trim()
    check(!f.required || raw.trim(), `${f.label} is required.`)
    switch (f.kind) {
      case 'number': {
        if (f.key === 'max' && !raw) break
        const n = numberValue(raw, f.key)
        check(f.key === 'max' ? n > 0 : Number.isInteger(n) && n >= 0 && n <= 100, `Invalid range: ${f.label}.`)
        out[f.key] = n
        break
      }
      case 'bool': out[f.key] = boolValue(raw, f.key); break
      case 'list': out[f.key] = parseList(raw); break
      case 'select': check(f.options?.includes(raw), `Invalid selection: ${f.label}.`); out[f.key] = raw; break
      default: check(raw.length <= 4000, `${f.label} is too long.`); out[f.key] = raw
    }
  }
  if (out.valueType === 'boolean') out.value = boolValue(String(out.value), 'value')
  if (out.valueType === 'number') {
    const value = numberValue(String(out.value), 'value')
    check(typeof out.max !== 'number' || (value >= 0 && value <= out.max), 'Value is outside the stat range.')
    out.value = value
  }
  delete out.valueType
  return out
}

function checkPlotLinks(state: TrackerState, id: string, old: Form | undefined, next: Form | undefined) {
  for (const link of state.ledger.revealedPlots) {
    const matches = (f?: Form) => !!f && (link === id || slug(link) === slug(f.title))
    check(matches(old) === matches(next), 'This change would break or reuse a historical reveal link.')
    check(!matches(old) || old?.revealed !== 'true' || next?.revealed === 'true', 'A linked reveal cannot be undone.')
  }
}

/** Apply one command to the latest state. Throw before publishing any change on invalid or stale input. */
export function applyCorrection(state: TrackerState, settings: Settings, cmd: CorrectionCommand): TrackerState {
  check(plainRecord(cmd) && cmd.type === 'correct_record', 'Invalid correction command.')
  const keys = ['type', 'chatId', 'requestId', 'section', 'operation', 'id', 'before', 'fields']
  if (Object.hasOwn(cmd,'permanent')) {
    check(cmd.permanent === true && cmd.section !== 'flags' && (cmd.operation === 'edit' || cmd.operation === 'delete'), 'Invalid permanent correction.')
    keys.push('permanent')
  }
  check(Object.keys(cmd).length === keys.length && keys.every(k => Object.hasOwn(cmd, k)), 'Invalid command fields.')
  const {section, operation, id, fields} = cmd
  check(cmd.chatId === state.chatId && typeof cmd.chatId === 'string' && cmd.chatId.trim(), 'Wrong chat.')
  check(typeof cmd.requestId === 'string' && cmd.requestId.trim(), 'Missing request id.')
  check(typeof section === 'string' && correctionEnabled(settings, section), 'Unknown or disabled correction section.')
  check(operation === 'add' || operation === 'edit' || operation === 'delete' || operation === 'unlock', 'Unknown correction operation.')
  check(typeof id === 'string' && id.length > 0, 'Missing row id.')
  check(plainRecord(fields), 'Invalid form.')
  const rule = state.corrections?.find(r => r.section === section && r.id === id)
  if (operation === 'unlock') {
    check(rule && !Object.keys(fields).length && cmd.before === correctionUnlockBefore(state,section,id), 'Lock changed. Refresh and try again.')
    const {corrections, ...rest} = state
    const other = corrections!.filter(r => r !== rule)
    return other.length ? {...rest, corrections:other} : rest
  }
  check(rule?.mode !== 'removed' && !(rule && operation === 'add'), 'Unlock this record before you change it.')
  const permanent = !!rule || cmd.permanent === true
  for (const [key, value] of Object.entries(fields)) {
    check(operation !== 'delete' && schema[section].some(f => f.key === key) && typeof value === 'string', 'Unexpected correction field.')
  }
  const virtual = section === 'scene' || section === 'weather'
  check(!virtual || (id === section && (operation === 'edit' || permanent && operation === 'delete')), 'Use a permanent deletion to clear scene or weather.')
  const rows = correctionRows(state, section)
  // A flag add has a client-generated id. Only its key names the new flag.
  const matches = operation === 'add' && section === 'flags' ? [] : rows.filter(r => r.id === id)
  const old = matches[0]
  check(operation === 'add' ? !old && cmd.before === null : matches.length === 1 && old.before === cmd.before, 'Row has changed or the id is not unique. Refresh and try again.')
  const form = {...(old?.fields ?? correctionDefaults(section)), ...fields}
  const data = operation === 'delete' ? {} : parseForm(section, form)

  const finish = (next: TrackerState): TrackerState => {
    if (!permanent || section === 'flags') return next
    const aliases = new Set(rule?.aliases), name = virtual ? section : schema[section].filter(f=>f.required).map(f=>form[f.key].trim()).join(' · ')
    if (!virtual) {
      const key = identity(section)
      if (old) aliases.add(key(old.fields))
      aliases.add(key(form))
    }
    const updated: CorrectionRule = {section,id,mode:operation === 'delete' ? 'removed' : 'locked',label:name,aliases:[...aliases]}
    const corrected={...next,corrections:[...(state.corrections ?? []).filter(r=>r!==rule),updated]}
    if (section === 'plots' && settings.trackers.ledger) {
      const links=visibleRevealLinks(corrected,corrected.ledger.revealedPlots)
      if (corrected.plots.find(p=>p.id===id)?.revealed && !links.includes(id)) links.push(id)
      corrected.ledger={...corrected.ledger,revealedPlots:links}
    }
    return corrected
  }
  if (virtual) return finish({...state, scene: {...state.scene, ...(operation === 'delete' ? parseForm(section,correctionDefaults(section)) : data)}})
  if (section === 'flags') {
    const flags = {...state.ledger.flags}
    if (operation === 'delete') delete flags[id]
    else {
      const key = String(data.key)
      check(key.length <= 200 && !['__proto__', 'prototype', 'constructor'].includes(key), 'Invalid flag name.')
      check(old?.id === key || !Object.hasOwn(flags, key), 'Flag name already exists.')
      if (old && key !== id) delete flags[id]
      flags[key] = data.value as string | number | boolean
    }
    return {...state, ledger: {...state.ledger, flags}}
  }
  if (section === 'plots' && !permanent) checkPlotLinks(state, id, old?.fields, operation === 'delete' ? undefined : {...form, revealed: String(data.revealed)})
  const table = state[section]
  if (operation === 'delete') return finish({...state, [section]: table.filter(r => r.id !== id)})
  check(slug(id) === id, 'Row id would change on load.')
  const key = identity(section), natural = key(form)
  check(natural && !rows.some(r => r.id !== id && key(r.fields) === natural), 'Empty or duplicate row identity.')
  check(!state.corrections?.some(r => r !== rule && r.section === section && r.aliases.includes(natural)), 'Unlock this name before you reuse it.')
  if (section === 'relationships') data.history = state.relationships.find(r => r.id === id)?.history ?? []
  // Normalize ONLY the candidate, using persistence rules (including history and optional stat fields).
  const row = loadState(state.chatId, {[section]: [{...data, id}]})[section][0]
  check(row?.id === id, 'Row cannot be stored with this id.')
  return finish({...state, [section]: old ? table.map(r => r.id === id ? row : r) : [...table, row]})
}
