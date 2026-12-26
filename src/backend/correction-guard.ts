import type { SpindleAPI } from 'lumiverse-spindle-types'
import { correctionFields, type CorrectionCommand, type CorrectionSection } from '../corrections'
import { identity } from './record-keys'
import type { Settings, TrackerState } from '../shared'
import { readTurns, type Turn } from './scan'
import { obj, slug } from './state'

// Storage-only metadata, never sent to the drawer, a macro, or the side LLM. A full
// rescan of the same evidence can still fill other records. A changed history can
// update the corrected records too. Do not retain a second copy of the chat text.
type Stamp = { full: string; tail: string; depth: number; version?: 2 }
type Target = { section: CorrectionSection; id: string; identity: string }
export type CorrectionGuard = { stamp: Stamp | null; targets: Target[] }
export const guardKey = '_journalCorrections'
const sections: CorrectionSection[] = ['scene','weather','outfits','relationships','secrets','stats','personaStats','npcs','plots','motives','flags']
export function loadGuard(raw: unknown, chatId: string): CorrectionGuard | undefined {
  if (obj(raw).chatId !== chatId) return
  const {stamp, targets} = obj(obj(raw)[guardKey])
  if (!Array.isArray(targets) || !targets.length) return
  const valid: Target[] = [], seen = new Set<string>()
  for (const rawTarget of targets) {
    const {section,id,identity} = obj(rawTarget)
    if (!sections.includes(section as CorrectionSection) || typeof id !== 'string' || !id || typeof identity !== 'string') continue
    if ((section === 'scene' || section === 'weather') && section !== id) continue
    const key = JSON.stringify([section,id,identity])
    if (!seen.has(key)) valid.push({section:section as CorrectionSection,id,identity})
    seen.add(key)
  }
  if (!valid.length) return
  const s = obj(stamp)
  const saved = typeof s.full === 'string' && typeof s.tail === 'string' && typeof s.depth === 'number' && Number.isInteger(s.depth) && s.depth >= 1 && s.depth <= 1000 ? {full:s.full,tail:s.tail,depth:s.depth,...(s.version === 2 && {version:2 as const})} : null
  return {stamp:saved,targets:valid}
}
async function fingerprint(turns: Turn[], savedNames = false) {
  // Use only selected history. Ignore unrelated host metadata and key order.
  const bytes = new TextEncoder().encode(JSON.stringify(turns.map(t=>[t.id,t.role,t.content,t.swipe_id,t.index_in_chat,...(t.personaId ? [t.personaId] : []),...(savedNames && t.speaker ? [t.speaker] : [])])))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(digest, n=>n.toString(16).padStart(2,'0')).join('')
}
// Unversioned stamps used staging's selector. Reproduce that selector ONLY for
// the digest. Never pass these rows to the gate, the card resolver or the model.
async function stagingEvidence(api: SpindleAPI, chat:string, depth:number, full:boolean, check?:()=>void):Promise<Turn[]> {
  // Read once. 0b60398 hashed every row; 28b7636 hashed selected rows with their persona IDs.
  const lean={light:true,includeExtra:true,ownMetadataOnly:true} as const
  if (!api.host?.capabilities?.['chat-lean-messages-v1']) {
    const all=await api.chat.getMessages(chat)
    return full ? all : all.slice(-depth)
  }
  if (!full) return api.chat.getMessages(chat,{...lean,tail:depth})
  const turns:Turn[]=[]
  for(let offset=0;;offset+=250) {
    check?.()
    const page=await api.chat.getMessages(chat,{...lean,offset,limit:250})
    turns.push(...page)
    if(page.length<250) return turns
  }
}
function stagingSelection(rows:Turn[]) {
  return rows.filter(m=>{
    const row=obj(m), extra=obj(row.extra), content=typeof m.content === 'string' ? m.content.trim() : ''
    if (!content || content==='(attached)' && Array.isArray(extra.attachments) || extra.hidden===true || row.hidden===true || extra.is_system===true || extra.role==='system' || extra.spindle_role==='system') return false
    if (m.role && m.role!=='user' && m.role!=='assistant') return false
    if (row.is_user===true) return m.role!=='assistant'
    if (row.is_user===false) return m.role!=='user'
    return m.role==='user' || m.role==='assistant'
  }).map(m=>{
    const row=obj(m), pid=obj(row.extra).persona_id, user=row.is_user===true || (row.is_user!==false && m.role==='user')
    return {...m,personaId:user && typeof pid==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(pid) ? pid : undefined}
  })
}
export async function correctionStamp(api: SpindleAPI, chat: string, depth: number, check?:()=>void): Promise<Stamp|null> {
  if (!api.permissions.has('chat_mutation')) return null // Editing does not require access to messages.
  const all = await readTurns(api,chat,depth,true,check)
  const full = await fingerprint(all,true)
  // Host paging applies depth before readTurns filters out system and hidden rows.
  const tail = await readTurns(api,chat,depth,false,check)
  return {full,tail:await fingerprint(tail,true),depth,version:2}
}
export async function unchangedEvidence(api: SpindleAPI, chat:string, guard:CorrectionGuard, turns:Turn[], full:boolean, depth:number, check?:()=>void) {
  if (!guard.stamp) return true // No read permission at edit time. Establish a baseline on the next scan.
  const stamp=guard.stamp
  if (stamp.version === undefined) {
    const rows=await stagingEvidence(api,chat,stamp.depth,full,check), expected=full ? stamp.full : stamp.tail
    return await fingerprint(stagingSelection(rows))===expected || await fingerprint(rows)===expected
  }
  if (full) return await fingerprint(turns,true) === stamp.full
  const selected = depth === stamp.depth ? turns : await readTurns(api,chat,stamp.depth,false,check)
  return await fingerprint(selected,true) === stamp.tail
}
export function markCorrection(guard:CorrectionGuard|undefined, stamp:Stamp|null, cmd:CorrectionCommand, old:TrackerState, next:TrackerState):CorrectionGuard|undefined {
  // A durable rule protects its own aliases. Do not also install an evidence
  // guard for this target, or an unlock could leave it blocked.
  if (cmd.operation === 'unlock' || next.corrections?.some(r=>r.section===cmd.section && r.id===cmd.id)) {
    const targets = guard?.targets.filter(t=>t.section !== cmd.section || t.id !== cmd.id)
    return guard && targets?.length ? {...guard,targets} : undefined
  }
  const section = cmd.section
  const targets = guard && (!stamp || !guard.stamp || guard.stamp.full===stamp.full) ? [...guard.targets] : []
  const add = (id:string, identity='') => {
    if (!targets.some(t=>t.section===section && t.id===id && t.identity===identity)) targets.push({section,id,identity})
  }
  if (section==='scene' || section==='weather') add(section)
  else if (section==='flags') {
    if (cmd.operation!=='add') add(cmd.id)
    if (cmd.operation!=='delete') add(cmd.fields.key ?? cmd.id)
  } else {
    for (const state of [old,next]) {
      const row = state[section].find(r=>r.id===cmd.id)
      if (row) add(row.id,identity(section)(obj(row)))
    }
  }
  return {stamp:stamp ?? guard?.stamp ?? null,targets}
}
export function keepCorrections(current:TrackerState, scanned:TrackerState, guard:CorrectionGuard, settings:Settings):TrackerState {
  let next={...scanned}
  for (const section of sections) {
    if (!settings.trackers[section==='flags'?'ledger':section]) continue
    const targets=guard.targets.filter(t=>t.section===section)
    if (!targets.length) continue
    const ids = new Set(targets.map(t=>t.id)), identities = new Set(targets.map(t=>t.identity))
    if (section==='scene' || section==='weather') {
      const restored=Object.fromEntries(correctionFields(section).map(f=>[f.key,current.scene[f.key as keyof typeof current.scene]]))
      next.scene={...next.scene,...restored}
    } else if (section==='flags') {
      const flags={...next.ledger.flags}
      for (const id of ids) { if (Object.hasOwn(current.ledger.flags,id)) flags[id]=current.ledger.flags[id]; else delete flags[id] }
      next.ledger={...next.ledger,flags}
    } else {
      const protectedRow = (r:{id:string}) => ids.has(r.id) || identities.has(identity(section)(obj(r)))
      const prior=new Map(current[section].filter(protectedRow).map(r=>[r.id,r] as const))
      const rows=next[section].flatMap(r=>{
        if (!protectedRow(r)) return [r]
        if (section==='plots') ids.add(r.id)
        const saved=prior.get(r.id); prior.delete(r.id); return saved ? [saved] : []
      })
      next={...next,[section]:[...rows,...prior.values()]}
      if (section==='plots' && settings.trackers.ledger) {
        const scoped=(link:string)=>ids.has(link) || identities.has(slug(link))
        next.ledger={...next.ledger,revealedPlots:[...new Set([...next.ledger.revealedPlots.filter(v=>!scoped(v)),...current.ledger.revealedPlots.filter(scoped)])]}
      }
    }
  }
  return next
}
