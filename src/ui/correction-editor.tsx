import { useLayoutEffect, useState } from 'preact/hooks'
import type { CorrectionResult, FrontendMessage, Settings, TrackerState } from '../shared'
import { correctionDefaults, correctionEnabled, correctionFields, correctionRows, correctionUnlockBefore, type CorrectionCommand, type CorrectionSection } from '../corrections'

const sectionsByTab: Record<string, readonly CorrectionSection[]> = {
  Scene: ['scene', 'weather', 'outfits'], Bonds: ['relationships'], Secrets: ['secrets'],
  Stats: ['stats', 'personaStats'], NPCs: ['npcs'], Plots: ['plots'], Motives: ['motives'], Ledger: ['flags'],
}
const names: Record<CorrectionSection, string> = {
  scene: 'Scene', weather: 'Weather', outfits: 'Outfits', relationships: 'Bonds', secrets: 'Secrets',
  stats: 'Character stats', personaStats: 'Persona stats', npcs: 'NPCs', plots: 'Plots', motives: 'Motives', flags: 'Story flags',
}
type Props = {state: TrackerState; settings: Settings; tab: string; send: (m: FrontendMessage) => boolean; result?: CorrectionResult}
type Row = ReturnType<typeof correctionRows>[number]
type Field = ReturnType<typeof correctionFields>[number]
type Draft = Pick<CorrectionCommand, 'id' | 'before' | 'fields'> & {title: string; revealedHere: boolean}

// Random bytes work in local HTTP chats and do not need a secure browser context.
function uuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function rowTitle(row: Row) {
  return row.hidden ? row.fields.topic || row.fields.title || row.title : row.title
}

export function CorrectionEditor(props: Props) {
  const {state, settings, tab} = props
  const sections = (sectionsByTab[tab] ?? []).filter(s => correctionEnabled(settings, s))
  if (!state.chatId || !settings.enabled || !sections.length) return null
  // Remount before rendering anything from a different chat, scope, or guard setting.
  const scope = `${state.chatId}:${tab}:${sections.join(',')}:${settings.spoilerGuard}`
  return <EditorPanel key={scope} {...props} sections={sections} />
}

function EditorPanel({sections, ...props}: Props & {sections: CorrectionSection[]}) {
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState(sections[0])
  if (!open) return <button class="lit-btn" type="button" onClick={() => setOpen(true)}>Edit records</button>
  return <section class="lit-card lit-col" aria-label="Correct journal records" style={{minWidth: 0, overflowWrap: 'anywhere'}}>
    <div class="lit-row wrap between"><h2 class="lit-card-title">Correct records</h2>
      <button class="lit-btn" type="button" onClick={() => setOpen(false)}>Close</button></div>
    <p class="lit-hint">Chat: {props.state.chatId}</p>
    {sections.length > 1 && <label class="lit-field"><span class="lit-label">Section</span>
      <select class="lit-select" value={section} onChange={e => setSection(e.currentTarget.value as CorrectionSection)}>
        {sections.map(s => <option key={s} value={s}>{names[s]}</option>)}
      </select></label>}
    <SectionEditor key={section} {...props} section={section} />
  </section>
}

