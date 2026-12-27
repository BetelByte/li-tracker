// @ts-ignore Bun supplies its test runner.
import {expect, jest, test} from 'bun:test'
import {DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage, type ScanStatus, type TrackerState} from '../src/shared'

const owner = 'owner', other = 'guest', chat = 'alpha', second = 'beta', guestChat = 'gamma'
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms)
const realTimer = setTimeout
// Host events have no completion callback. Wait for the observable result, not a fixed microtask count.
async function until(read: () => boolean, label: string) {
  for (let i = 0; i < 80; i++) {
    await tick()
    if (read()) return
    await new Promise(resolve => realTimer(resolve, 2))
  }
  throw new Error(`Did not receive ${label}`)
}
function row(id: string, index: number, user = false) {
  return {id:`${id}-${index}`, chat_id:id, index_in_chat:index, is_user:user, name:user ? 'Player' : 'Guide',
    role:user ? 'user' : 'assistant', content:`Line ${index}`, swipe_id:0, extra:{}}
}
function fakeHost() {
  const active = new Map([[owner, chat], [other, guestChat]])
  const rows = new Map([chat, second, guestChat].map(id => [id, [row(id,0,true), row(id,1)]]))
  const handlers = new Map<string,(p:unknown, uid:string)=>void>()
  const out: {uid:string; message:BackendMessage; session?:string}[] = []
  const records = new Map<string,unknown>()
  const writes: string[] = [], historyReads: string[] = []
  const requests: {signal:AbortSignal; reply:(location:string)=>void; fail:()=>void}[] = []
  let input!: (p:FrontendMessage, uid:string, session?:string)=>void
  const api = {
    permissions:{has:(name:string)=>['chats','chat_mutation','generation'].includes(name), onChanged:()=>{}},
    log:{warn:()=>{}, info:()=>{}}, registerMacro:()=>{},
    storage:{getJson:async()=>null}, userStorage:{
      exists:async(path:string, uid:string)=>records.has(`${uid}:${path}`),
      getJson:async(path:string, {userId}:{userId:string})=>records.get(`${userId}:${path}`),
      setJson:async(path:string, value:unknown, {userId}:{userId:string})=>{
        records.set(`${userId}:${path}`,structuredClone(value)); writes.push(`${userId}:${path}`)
      },
    },
    chats:{getActive:async(uid:string)=>({id:active.get(uid)}),
      get:async(id:string, uid:string)=> rows.has(id) && uid===(id===guestChat ? other : owner) ? {id} : null},
    chat:{getMessages:async(id:string)=>{ historyReads.push(id); return structuredClone(rows.get(id)!) }},
    connections:{list:async()=>[{id:'fake',model:'fake'}]},
    generate:{quiet:({signal}:{signal:AbortSignal})=>new Promise((resolve,reject)=>{
      // Do not honor abort. The host can return after Stop or never return.
      requests.push({signal,reply:location=>resolve({content:JSON.stringify({scene:{location}})}),fail:()=>reject(new Error('Fake model error'))})
    })},
    on:(name:string, fn:(p:unknown, uid:string)=>void)=>{handlers.set(name,fn); return ()=>handlers.delete(name)},
    onFrontendMessage:(fn:typeof input)=>{input=fn},
    sendToFrontend:(message:BackendMessage, uid:string, opts?:{frontendSessionId:string})=>{
      out.push({uid,message:structuredClone(message),session:opts?.frontendSessionId})
    },
  }
  for (const uid of [owner,other]) records.set(`${uid}:settings.json`,{...DEFAULT_SETTINGS,scanMode:'sidecar'})
  const command = (p:FrontendMessage, uid=owner)=>input(p,uid)
  const event = (name:string, payload:unknown, uid=owner)=>handlers.get(name)!(payload,uid)
  const statuses = (id=chat, uid=owner) => out.flatMap(({message:m,uid:u})=>
    u===uid && m.type==='scan_status' && m.status.chatId===id ? [m.status] : [])
  const latest = (id=chat, uid=owner) => statuses(id,uid).at(-1)
  let session = 0
  async function snapshot(uid=owner, chatId?:string) {
    const token = `panel-${++session}`
    input({type:'get_state',chatId},uid,token)
    const read = ()=>out.find(entry=>entry.uid===uid && entry.session===token && entry.message.type==='state')?.message
    await until(()=>!!read(),'get_state reply')
    return read() as Extract<BackendMessage,{type:'state'}>
  }
  const send = (index=1, id=chat)=>event('MESSAGE_SENT',{chatId:id,message:rows.get(id)![index]})
  // ENDED checks the saved row after earlier chat events have run. Wait for that read.
  async function end(index=1) {
    const before=historyReads.length
    event('GENERATION_ENDED',{chatId:chat,generationId:`gen-${index}`,generationType:'normal',messageId:`${chat}-${index}`,content:`Line ${index}`})
    await until(()=>historyReads.length>before,'committed reply check')
  }
  const manual = (id=chat, uid=owner)=>command({type:'rescan',chatId:id},uid)
  const stop = (job:ScanStatus, uid=owner)=>command({type:'stop_scan',chatId:job.chatId,jobId:job.jobId!},uid)
  const retry = (job:ScanStatus, uid=owner)=>command({type:'rescan',chatId:job.chatId,retryJobId:job.jobId!},uid)
  const saved = (id=chat, uid=owner)=>records.get(`${uid}:chats/${id}.json`) as TrackerState|undefined
  const saves = ()=>writes.filter(path=>path.includes(':chats/'))
  async function phase(name:ScanStatus['phase']) {
    await until(()=>latest()?.phase===name,name)
    const job=latest()!
    expect(job.jobId).toBeTruthy(); expect(job.runtimeId).toBeTruthy()
    return job
  }
  const frames = () => out.flatMap(({message:m,session,uid})=>m.type==='scan_preview' ? [{...m,session,uid}] : [])
  const watch=(job:ScanStatus,session?:string,watchId='watch-A',open=true,uid=owner)=>
    input({type:'scan_preview_watch',chatId:job.chatId,jobId:job.jobId!,watchId,open},uid,session)
  return {api, active, rows, requests, command, event, statuses, latest, snapshot, send, end, manual, stop, retry, saved, saves, phase, frames, watch}
}
let instance=0
function scenario(name:string, run:(h:ReturnType<typeof fakeHost>)=>Promise<void>) {
  test(name, async()=>{
    const old=Object.getOwnPropertyDescriptor(globalThis,'spindle'), h=fakeHost()
    Object.assign(globalThis,{spindle:h.api}); jest.useFakeTimers()
    try {
      const entry=`../src/backend.ts?scan-jobs-${++instance}`
      await import(entry)
      await h.snapshot()
      await run(h)
    } finally {
      jest.useRealTimers()
      if (old) Object.defineProperty(globalThis,'spindle',old); else Reflect.deleteProperty(globalThis,'spindle')
    }
  })
}

