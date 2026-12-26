import { correctionExpected, isScenePart, isSection, rowIdentity, scenePart, type CorrectionCommand, type CorrectionRule, type CorrectionSection } from '../corrections'
import { emptyState, type Settings, type TrackerState } from '../shared'
import { identity, identityLabel, obj } from './record-keys'
import { setRows, visibleRevealLinks } from './correction-rules'

const statFields = 'label value max icon group'
const allowed: Record<CorrectionSection,string> = {
  scene:'datetime location timeOfDay',weather:'weather weatherKind',outfits:'character look description',
  stats:statFields,personaStats:statFields,npcs:'name role status description firstSeen',
  relationships:'from to stage bond trust arousal mood tension note',secrets:'holder topic detail knows unaware revealed',
  plots:'title detail unlock progress revealed',motives:'who wants why status',
}
const choices: Record<string,string[]> = {
  timeOfDay:['unknown','morning','afternoon','evening','night'],weatherKind:['clear','partly','cloudy','rain','storm','snow','fog','wind','heat','cold'],tension:['low','medium','high'],
}
function invalid(): never { throw new Error('Invalid entry. Check the fields and try again.') }
function fields(section: CorrectionSection, previous: object, changes: unknown) {
  const row = {...obj(previous)}, updates = Object.entries(obj(changes))
  if (!updates.length) invalid()
  for (const [k,v] of updates) {
    if (!allowed[section].split(' ').includes(k)) invalid()
    if (k === 'max') {
      if (v === null) delete row.max
      else if (typeof v === 'number' && Number.isFinite(v) && v > 0) row.max = v
      else invalid()
    } else if (k === 'value' && typeof v === 'number' && Number.isFinite(v)) row[k] = v
    else if (['progress','trust','bond','arousal'].includes(k)) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100) invalid()
      row[k] = v
    } else if (k === 'revealed') {
      if (typeof v !== 'boolean') invalid()
      row[k] = v
    } else if (k === 'knows' || k === 'unaware') {
      if (!Array.isArray(v) || v.length > 100 || !v.every(n=>typeof n === 'string' && n.length <= 4000)) invalid()
      row[k] = [...new Set((v as string[]).map(n=>n.trim()).filter(Boolean))]
    } else {
      if (typeof v !== 'string' || v.length > 4000 || (choices[k] && !choices[k].includes(v))) invalid()
      if ((k === 'icon' || k === 'group') && !v.trim()) delete row[k]
      else row[k] = v.trim()
    }
  }
  if (!isScenePart(section) && rowIdentity[section].some(k=>!row[k])) invalid()
  if (typeof row.max === 'number' && typeof row.value === 'number' && (row.value > row.max || row.value < 0)) invalid()
  if (section === 'relationships' && row.bond !== obj(previous).bond) row.history = [...(obj(previous).history as number[]),row.bond].slice(-12)
  return row
}

/** Called inside the same serialized mutation as a scan commit. Never uses the UI snapshot as replacement state. */
export function correctEntry(state: TrackerState, message: CorrectionCommand, settings: Settings): TrackerState {
  const {chatId,section,id,op,expected} = message
  if (chatId !== state.chatId) throw new Error('The active chat changed. Reopen this entry.')
  if (!isSection(section) || typeof id !== 'string' || !id || (isScenePart(section) && section !== id)) invalid()
  if (!settings.enabled || !settings.trackers[section]) throw new Error('Enable this tracker before you change an entry.')
  const rules = state.corrections ?? [], rule = rules.find(r=>r.section===section && r.id===id)
  if (expected !== correctionExpected(state,section,id)) throw new Error('The entry changed. Reopen it before you make a correction.')
  const others = rules.filter(r=>r!==rule)
  if (op === 'unlock') {
    if (!rule) throw new Error('This entry is not locked.')
    return {...state,updatedAt:Date.now(),corrections:others}
  }
  if ((op !== 'edit' && op !== 'remove') || rule?.mode==='removed') invalid()
  let next: TrackerState, label: string = section, aliases = rule?.aliases ?? []
  if (isScenePart(section)) {
    const part = op === 'remove' ? scenePart(emptyState(chatId).scene,section) : fields(section,scenePart(state.scene,section),message.changes)
    next = {...state,scene:{...state.scene,...part}}
  } else {
    const rows = state[section], before = rows.find(row=>row.id===id)
    if (!before) throw new Error('This entry no longer exists.')
    const row = op === 'edit' ? fields(section,before,message.changes) : obj(before)
    const key = identity(section), oldKey = key(obj(before)), newKey = key(row)
    if (!newKey) invalid()
    if (newKey !== oldKey && (rows.some(r=>r.id!==id && key(obj(r))===newKey) || others.some(r=>r.section===section && r.aliases.includes(newKey)))) {
      throw new Error('This name already identifies another entry or correction.')
    }
    label = identityLabel(section,row); aliases = [...new Set([...aliases,oldKey,newKey])]
    // The validator only changes allowed fields, so the edited row keeps its original type and ID.
    next = setRows(state,section,(op === 'remove' ? rows.filter(r=>r.id!==id) : rows.map(r=>r.id===id ? row : r)) as typeof rows)
  }
  const updated: CorrectionRule = {section,id,mode:op==='edit'?'locked':'removed',label,aliases}
  next = {...next,updatedAt:Date.now(),corrections:[...others,updated]}
  if (section === 'plots' && settings.trackers.ledger) {
    const links = visibleRevealLinks(next,next.ledger.revealedPlots)
    if (next.plots.find(p=>p.id===id)?.revealed && !links.includes(id)) links.push(id)
    next.ledger = {...next.ledger,revealedPlots:links}
  }
  return next
}
