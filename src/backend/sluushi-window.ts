import type { SpindleAPI } from 'lumiverse-spindle-types'
import { SLUUSHI_LIMITS as L, type SluushiScope } from '../companion'
import { projectRow, type PublicTurn } from './sluushi-evidence'

export class Notice extends Error {}
export const emptyWindow=()=>({turns:[] as PublicTurn[],userTurns:0,assistantTurns:0,oversized:false})
export type Window=ReturnType<typeof emptyWindow>
const lean={light:true,includeExtra:true,ownMetadataOnly:true} as const
const pageSize=128

/** Keep full prose or nothing. Continue counting after a local limit; never
 * turn a storage cap into an unannounced partial transcript. Recent evicts by
 * eligible message count, not by raw rows, chats, exchanges or index deltas. */
class Selection {
  armed=false
  private userTurns=0
  private assistantTurns=0
  private chars=2
  private lost=0
  private rows:{turn:PublicTurn;cost:number;lost:boolean}[]=[]
  private last=-1
  private ids=new Set<string>()
  constructor(private chat:string,private count:number|null) {}
  page(rows:ReadonlyArray<{chat_id:string;id:string;index_in_chat:number}>) {
    for (const r of rows) {
      if(r?.chat_id!==this.chat) continue
      if (!Number.isSafeInteger(r.index_in_chat) || r.index_in_chat<=this.last || this.ids.has(r.id)) throw new Notice('The chat order changed. Refresh the preview. No request was sent.')
      this.last=r.index_in_chat;this.ids.add(r.id)
      const projection=projectRow(this.chat,r)
      if(!projection) continue
      this.armed ||= projection.firstUser
      if(!this.armed || !projection.turn) continue
      const turn=projection.turn, cost=projection.oversized?0:JSON.stringify(turn).length+1
      if(turn.role==='user') this.userTurns++; else this.assistantTurns++
      if(this.count===null && this.lost) continue
      this.rows.push({turn,cost,lost:projection.oversized}); this.chars+=cost; if(projection.oversized)this.lost++
      if(this.count!==null && this.rows.length>this.count) {
        const old=this.rows.shift()!; this.chars-=old.cost; if(old.lost)this.lost--
        if(old.turn.role==='user')this.userTurns--;else this.assistantTurns--
      }
      if(this.count===null && (this.lost || this.chars>L.evidenceChars)) {this.rows=[];this.lost=1}
      // In Recent mode, keep counting a too-large suffix. If the offending
      // row ages out, a later, smaller suffix can still fit in full.
      if(this.count!==null && this.chars>L.evidenceChars) for(const entry of this.rows) {
        if(!entry.lost) {entry.lost=true;this.lost++;this.chars-=entry.cost;entry.cost=0;entry.turn={...entry.turn,text:''}}
        if(this.chars<=L.evidenceChars)break
      }
    }
  }
  result():Window {return {userTurns:this.userTurns,assistantTurns:this.assistantTurns,oversized:!!this.lost,turns:this.lost?[]:this.rows.map(r=>r.turn)}}
}
export async function readWindow(api:SpindleAPI, chat:string, scope:Exclude<SluushiScope,'none'>, count:number, check:()=>void):Promise<Window> {
  if(scope==='recent') {
    check()
    const n=Math.max(count+8,32), tail=await api.chat.getMessages(chat,{...lean,tail:n})
    check()
    const recent=new Selection(chat,count);recent.page(tail)
    const window=recent.result()
    // If these rows contain a saved first-user boundary and N eligible rows
    // after it, older pages cannot change this suffix. Else start at row 0.
    if(tail.length<n || window.userTurns+window.assistantTurns===count)return window
  }
  const selection=new Selection(chat,scope==='recent'?count:null)
  for(let offset=0;;offset+=pageSize) {
    check()
    const page=await api.chat.getMessages(chat,{...lean,limit:pageSize,offset})
    check();selection.page(page)
    if(page.length<pageSize)return selection.result()
  }
}