scenario('a slow stream keeps its time limit and preview when the account setting changes',async h=>{
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:240}})
  const finish=Promise.withResolvers<void>()
  let calls=0
  Object.assign(h.api.generate,{async *quietStream(){
    calls++; yield {type:'token',token:'{"scene":'}
    await finish.promise
    yield {type:'done',content:'{"scene":{"location":"station"}}'}
  }})
  h.manual(); await until(()=>!!h.latest()?.answerStarted,'first answer token'); const job=h.latest()!
  expect(job).toMatchObject({phase:'querying',modelRoute:'quietStream',answerStarted:true})
  h.watch(job,'tab'); await tick()
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:20}})
  expect((await h.snapshot()).settings.scanTimeoutSeconds).toBe(20)
  expect((await h.snapshot(other)).settings.scanTimeoutSeconds).toBe(90)
  await tick(200_000); expect(h.latest()).toEqual(job) // Past both old fixed deadlines.
  finish.resolve(); await until(()=>h.latest()?.outcome==='completed','slow stream commit')
  expect(h.frames().at(-1)?.text).toBe('{"scene":{"location":"station"}}')
  expect(calls).toBe(1); expect(h.saves()).toHaveLength(1)
})

scenario('Retry takes the new request limit; Stop still aborts an extended request',async h=>{
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:300}})
  h.manual(); const first=await h.phase('querying'); await tick(179_000)
  h.stop(first); await until(()=>h.latest()?.outcome==='stopped','stopped extended request')
  expect(h.requests[0].signal.aborted).toBe(true)
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:20}})
  h.retry(first); const retry=await h.phase('querying')
  expect(retry.jobId).not.toBe(first.jobId)
  await tick(19_999); expect(h.requests[1].signal.aborted).toBe(false)
  await tick(1); expect(h.latest()).toMatchObject({jobId:retry.jobId,outcome:'timeout',lastError:'The side LLM call exceeded 20 seconds.'})
  expect(h.requests[1].signal.aborted).toBe(true)
  h.requests[0].reply('stopped'); h.requests[1].reply('late'); await tick(300_000)
  expect(h.requests).toHaveLength(2); expect(h.saves()).toHaveLength(0)
})