function SectionEditor({state, settings, section, result, send}: Props & {section: CorrectionSection}) {
  const rows = correctionRows(state, section)
  const singleton = section === 'scene' || section === 'weather'
  const [draft, setDraft] = useState<Draft | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [permanent, setPermanent] = useState(false)
  const [unlock, setUnlock] = useState<{id: string; before: string; label: string} | null>(null)
  const rules = state.corrections?.filter(r => r.section === section) ?? []
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // If a broadcast hides the selected row, require a new reveal before showing its draft.
  const locked = !!(draft && draft.before !== null && !draft.revealedHere && settings.spoilerGuard && rows.some(r => r.id === draft.id && r.hidden))
  useLayoutEffect(() => {
    if (locked) { setDraft(null); setConfirm(false); setError(''); setPending(null); setNotice('') }
  }, [locked])
  useLayoutEffect(() => {
    if (locked || !pending || result?.requestId !== pending || result.chatId !== state.chatId) return
    setPending(null)
    if (result.error !== null) { setError(result.error || 'Correction failed.'); return }
    setDraft(null); setConfirm(false); setUnlock(null); setNotice(unlock ? 'Rule unlocked.' : 'Correction saved.')
  }, [locked, pending, result, state.chatId, unlock])

  function begin(row?: Row) {
    setConfirm(false); setPermanent(false); setError(''); setNotice('')
    setDraft(row ? {id: row.id, before: row.before, fields: {...row.fields}, title: rowTitle(row), revealedHere: row.hidden && settings.spoilerGuard}
      : {id: uuid(), before: null, fields: {...correctionDefaults(section)}, title: '', revealedHere: false})
  }
  function submit(operation: CorrectionCommand['operation']) {
    const target = operation === 'unlock' ? unlock : draft
    if (!target || pending || locked || (operation === 'delete' && (!confirm || target.before === null))) return
    const requestId = uuid()
    setError(''); setPending(requestId)
    const command = {type: 'correct_record', chatId: state.chatId, requestId, section, operation,
      id: target.id, before: target.before, fields: operation === 'delete' || operation === 'unlock' ? {} : {...draft?.fields},
      ...((permanent || singleton && operation === 'delete') && section !== 'flags' && operation !== 'unlock' ? {permanent: true} : {})} as const satisfies CorrectionCommand
    if (!send(command)) { setPending(null); setError('Could not send the correction. Try again.') }
  }

  if (unlock) return <div class="lit-col">
    <h3 class="lit-card-title">Unlock: {unlock.label}</h3>
    <p>Allow future scans to update this record or add it again. This does not restore removed data.</p>
    <div class="lit-row wrap">
      <button class="lit-btn" type="button" disabled={!!pending} onClick={() => submit('unlock')}>Confirm unlock</button>
      <button class="lit-btn" type="button" disabled={!!pending} onClick={() => {setUnlock(null); setError('')}}>Cancel</button>
    </div>
    {pending && <p role="status">Sending correction…</p>}
    {error && <p role="alert">{error}</p>}
  </div>

  if (!draft || locked) return <>
    {notice && <p role="status">{notice}</p>}
    <h3 class="lit-overline">{names[section]}</h3>
    {rows.map((row, i) => {
      const hidden = settings.spoilerGuard && row.hidden
      const label = hidden ? `Hidden record ${i + 1}` : rowTitle(row)
      const action = hidden ? 'Reveal and edit' : 'Edit'
      return <div class="lit-row wrap between" key={row.id}>
        <span>{label}</span>
        <button class="lit-btn" type="button" aria-label={`${action}: ${label}`} onClick={() => begin(row)}>{action}</button>
      </div>
    })}
    {!rows.length && <p class="lit-hint">No records.</p>}
    {!!rules.length && <h3 class="lit-overline">Permanent rules</h3>}
    {rules.map((r, i) => {
      const privateLabel = settings.spoilerGuard && (section === 'secrets' || section === 'plots')
      const label = `${r.mode === 'removed' ? 'Removed' : 'Locked'} · ${privateLabel ? `Record ${i + 1}` : r.label || `Record ${i + 1}`}`
      return <div class="lit-row wrap between" key={r.id}>
        <span>{label}</span>
        <button class="lit-btn" type="button" aria-label={`Unlock: ${label}`} onClick={() => {
          setNotice(''); setError(''); setUnlock({id: r.id, before: correctionUnlockBefore(state, section, r.id), label})
        }}>Unlock</button>
      </div>
    })}
    {!singleton && <button class="lit-btn" type="button" onClick={() => begin()}>Add record</button>}
  </>

  const adding = draft.before === null
  const remove = singleton ? `Clear ${section}` : 'Delete'
  const lockChoice = !adding && section !== 'flags' && !(confirm && singleton) && <label class="lit-row"><input type="checkbox" checked={permanent} disabled={!!pending}
    onChange={e => setPermanent(e.currentTarget.checked)} />{confirm ? 'Keep removed until unlocked' : 'Lock this record until unlocked'}</label>
  const cancel = () => { setDraft(null); setConfirm(false); setError('') }
  return <div class="lit-col">
    <h3 class="lit-card-title">{adding ? `Add record · ${names[section]}` : `Edit: ${draft.title}`}</h3>
    {confirm ? <><p>{singleton ? `${remove} and keep it clear until unlocked?` : 'Delete this record from this chat?'}</p>{lockChoice}<div class="lit-row wrap">
      <button class="lit-btn danger" type="button" disabled={!!pending} onClick={() => submit('delete')}>{singleton ? 'Confirm clear' : 'Confirm delete'}</button>
      <button class="lit-btn" type="button" disabled={!!pending} onClick={() => {setConfirm(false); setPermanent(false); setError('')}}>Keep record</button>
    </div></> : <form class="lit-col" onSubmit={e => {e.preventDefault(); submit(adding ? 'add' : 'edit')}}>
      {correctionFields(section).map(f => <FieldControl key={f.key} field={f} value={draft.fields[f.key] ?? ''} disabled={!!pending}
        change={value => setDraft(old => old && ({...old, fields: {...old.fields, [f.key]: value}}))} />)}
      {lockChoice}
      <div class="lit-row wrap"><button class="lit-btn primary" type="submit" disabled={!!pending}>Save</button>
        <button class="lit-btn" type="button" disabled={!!pending} onClick={cancel}>Cancel</button>
        {!adding && <button class="lit-btn danger" type="button" disabled={!!pending} onClick={() => {setConfirm(true); setPermanent(false); setError('')}}>{remove}</button>}
      </div>
    </form>}
    {pending && <p role="status">Sending correction…</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}

// Lists can contain names with commas or newlines. Keep their wire encoding out of the form.
function NameList({label, value, change, disabled}: {label: string; value: string; change: (v: string) => void; disabled: boolean}) {
  const items: string[] = value.startsWith('[') ? JSON.parse(value) : value.split(/[,;\r\n]+/).map(s => s.trim()).filter(Boolean)
  const update = (items: string[]) => change(JSON.stringify(items))
  return <fieldset class="lit-col" style={{minWidth: 0}} disabled={disabled}><legend class="lit-hint">{label}</legend>
    {items.map((item, i) => <div class="lit-row wrap" key={i}>
      <textarea class="lit-input" rows={1} aria-label={`${label}: name ${i + 1}`} value={item} required
        onInput={e => update(items.map((name, j) => j === i ? e.currentTarget.value : name))} />
      <button class="lit-btn" type="button" aria-label={`Remove ${label} name ${i + 1}`} onClick={() => update(items.filter((_, j) => i !== j))}>Remove</button>
    </div>)}
    <button class="lit-btn" type="button" onClick={() => update([...items, ''])}>Add name</button>
  </fieldset>
}

function FieldControl({field: f, value, change, disabled}: {field: Field; value: string; change: (v: string) => void; disabled: boolean}) {
  if (f.kind === 'bool') return <label class="lit-row"><input type="checkbox" checked={value === 'true'} disabled={disabled}
    onChange={e => change(String(e.currentTarget.checked))} />{f.label}</label>
  if (f.kind === 'list') return <NameList label={f.label} value={value} change={change} disabled={disabled} />
  const props = {value, disabled, required: f.required}
  return <label class="lit-field"><span class="lit-label">{f.label}</span>
    {f.kind === 'select' ? <select class="lit-select" {...props} onChange={e => change(e.currentTarget.value)}>
      {f.options?.map(o => <option key={o} value={o}>{o}</option>)}
    </select> : f.kind === 'long' ? <textarea class="lit-textarea" {...props} rows={3} onInput={e => change(e.currentTarget.value)} />
      : <input class="lit-input" type={f.kind === 'number' ? 'number' : 'text'} step={f.kind === 'number' ? 'any' : undefined} {...props} onInput={e => change(e.currentTarget.value)} />}
  </label>
}
