// In-memory transport for the scan preview. It never reads a host chat.
import type { BackendMessage, FrontendMessage, ScanStatus } from '../src/shared'

export function scanFixture(push:(m:BackendMessage)=>void, changeChat:(id:string)=>void) {
  const initial: ScanStatus = {chatId:'preview',runtimeId:'demo',jobId:'one',seq:1,running:true,phase:'querying',batch:2,startedAt:Date.now()-34000,lastError:null}
  let status = {...initial}
  type Watch = Extract<FrontendMessage,{type:'scan_preview_watch'}>
  const commands: FrontendMessage[] = [], watches:Watch[]=[]
  const event = (s:ScanStatus)=>push({type:'scan_status',status:{...s}})
  const update = (patch:Partial<ScanStatus>,silent=false)=>{ status={...status,...patch,seq:(status.seq??0)+1}; if (!silent) event(status) }
  const terminal = (outcome:ScanStatus['outcome'],silent=false)=>update({phase:'idle',running:false,outcome},silent)
  let manual = false, finish: (()=>void) | undefined
  const control = {
    hold:()=>{ manual=true }, acknowledge:()=>{ const fn=finish; finish=undefined; fn?.() },
    get status(){return {...status}}, initial, commands, watches, event, update, terminal,
    frame:(patch:Partial<Extract<BackendMessage,{type:'scan_preview'}>>={})=>{
      const last=watches.at(-1)
      if (last) push({type:'scan_preview',watchId:last.watchId,chatId:last.chatId,jobId:last.jobId,seq:1,batch:status.batch??1,mode:'stream',text:'',truncated:false,...patch})
    },
    switchChat:(id:string)=>{ status={...initial,chatId:id,seq:0,phase:'idle',jobId:undefined,running:false}; changeChat(id) },
    command:(m:FrontendMessage)=>{
      if (m.type!=='stop_scan' && m.type!=='rescan') return
      commands.push(m)
      const job=m.type==='stop_scan' ? m.jobId : m.retryJobId
      if (job!==status.jobId || m.chatId!==status.chatId) return
      const requested=status.jobId
      finish=()=>{
        if (status.jobId!==requested || status.chatId!==m.chatId) return
        if (m.type==='stop_scan') terminal('stopped')
        else update({phase:'preparing',running:true,jobId:`retry-${commands.length}`,startedAt:Date.now(),outcome:undefined,batch:1})
      }
      if (!manual) setTimeout(control.acknowledge,100)
    },
  }
  return control
}
