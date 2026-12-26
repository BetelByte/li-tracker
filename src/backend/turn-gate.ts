import type { SpindleAPI } from 'lumiverse-spindle-types'
import { obj, text } from './state'

// MESSAGE_SENT carries a DB message (is_user); getMessages also supplies role.
// A text send with attachments counts, but the composer's media-only placeholder does not.
export function storyRole(raw: unknown, {allowEmpty = false} = {}): 'user' | 'assistant' | null {
  const m=obj(raw), extra=obj(m.extra), content=typeof m.content==='string' ? m.content.trim() : ''
  if ((!allowEmpty && !content) || (content==='(attached)' && Array.isArray(extra.attachments)) || m.hidden || extra.hidden || extra.is_system || extra.greeting || extra._loom_inject || extra.spindle_role) return null
  const role=m.is_user===true ? 'user' : m.is_user===false ? 'assistant' : m.role
  if ((m.role!==undefined && m.role!==role) || (extra.role && extra.role!==role)) return null
  return role==='user' || role==='assistant' ? role : null
}
const pageSize=128
const opts={light:true,includeExtra:true,ownMetadataOnly:true} as const
const index=(x:unknown):x is number=>typeof x==='number' && Number.isSafeInteger(x) && x>=0
type SavedUserRow = {id:string; index_in_chat:number; name:string; content:string; extra?:unknown}
export function savedUserTurn(chat:string, raw:unknown): raw is SavedUserRow {
  const m=obj(raw)
  return m.chat_id===chat && typeof m.id==='string' && !!m.id.trim() && index(m.index_in_chat) &&
    m.is_user===true && typeof m.name==='string' && !!m.name.trim() && storyRole(m)==='user'
}

export function savedIdentity(row:SavedUserRow) {
  const id=obj(row.extra).persona_id
  return {id:row.id, index_in_chat:row.index_in_chat, speaker:text(row.name).slice(0,600),
    ...(typeof id==='string' && id.trim() && {personaId:id})}
}

// Only use a saved user before this reply. A newer send can already be in the tail.
export async function latestSavedUserBefore(api:SpindleAPI, chat:string, replyIndex:number, check?:()=>void) {
  if (!index(replyIndex) || !replyIndex || !api.permissions.has('chat_mutation')) return null
  const latest=(rows:unknown[])=>{
    const user=rows.findLast((m): m is SavedUserRow=>savedUserTurn(chat,m) && m.index_in_chat<replyIndex)
    return user ? savedIdentity(user) : null
  }
  if (!api.host?.capabilities?.['chat-lean-messages-v1']) return latest(await api.chat.getMessages(chat))
  const tail=await api.chat.getMessages(chat,{...opts,tail:pageSize}), found=latest(tail)
  if (found || tail.length<pageSize) return found
  let last:ReturnType<typeof latest>=null
  for (let offset=0;;offset+=pageSize) {
    check?.()
    const rows=await api.chat.getMessages(chat,{...opts,offset,limit:pageSize})
    last=latest(rows) ?? last
    // Rows are in chat order. A deleted row leaves an index gap, not an offset gap.
    if (rows.length<pageSize || rows.some(m=>m.chat_id===chat && m.index_in_chat>=replyIndex) || rows.some(m=>m.id===tail[0].id && m.chat_id===chat)) return last
  }
}
export class TurnGate {
  first?:{id:string;index:number}
  private lookup?:Promise<void>
  private checked=false
  private epoch=0
  get armed() { return !!this.first }
  reset() { this.first=undefined; this.checked=false; this.lookup=undefined; this.epoch++ }
  accept(chat:string, raw:unknown) {
    const m=raw
    if(!savedUserTurn(chat,m)) return false
    if(!this.first || this.first.index>m.index_in_chat) this.first={id:m.id,index:m.index_in_chat}
    return true
  }
  after(raw:unknown) { const i=obj(raw).index_in_chat; return !!this.first && index(i) && i>this.first.index }
  async check(api:SpindleAPI, chat:string) {
    if (!api.permissions.has('chat_mutation') || this.checked) return
    if (this.lookup) return this.lookup
    const epoch=this.epoch
    this.lookup=(async()=>{
      const paged=!!api.host?.capabilities?.['chat-lean-messages-v1']
      for(let offset=0;;offset+=pageSize){
        const rows=paged ? await api.chat.getMessages(chat,{...opts,offset,limit:pageSize}) : await api.chat.getMessages(chat)
        if(this.epoch!==epoch) return
        if(rows.some(m=>this.accept(chat,m)) || !paged || rows.length<pageSize) { this.checked=true; return }
      }
    })().finally(()=>{if(this.epoch===epoch) this.lookup=undefined})
    return this.lookup
  }
}

// Check the selected committed row, not the content in a queued ENDED payload.
// A normal generation is at the tail. Edits can target older pages.
export async function findCommittedReply(api:SpindleAPI, chat:string, gate:TurnGate, id?:string, content?:unknown, check?:()=>void) {
  if (!gate.armed || !api.permissions.has('chat_mutation')) return undefined
  const matches=(m:{chat_id:string;id:string;content:string})=>m.chat_id===chat && !!m.id && gate.after(m) && storyRole(m)==='assistant' && (!id || m.id===id) && (content===undefined || content===m.content)
  if (!api.host?.capabilities?.['chat-lean-messages-v1']) return (await api.chat.getMessages(chat)).findLast(matches)
  const tail=await api.chat.getMessages(chat,{...opts,tail:16}), found=tail.findLast(matches)
  if(found) return found
  if(tail.length<16 || !gate.first || tail[0].index_in_chat<=gate.first.index+1) return undefined
  let last:(typeof tail)[number]|undefined
  // Page by row count, not index_in_chat. Deletes can leave gaps in the latter.
  for(let offset=0;;offset+=pageSize){
    check?.()
    const rows=await api.chat.getMessages(chat,{...opts,offset,limit:pageSize})
    last=rows.findLast(matches) ?? last
    if(id && last) return last
    if(rows.length<pageSize || rows.some(m=>m.id===tail[0].id && m.chat_id===chat)) break
  }
  return last
}
export async function committedReply(api:SpindleAPI, chat:string, gate:TurnGate, id?:string, content?:unknown) {
  return !!(await findCommittedReply(api,chat,gate,id,content))
}