scenario('one stream: opt-in session snapshots before validation, one final write',async h=>{
  const start=Promise.withResolvers<void>(), answer=Promise.withResolvers<void>(), finish=Promise.withResolvers<void>()
  let calls=0
  Object.assign(h.api.generate,{async *quietStream(){
    calls++; await start.promise
    yield {type:'reasoning',token:'hidden reasoning'}
    await answer.promise
    yield {type:'token',token:'{"scene":{"location":"Un'}
    await finish.promise
    yield {type:'token',token:'derpass"}}'}
    yield {type:'done',content:'{"scene":{"location":"Underpass"}}',reasoning:'hidden reasoning',tool_calls:['hidden tool']}
  }})
  h.manual(); const job=await h.phase('querying'); expect(calls).toBe(1)
  h.watch(job,undefined); h.watch(job,'guest-tab','guest',true,other)
  h.watch({...job,chatId:second},'other-chat'); h.watch({...job,jobId:'stale'},'stale-tab')
  h.watch(job,'tab-A'); await tick(); expect(h.frames()).toHaveLength(1)
  expect(h.frames()[0]).toMatchObject({uid:owner,session:'tab-A',watchId:'watch-A',batch:1,mode:'stream',text:''})
  start.resolve(); await tick(200)
  expect(h.frames().at(-1)?.text).toBe(''); expect(h.latest()?.answerStarted).toBeFalsy()
  answer.resolve(); await tick(200)
  expect(h.latest()).toMatchObject({phase:'querying',batch:1,modelRoute:'quietStream',answerStarted:true})
  expect(h.frames().at(-1)?.text).toBe('{"scene":{"location":"Un'); expect(h.saves()).toHaveLength(0)
  expect(JSON.stringify(await h.snapshot())).not.toContain('Underpass'); expect(h.frames().every(f=>f.session==='tab-A')).toBe(true)
  h.watch(job,'tab-B','old'); h.watch(job,'tab-B','new'); h.watch(job,'tab-B','old',false)
  h.event('FRONTEND_SESSION_CLOSED',{frontendSessionId:'tab-A'}); await tick(); const before=h.frames().length
  finish.resolve(); await until(()=>h.latest()?.outcome==='completed','validated stream commit')
  expect(h.frames().slice(before).every(f=>f.session==='tab-B' && f.watchId==='new')).toBe(true)
  expect(h.frames().at(-1)?.text).toBe('{"scene":{"location":"Underpass"}}')
  expect(JSON.stringify(h.frames())).not.toContain('hidden'); expect(calls).toBe(1); expect(h.requests).toHaveLength(0)
  expect(h.statuses().filter(s=>s.answerStarted)).toHaveLength(1)
  expect(JSON.stringify(h.statuses())).not.toMatch(/Underpass|hidden|scene|location/)
  expect(h.saves()).toHaveLength(1); expect(h.saved()?.scene.location).toBe('Underpass')
  h.watch(job,'returning-tab'); await tick(); expect(h.frames().some(f=>f.session==='returning-tab')).toBe(false)
})

scenario('buffered response, switch, close, stop and retry do not replay preview consent',async h=>{
  h.manual(); const job=await h.phase('querying'); h.watch(job,'tab'); await tick()
  expect(h.frames().at(-1)).toMatchObject({text:'',mode:'buffered'})
  h.active.set(owner,second); h.event('CHAT_SWITCHED',{chatId:second}); await tick()
  h.watch(job,'wrong-tab'); await tick(); h.active.set(owner,chat); h.event('CHAT_SWITCHED',{chatId:chat}); await tick()
  h.watch(job,'tab','closing'); await tick(); h.watch(job,'tab','closing',false); await tick()
  const count=h.frames().length; h.stop(job); await until(()=>h.latest()?.outcome==='stopped','stop'); h.retry(job)
  const next=await h.phase('querying'); expect(next.jobId).not.toBe(job.jobId)
  h.watch(job,'stale-tab'); h.requests[0].reply('stale'); await tick(200); expect(h.frames()).toHaveLength(count)
  h.watch(next,'retry-tab','retry'); await tick(); h.requests[1].reply('current'); await until(()=>h.latest()?.outcome==='completed','buffered completion')
  expect(h.frames().slice(count).every(f=>f.session==='retry-tab' && f.watchId==='retry')).toBe(true)
  expect(h.frames().at(-1)).toMatchObject({mode:'buffered',text:'{"scene":{"location":"current"}}'})
  expect(h.requests).toHaveLength(2); expect(h.saves()).toHaveLength(1)
})

