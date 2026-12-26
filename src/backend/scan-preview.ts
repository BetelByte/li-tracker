import type { ScanPreviewMessage } from '../shared'

type Mode = ScanPreviewMessage['mode']
const LIMIT = 12_000 // UTF-16 code units, independent of validation and provider limits.
const COALESCE_MS = 150

/** Keep only the first JSON object prefix. Do not search prose or reasoning for a '{'.
 * The generation adapter supplies visible text only. Never feed an RPC object to this class. */
class ObjectPrefix {
  text = ''
  truncated = false
  private ended = false
  private fence: string | null = ''
  private depth = 0
  private quoted = false
  private escaped = false

  append(delta:string) {
    if (this.ended || !delta) return false
    const before = this.text.length
    for (let i=0; i<delta.length; i++) {
      const ch=delta[i]
      if (!this.depth) {
        if (this.fence!==null && (this.fence || ch==='`')) {
          if (ch==='\n' && /^```(?:json)?\r?$/i.test(this.fence)) this.fence=null
          else if (this.fence.length<8 && ['```json\r','```\r'].some(s=>s.startsWith((this.fence+ch).toLowerCase()))) this.fence+=ch
          else { this.ended=true; break }
          continue
        }
        if (/\s/.test(ch)) continue
        if (ch!=='{') { this.ended=true; break }
      }
      if (this.text.length===LIMIT) { this.ended=true; this.truncated=true; return true }
      this.text+=ch
      if (this.quoted) {
        if (this.escaped) this.escaped=false
        else if (ch==='\\') this.escaped=true
        else if (ch==='"') this.quoted=false
      } else if (ch==='"') this.quoted=true
      else if (ch==='{') this.depth++
      else if (ch==='}' && --this.depth===0) { this.ended=true; break }
    }
    return this.text.length!==before
  }
}

/** Owned by one scan job. No payloads go through account-wide status updates or storage. */
export class ScanPreview {
  private watchers = new Map<string,string>() // authenticated frontend session -> current opening
  private prefix = new ObjectPrefix()
  private seq = 0
  private batch = 0
  private mode:Mode = 'waiting'
  private dirty = false
  private closed = false
  private timer?: ReturnType<typeof setTimeout>

  constructor(private chatId:string, private jobId:string,
    private allowed:()=>boolean,
    private deliver:(session:string,msg:ScanPreviewMessage)=>void) {}

  watch(session:string, watchId:string, open:boolean) {
    if (!open) { if (this.watchers.get(session)===watchId) this.watchers.delete(session); return }
    if (this.closed || !session || !this.allowed()) return
    this.watchers.set(session,watchId)
    this.snapshot(session,watchId)
  }
  disconnect(session?:string) {
    if (session) this.watchers.delete(session)
    else this.watchers.clear()
  }
  start(batch:number,mode:Mode) {
    if (this.closed) return
    if (batch!==this.batch) { this.batch=batch; this.prefix=new ObjectPrefix() }
    this.mode=mode; this.changed()
  }
  append(batch:number,text:string) {
    if (!this.closed && this.batch===batch && this.prefix.append(text)) this.changed()
  }
  final(batch:number,text:string) {
    if (this.closed || batch!==this.batch) return
    if (!this.prefix.text && this.mode==='stream') this.mode='buffered'
    this.prefix=new ObjectPrefix(); this.prefix.append(text); this.changed(); this.flush()
  }
  private changed() {
    this.seq++; this.dirty=true
    if (this.watchers.size && !this.timer) this.timer=setTimeout(()=>this.flush(),COALESCE_MS)
  }
  private snapshot(session:string,watchId:string) {
    try {
      this.deliver(session,{type:'scan_preview',chatId:this.chatId,jobId:this.jobId,watchId,seq:this.seq,batch:this.batch,
        mode:this.mode,text:this.prefix.text,truncated:this.prefix.truncated})
    } catch { this.disconnect(session) } // A closed transport cannot fail the scan or leak a frame through error reporting.
  }
  flush() {
    clearTimeout(this.timer); this.timer=undefined
    if (!this.dirty || this.closed) return
    this.dirty=false
    if (!this.allowed()) { this.disconnect(); return }
    for (const [session,watchId] of this.watchers) this.snapshot(session,watchId)
  }
  dispose() {
    clearTimeout(this.timer); this.timer=undefined; this.closed=true; this.disconnect(); this.prefix=new ObjectPrefix()
  }
}
