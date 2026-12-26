import type { FrontendMessage, ScanPreviewMessage, ScanStatus } from '../shared'

type Watch = Extract<FrontendMessage,{type:'scan_preview_watch'}>
type Control = 'open' | 'close' | 'reconnect'
export type PreviewControl = (intent:Control, scan:ScanStatus, watchId?:string)=>void
export interface PreviewView {
  watchId:string
  complete:boolean
  snapshot?:ScanPreviewMessage
}

// One in-memory viewer. Neither text nor consent survives closing it.
export class ScanPreview {
  view?:PreviewView
  private watch?:Watch
  private runtime?:string
  private seq = -1
  constructor(private send:(m:Watch)=>boolean) {}
  close() {
    const watch=this.watch, live=this.view && !this.view.complete
    this.watch=undefined; this.view=undefined; this.seq=-1
    if (watch && live) this.send({...watch,open:false})
  }
  open(scan:ScanStatus) {
    if (this.view || !scan.running || !scan.jobId) return
    const watchId=Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('')
    this.runtime=scan.runtimeId
    this.view={watchId,complete:false}
    this.watch={type:'scan_preview_watch',chatId:scan.chatId,jobId:scan.jobId,watchId,open:true}
    // If the send fails, leave the waiting UI and its reconnect control available.
    this.send(this.watch)
  }
  matches(scan?:ScanStatus) {
    return !!this.watch && !!scan && this.watch.chatId===scan.chatId && this.watch.jobId===scan.jobId && this.runtime===scan.runtimeId
  }
  status(scan?:ScanStatus) {
    if (!this.view) return
    if (!this.matches(scan)) { this.close(); return }
    const frame=this.view.snapshot
    if (frame && scan?.batch && frame.batch<scan.batch) this.view.snapshot=undefined
    if (!scan?.running) {
      if (scan?.outcome==='completed' && this.view.snapshot?.text) this.view.complete=true
      else this.close()
    }
  }
  receive(msg:ScanPreviewMessage, scan?:ScanStatus) {
    if (!this.view || this.view.complete || !this.matches(scan) || !scan?.running || msg.chatId!==scan.chatId || msg.jobId!==scan.jobId || msg.watchId!==this.view.watchId) return false
    if (!Number.isSafeInteger(msg.seq) || msg.seq<=this.seq || !Number.isSafeInteger(msg.batch) || msg.batch<Math.max(0,scan.batch??0,this.view.snapshot?.batch??0)) return false
    if (!['waiting','stream','buffered'].includes(msg.mode) || typeof msg.text!=='string' || typeof msg.truncated!=='boolean') return false
    this.seq=msg.seq
    const text=msg.text.slice(0,12_000) // Match the wire prefix limit; never retain an oversized payload.
    this.view.snapshot={type:'scan_preview',watchId:msg.watchId,chatId:msg.chatId,jobId:msg.jobId,seq:msg.seq,batch:msg.batch,mode:msg.mode,text,truncated:msg.truncated || text.length<msg.text.length}
    return true
  }
}
