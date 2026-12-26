import { createContext } from 'preact'
import { useContext, useState } from 'preact/hooks'
import type { FrontendMessage, TrackerState } from '../shared'
import { correctionExpected, type CorrectionCommand as Command, type CorrectionSection as Section } from '../corrections'
import { Range, Select, Text } from './primitives'

type Op = Command['op']
type Target = {section:Section; id:string}
type Source = {state:TrackerState; send:(message:FrontendMessage)=>boolean}
export const CorrectionContext = createContext<Source | null>(null)

/** Capture the address as well as the token. A new scan must not rebase an open form. */
export function useCorrection({section,id}:Target) {
  const source = useContext(CorrectionContext)!
  const [pending, setPending] = useState<Command | null>(null)
  const rule = source.state.corrections?.find(r => r.section === section && r.id === id)
  const open = (op:Op) => setPending({type:'correct_entry', chatId:source.state.chatId, section, id, op,
    expected:correctionExpected(source.state,section,id)})
  const cancel = () => setPending(null)
  const submit = (changes?:Record<string,unknown>) => {
    if (pending && source.send(changes ? {...pending,changes} : pending)) cancel()
  }
  return {op:pending?.op, rule, open, cancel, submit}
}
type Action = ReturnType<typeof useCorrection>
const titles:Record<Section,string> = {scene:'scene', weather:'weather', outfits:'outfit', relationships:'bond', stats:'character stat', personaStats:'persona stat', npcs:'NPC', secrets:'secret', plots:'plot', motives:'motive'}

export function CorrectionActions({action:a, section, customEdit=false}: {action:Action; section:Section; customEdit?:boolean}) {
  const singleton = section === 'scene' || section === 'weather'
  const remove = singleton ? 'Clear' : 'Remove'
  if (a.op === 'edit') return null
  if (a.op) return <div class="lit-correction">
    <p class="lit-desc">{a.op === 'remove' ? `${remove} this ${titles[section]}? Scans will skip it until you unlock it.` : a.rule?.mode === 'removed' ? 'Unlock this entry? It stays removed until a scan finds it again.' : 'Unlock this entry? Future scans can change it.'}</p>
    <div class="lit-correction-actions"><button type="button" class="lit-btn sm" onClick={()=>a.submit()}>{a.op === 'remove' ? `Confirm ${remove.toLowerCase()}` : 'Confirm unlock'}</button><button type="button" class="lit-btn sm ghost" onClick={a.cancel}>Cancel</button></div>
  </div>
  return <div class="lit-correction-actions">
    {a.rule?.mode === 'locked' && <span class="lit-hint">Locked</span>}
    {a.rule?.mode !== 'removed' && <>{!customEdit && <button type="button" class="lit-btn sm" onClick={()=>a.open('edit')}>Edit{singleton && ` ${section}`}</button>}<button type="button" class="lit-btn sm ghost" onClick={()=>a.open('remove')}>{remove}{singleton && ` ${section}`}</button></>}
    {a.rule && <button type="button" class="lit-btn sm" onClick={()=>a.open('unlock')}>Unlock{singleton && ` ${section}`}</button>}
  </div>
}

const statFields = ['label','value','max','icon','group'] as const
const fields = {
  scene:['location','datetime','timeOfDay'], weather:['weather','weatherKind'], outfits:['character','look','description'],
  stats:statFields, personaStats:statFields, npcs:['name','role','description','status','firstSeen'],
  secrets:['holder','topic','knows','unaware','detail','revealed'], plots:['title','detail','unlock','progress','revealed'], motives:['who','wants','why','status'],
} as const
type FormSection = keyof typeof fields
const required = new Set(['character','label','name','holder','topic','title','who','wants'])
const longText = new Set(['detail','description','unlock','why'])
const labels:Record<string,string> = {datetime:'Date and time', timeOfDay:'Time of day', weatherKind:'Weather type', firstSeen:'First seen', max:'Maximum', unlock:'Unlock condition'}
const options:Record<string,string[]> = {timeOfDay:['morning','afternoon','evening','night','unknown'], weatherKind:['clear','partly','cloudy','rain','storm','snow','fog','wind','heat','cold']}
const cap = (s:string) => s[0].toUpperCase()+s.slice(1)

