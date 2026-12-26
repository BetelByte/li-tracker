import type { SpindleAPI } from 'lumiverse-spindle-types'
import { correctionFields, type CorrectionCommand, type CorrectionSection } from '../corrections'
import type { Settings, TrackerState } from '../shared'
import { readTurns, type Turn } from './scan'
import { obj, slug } from './state'

// Storage-only metadata, never sent to the drawer, a macro, or the side LLM. A full
// rescan of the same evidence can still fill other records. A changed history can
// update the corrected records too. Do not retain a second copy of the chat text.
type Stamp = { full: string; tail: string; depth: number }
type Target = { section: CorrectionSection; id: string; identity: string }
export type CorrectionGuard = { stamp: Stamp | null; targets: Target[] }
export const guardKey = '_journalCorrections'
const sections: CorrectionSection[] = ['scene','weather','outfits','relationships','secrets','stats','personaStats','npcs','plots','motives','flags']
export function loadGuard(raw: unknown): CorrectionGuard | undefined {
  const {stamp, targets} = obj(obj(raw)[guardKey])
  if (!Array.isArray(targets) || !targets.length) return
  const valid = targets.filter((v): v is Target => v && sections.includes(v.section) && typeof v.id === 'string' && typeof v.identity === 'string')
  if (!valid.length) return
  const s = obj(stamp)
  const saved = typeof s.full === 'string' && typeof s.tail === 'string' && typeof s.depth === 'number' && s.depth >= 1 && s.depth <= 1000 ? {full:s.full,tail:s.tail,depth:s.depth} : null
  return {stamp:saved,targets:valid}
}
async function fingerprint(turns: Turn[]) {
  // Use only selected history. Ignore unrelated host metadata and key order.
  const bytes = new TextEncoder().encode(JSON.stringify(turns.map(t=>[t.id,t.role,t.content,t.swipe_id,t.index_in_chat,...(t.personaId ? [t.personaId] : [])])))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(digest, n=>n.toString(16).padStart(2,'0')).join('')
}
export async function correctionStamp(api: SpindleAPI, chat: string, depth: number): Promise<Stamp|null> {
  if (!api.permissions.has('chat_mutation')) return null // Editing does not require access to messages.
  const all = await readTurns(api,chat,depth,true)
  const full = await fingerprint(all)
  // Host paging applies depth before readTurns filters out system and hidden rows.
  const tail = await readTurns(api,chat,depth,false)
  return {full,tail:await fingerprint(tail),depth}
}
export async function unchangedEvidence(api: SpindleAPI, chat:string, guard:CorrectionGuard, turns:Turn[], full:boolean, depth:number) {
  if (!guard.stamp) return true // No read permission at edit time. Establish a baseline on the next scan.
  const stamp=guard.stamp
  if (full) return await fingerprint(turns) === stamp.full
  const selected = depth === stamp.depth ? turns : await readTurns(api,chat,stamp.depth,false)
  return await fingerprint(selected) === stamp.tail
}
const rowKey = (section: CorrectionSection, row: unknown) => slug(correctionFields(section).filter(f=>f.required).map(f=>String(obj(row)[f.key] ?? '')).join('-'))
export function markCorrection(guard:CorrectionGuard|undefined, stamp:Stamp|null, cmd:CorrectionCommand, old:TrackerState, next:TrackerState):CorrectionGuard {
  const section = cmd.section
  const targets = guard && (!stamp || guard.stamp?.full===stamp.full) ? [...guard.targets] : []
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
      if (row) add(row.id,rowKey(section,row))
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
      const protectedRow = (r:{id:string}) => ids.has(r.id) || identities.has(rowKey(section,r))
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