scenario('stop a queued job before it calls the model',async h=>{
  h.send(); const queued=await h.phase('queued')
  expect((await h.snapshot()).scanStatus).toEqual(queued)
  h.stop(queued); await until(()=>h.latest()?.outcome==='stopped','queued stop')
  const terminal=h.latest()!
  expect(terminal).toMatchObject({jobId:queued.jobId,phase:'idle',running:false})
  h.send(); await h.end(); await tick(181_000)
  expect(h.requests).toHaveLength(0); expect(h.saves()).toEqual([])
  expect((await h.snapshot()).scanStatus).toEqual(terminal)
})

scenario('stop drops pending turns; only a deliberate retry can save the result',async h=>{
  h.manual(); const running=await h.phase('querying')
  expect(h.requests).toHaveLength(1)
  expect((await h.snapshot()).scanStatus).toEqual(running)
  // New evidence can accumulate while the current model call is open.
  h.rows.get(chat)!.push(row(chat,2)); h.send(2); await h.end(2)
  h.stop(running); await until(()=>h.latest()?.outcome==='stopped','running stop')
  expect(h.requests[0].signal.aborted).toBe(true)
  await tick(181_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toEqual([])
  h.retry(running); await until(()=>h.requests.length===2,'retry model call')
  const next=await h.phase('querying')
  expect(next.jobId).not.toBe(running.jobId)
  h.stop(running); h.retry(running); await tick(2_000)
  expect(h.latest()).toEqual(next); expect(h.requests).toHaveLength(2)
  h.requests[1].reply('new'); await until(()=>h.latest()?.outcome==='completed','completed retry')
  const terminal=h.latest()!, writes=h.saves()
  expect(writes).toEqual([`${owner}:chats/${chat}.json`])
  h.requests[0].reply('stale'); h.retry(running); await tick(181_000)
  expect(h.requests).toHaveLength(2)
  expect(h.saves()).toEqual(writes); expect(h.saved()?.scene.location).toBe('new')
  expect((await h.snapshot()).scanStatus).toEqual(terminal)
  const all=h.statuses()
  expect(all.some(s=>s.phase==='preparing')).toBe(true)
  for (const [i,s] of all.entries()) {
    expect(s.runtimeId).toBe(running.runtimeId); expect(Number.isSafeInteger(s.seq)).toBe(true)
    if (i) expect(s.seq!).toBeGreaterThan(all[i-1].seq!)
  }
})

scenario('duplicate send, edit and end events do not scan the same reply twice',async h=>{
  const duplicate=async()=>{ h.send(); h.event('MESSAGE_EDITED',{chatId:chat,message:h.rows.get(chat)![1]}); await h.end() }
  await duplicate(); await duplicate(); await h.phase('queued'); await tick(2_000)
  await until(()=>h.requests.length===1,'first model call')
  await duplicate(); h.requests[0].reply('first'); await until(()=>h.latest()?.outcome==='completed','first save')
  await duplicate(); await tick(2_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toHaveLength(1)
  expect(new Set(h.statuses().map(s=>s.jobId)).size).toBe(1)
})

scenario('a model error waits for a retry with the failed job ID',async h=>{
  h.manual(); const job=await h.phase('querying')
  h.requests[0].fail(); await until(()=>h.latest()?.outcome==='error','failed job')
  const failed=h.latest()!
  expect(failed.jobId).toBe(job.jobId); expect(failed.lastError).toBeTruthy()
  h.retry({...job,jobId:'wrong-job'}); await tick(181_000)
  expect(h.requests).toHaveLength(1); expect((await h.snapshot()).scanStatus).toEqual(failed)
  h.retry(failed); h.retry(failed); await until(()=>h.requests.length===2,'retry model call')
  h.requests[1].reply('recovered'); await until(()=>h.latest()?.outcome==='completed','retry completion')
  await tick(181_000); expect(h.requests).toHaveLength(2); expect(h.saved()?.scene.location).toBe('recovered')
})

scenario('disabling scans supersedes the job and ignores its late failure',async h=>{
  h.manual(); const job=await h.phase('querying')
  h.command({type:'save_settings',settings:{enabled:false}})
  await until(()=>h.latest()?.outcome==='superseded','superseded job')
  const terminal=h.latest()!
  expect(terminal.jobId).toBe(job.jobId)
  h.requests[0].fail(); await tick(181_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toEqual([])
  expect((await h.snapshot()).scanStatus).toEqual(terminal)
})

scenario('an unresolved model call times out within 90 seconds without replay',async h=>{
  h.manual(); const job=await h.phase('querying')
  expect(h.requests).toHaveLength(1)
  await tick(90_000)
  expect(h.latest()).toMatchObject({jobId:job.jobId,phase:'idle',outcome:'timeout'})
  expect(h.requests[0].signal.aborted).toBe(true)
  await tick(181_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toEqual([])
})

scenario('a stalled tokenizer stops before dispatch; retry ignores its late count',async h=>{
  const block=Promise.withResolvers<{total_tokens:number}>(); let counts=0
  Object.assign(h.api,{tokens:{countMessages:()=>++counts===1 ? block.promise : Promise.resolve({total_tokens:12})}})
  h.manual(); await until(()=>counts===1,'token count'); const job=await h.phase('preparing')
  await tick(14_999); expect(h.requests).toHaveLength(0); expect(h.latest()).toEqual(job)
  await tick(1); expect(h.latest()).toMatchObject({jobId:job.jobId,phase:'idle',outcome:'timeout'})
  expect(h.latest()?.lastError).toContain('token count'); expect(h.saves()).toHaveLength(0)
  h.retry(job); await until(()=>h.requests.length===1,'explicit retry after token count')
  h.requests[0].reply('retry'); await until(()=>h.latest()?.outcome==='completed','retry commit')
  const terminal=h.latest(); block.resolve({total_tokens:50}); await tick(200_000)
  expect(h.latest()).toEqual(terminal); expect(h.saved()?.scene.location).toBe('retry'); expect(h.saves()).toHaveLength(1); expect(h.requests).toHaveLength(1)
})

scenario('recovery reads the verified snapshot even when the settings write queue is blocked',async h=>{
  h.manual(); const running=await h.phase('querying')
  const save=h.api.userStorage.setJson, block=Promise.withResolvers<void>(); let waiting=false
  h.api.userStorage.setJson=async(...args)=>{if(args[0]==='settings.json') {waiting=true;await block.promise}; return save(...args)}
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:80}}); await until(()=>waiting,'settings write')
  h.stop(running); await until(()=>h.latest()?.outcome==='stopped','stop while settings write waits')
  expect((await h.snapshot(owner,chat)).scanStatus).toEqual(h.latest()); expect(h.requests).toHaveLength(1)
  block.resolve(); await tick()
})

scenario('the total deadline releases a job blocked before the model call',async h=>{
  const block=Promise.withResolvers<{id:string;model:string}[]>()
  let reads=0
  h.api.connections.list=()=>{reads++; return block.promise}
  h.manual(); await until(()=>reads===1,'blocked connection lookup')
  const job=await h.phase('preparing')
  await tick(179_999); expect(h.latest()).toEqual(job)
  await tick(1); expect(h.latest()).toMatchObject({jobId:job.jobId,outcome:'timeout',running:false})
  h.api.connections.list=async()=>[{id:'retry',model:'fake'}]
  h.retry(job); await until(()=>h.requests.length===1,'retry after deadline')
  h.requests[0].reply('on time'); await until(()=>h.latest()?.outcome==='completed','successful retry')
  const terminal=h.latest()
  block.resolve([{id:'late',model:'fake'}]); await tick(181_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toHaveLength(1)
  expect(h.saved()?.scene.location).toBe('on time'); expect((await h.snapshot()).scanStatus).toEqual(terminal)
})

scenario('time spent preparing a job counts toward its configured total deadline',async h=>{
  h.command({type:'save_settings',settings:{scanTimeoutSeconds:150}})
  const block=Promise.withResolvers<{id:string;model:string}[]>()
  let waiting=false
  h.api.connections.list=()=>{waiting=true; return block.promise}
  h.manual(); await until(()=>waiting,'connection lookup')
  await tick(200_000)
  block.resolve([{id:'fake',model:'fake'}]); await until(()=>h.requests.length===1,'model call')
  const job=await h.phase('querying')
  await tick(99_999); expect(h.latest()).toEqual(job)
  await tick(1); expect(h.latest()).toMatchObject({jobId:job.jobId,outcome:'timeout',running:false,lastError:'The scan exceeded its 300-second total limit.'})
  expect(h.requests[0].signal.aborted).toBe(true)
  h.requests[0].reply('too late'); await tick(181_000)
  expect(h.requests).toHaveLength(1); expect(h.saves()).toEqual([])
})

scenario('a new assistant turn can run after Stop; cadence counts commits, not stopped jobs or duplicate events',async h=>{
  h.command({type:'save_settings',settings:{fullRescanEvery:2}})
  expect((await h.snapshot()).settings.fullRescanEvery).toBe(2)
  h.send(); const stopped=await h.phase('queued'); h.stop(stopped); await until(()=>h.latest()?.outcome==='stopped','stopped')
  for (const [turn,full] of [[2,false],[3,true],[4,false]] as const) {
    h.rows.get(chat)!.push(row(chat,turn)); h.send(turn)
    const queued=await h.phase('queued'); expect(queued.full).toBe(full); expect(queued.jobId).not.toBe(stopped.jobId)
    await tick(1000); await until(()=>h.requests.length===turn-1,'one new model call'); h.requests.at(-1)!.reply(String(turn))
    await until(()=>h.latest()?.outcome==='completed','commit'); await h.end(turn); h.send(turn); await tick(2000)
    expect(h.requests).toHaveLength(turn-1); expect(h.saved()?.scan.full).toBe(full)
  }
  expect(h.saves()).toHaveLength(3)
})

scenario('stop releases a merge read and prevents the late result from writing after a retry',async h=>{
  h.manual(); await h.phase('querying')
  const read=h.api.chat.getMessages, blocked=Promise.withResolvers<ReturnType<typeof row>[]>()
  let waiting=false
  h.api.chat.getMessages=async()=>{waiting=true; return blocked.promise}
  h.requests[0].reply('discard'); await until(()=>waiting,'merge read'); const merging=await h.phase('merging')
  h.stop(merging); await until(()=>h.latest()?.outcome==='stopped','stopped merge')
  h.api.chat.getMessages=read; h.retry(merging); await until(()=>h.requests.length===2,'retry while previous merge read is still pending')
  h.requests[1].reply('keep'); await until(()=>h.latest()?.outcome==='completed','retry commit')
  blocked.resolve(h.rows.get(chat)!); await tick(2000)
  expect(h.saves()).toHaveLength(1); expect(h.saved()?.scene.location).toBe('keep')
})

scenario('an issued save stays serialized if the host misses the deadline',async h=>{
  h.manual(); await h.phase('querying')
  const save=h.api.userStorage.setJson, block=Promise.withResolvers<void>()
  h.api.userStorage.setJson=async(...args)=>{await block.promise;return save(...args)}
  h.requests[0].reply('first'); const saving=await h.phase('saving')
  h.stop(saving); await tick(); expect((await h.snapshot()).scanStatus).toEqual(saving)
  await tick(180_000); expect(h.latest()).toMatchObject({phase:'idle',outcome:'timeout'})
  expect(h.latest()!.lastError).toContain('can still finish')
  h.retry(saving); const waiting=await h.phase('reading'); expect(h.requests).toHaveLength(1)
  h.stop(waiting); await until(()=>h.latest()?.outcome==='stopped','stop while waiting for storage')
  block.resolve(); await until(()=>h.saves().length===1,'issued save completed')
  expect(h.saved()?.scene.location).toBe('first'); expect(h.requests).toHaveLength(1)
  expect((await h.snapshot()).scanStatus).toMatchObject({jobId:waiting.jobId,outcome:'stopped'})
})

scenario('state and scan controls stay with the active chat and account',async h=>{
  h.manual(); const job=await h.phase('querying')
  async function select(id:string) {
    h.active.set(owner,id); h.event('CHAT_SWITCHED',{chatId:id}); await tick()
    const panel=await h.snapshot(); expect(panel.chatId).toBe(id); return panel
  }
  const panel=await select(second), guest=await h.snapshot(other)
  expect(guest.chatId).toBe(guestChat)
  expect(panel.scanStatus?.jobId).not.toBe(job.jobId); expect(guest.scanStatus?.jobId).not.toBe(job.jobId)
  h.stop(job); h.stop(job,other); h.retry(job,other); await tick()
  expect(h.requests).toHaveLength(1); expect(h.requests[0].signal.aborted).toBe(false)
  expect((await select(chat)).scanStatus).toEqual(job)
  h.requests[0].reply('private'); await until(()=>h.latest()?.outcome==='completed','owner completion')
  expect(h.saves()).toEqual([`${owner}:chats/${chat}.json`]); expect(h.statuses(chat,other)).toEqual([])
  expect((await h.snapshot(other)).state?.scene.location).toBe('')
})