function EntryForm({section,entry,action}: {section:FormSection; entry:object; action:Action}) {
  // Freeze field types and values together. In particular a stat value can be either text or a number.
  const [original] = useState(()=>({...entry}) as Record<string,unknown>)
  const [draft,setDraft] = useState<Record<string,string>>(()=>Object.fromEntries(fields[section].map(k=>{
    const v=original[k]; return [k, Array.isArray(v) ? v.join('\n') : String(v ?? '')]
  })))
  const set = (key:string,value:string) => setDraft(d=>({...d,[key]:value}))
  const [valueType,setValueType] = useState(typeof original.value === 'number' ? 'number' : 'text')
  const numeric = (k:string) => k === 'value' ? valueType === 'number' : k === 'max' || typeof original[k] === 'number'
  const withinMax = valueType !== 'number' || !draft.max?.trim() || (Number(draft.value) >= 0 && Number(draft.value) <= Number(draft.max))
  const valid = withinMax && fields[section].every(k=>{
    const v=draft[k].trim()
    if (required.has(k)) return !!v
    if (!numeric(k)) return true
    if (!v) return k === 'max'
    return Number.isFinite(Number(v)) && (k !== 'max' || Number(v)>0)
  })
  return <form class="lit-correction lit-correction-form" onSubmit={e=>{
    e.preventDefault(); if (!valid) return
    const changes:Record<string,unknown>={}
    for (const k of fields[section]) {
      const v=draft[k]
      if (k === 'revealed') changes[k] = v === 'true'
      else if (k === 'knows' || k === 'unaware') changes[k] = v.split('\n').map(n=>n.trim()).filter(Boolean)
      else if (numeric(k)) changes[k] = v.trim() ? Number(v) : null
      else changes[k] = v
    }
    action.submit(changes)
  }}>
    <p class="lit-hint">Saving locks this {titles[section]}. Scans cannot change it until you unlock it.</p>
    {(section === 'stats' || section === 'personaStats') && <Select label="Value type" value={valueType} set={setValueType} options={[['text','Text'],['number','Number']]}/>}
    {!withinMax && <p class="lit-hint">Use a value between zero and the maximum, or change the maximum.</p>}
    {fields[section].map(k=>{
      const label=labels[k] ?? cap(k), value=draft[k], change=(v:string)=>set(k,v)
      if (k === 'revealed') return <label class="lit-row" key={k}><input type="checkbox" checked={value === 'true'} onChange={e=>change(String(e.currentTarget.checked))}/> Revealed</label>
      if (options[k]) return <Select key={k} label={label} value={value} set={change} options={options[k].map(v=>[v,cap(v)])}/>
      if (k === 'progress') return <Range key={k} label={label} value={Number(value)} set={v=>change(String(v))}/>
      if (numeric(k)) return <label class="lit-field" key={k}><span class="lit-label">{label}</span><input class="lit-input" type="number" step="any" required={k !== 'max'} value={value} onInput={e=>change(e.currentTarget.value)}/>{k === 'max' && <span class="lit-hint">Leave blank for no maximum.</span>}</label>
      const names = k === 'knows' || k === 'unaware'
      return <Text key={k} label={label} value={value} set={change} area={longText.has(k) || names} hint={names ? 'One name per line.' : required.has(k) ? 'Required' : undefined}/>
    })}
    <div class="lit-correction-actions"><button type="submit" class="lit-btn sm primary" disabled={!valid}>Save</button><button type="button" class="lit-btn sm ghost" onClick={action.cancel}>Cancel</button></div>
  </form>
}

export function EntryControls({section,id,entry}:{section:FormSection; id:string; entry:object}) {
  const action=useCorrection({section,id})
  // A cleared singleton still has a scene record. Show its unlock control with the removed entries instead.
  if (action.rule?.mode === 'removed') return null
  return action.op === 'edit' ? <EntryForm section={section} entry={entry} action={action}/> : <CorrectionActions section={section} action={action}/>
}
function RemovedEntry({section,id,label}:Target & {label:string}) {
  const action=useCorrection({section,id})
  return <li><strong>{label}</strong><CorrectionActions section={section} action={action}/></li>
}
export function RemovedEntries({section}:{section:Section}) {
  const {state}=useContext(CorrectionContext)!
  const rules=state.corrections?.filter(r=>r.section === section && r.mode === 'removed')
  if (!rules?.length) return null
  return <section class="lit-card lit-removed"><h2 class="lit-card-title">Removed · {cap(titles[section])}</h2><ul>{rules.map((r,i)=><RemovedEntry key={r.id} id={r.id} section={section}
    label={section === 'secrets' || section === 'plots' ? `Removed ${titles[section]} ${i+1}` : r.label || cap(titles[section])}/>)}</ul></section>
}
