import type { SpindleAPI } from 'lumiverse-spindle-types'
import { obj } from './state'

// MESSAGE_SENT carries a DB message (is_user); getMessages also supplies role.
// A text send with attachments counts, but the composer's media-only placeholder does not.
export function storyRole(raw: unknown): 'user' | 'assistant' | null {
  const m=obj(raw), extra=obj(m.extra), content=typeof m.content==='string' ? m.content.trim() : ''
  if (!content || content==='(attached)' && Array.isArray(extra.attachments) || extra.hidden===true || m.hidden===true || extra.is_system===true || extra.role==='system' || extra.spindle_role==='system') return null
  if (m.role==='system' || (m.role && m.role!=='user' && m.role!=='assistant')) return null
  if (m.is_user===true) return m.role==='assistant' ? null : 'user'
  if (m.is_user===false) return m.role==='user' ? null : 'assistant'
  return m.role==='user' || m.role==='assistant' ? m.role : null
}
const pageSize=128
const opts={light:true,includeExtra:true,ownMetadataOnly:true} as const
const index=(x:unknown):x is number=>typeof x==='number' && Number.isSafeInteger(x) && x>=0
export function savedUserTurn(chat:string, raw:unknown): raw is {id:string;index_in_chat:number} {
  const m=obj(raw)
  return m.chat_id===chat && typeof m.id==='string' && !!m.id && index(m.index_in_chat) && storyRole(m)==='user'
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
export async function committedReply(api:SpindleAPI, chat:string, gate:TurnGate, id?:string, content?:unknown) {
  if (!gate.armed || !api.permissions.has('chat_mutation')) return false
  const matches=(m:{id:string;content:string})=>gate.after(m) && storyRole(m)==='assistant' && (!id || m.id===id) && (content===undefined || content===m.content)
  if (!api.host?.capabilities?.['chat-lean-messages-v1']) return (await api.chat.getMessages(chat)).some(matches)
  const tail=await api.chat.getMessages(chat,{...opts,tail:16})
  if(tail.some(matches)) return true
  if(tail.length<16 || (tail[0]?.index_in_chat??0)<=gate.first!.index+1) return false
  // Search only up to the tail and stop at the first match. No model calls.
  for(let offset=gate.first!.index+1; offset<tail[0].index_in_chat;offset+=pageSize){
    const rows=await api.chat.getMessages(chat,{...opts,offset,limit:pageSize})
    if(rows.some(matches)) return true
    if(rows.length<pageSize) break
  }
  return false
}

export function turnPersona(raw:unknown) {
  const id=obj(obj(raw).extra).persona_id
  return storyRole(raw)==='user' && typeof id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : undefined
}
