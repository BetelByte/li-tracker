// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import type {ChatMessageDTO, InterceptorContextDTO, LlmMessageDTO, MacroInvocationContextDTO, MessageSwipedPayloadDTO} from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage, type ScenePulsePace, type Settings} from '../src/shared'

const owner='player', chat='dock', beat='The copper vane clicks twice above the empty dock.'
const baseline='I spread the chart on the table and mark the new buoy.'
const marker='Private scene direction (do not quote):'
type WireContext=Partial<InterceptorContextDTO> & {dryRun?:boolean;preview?:boolean}
type Role='user'|'assistant'
const row=(i:number,role:Role,content:string,id=chat,extra:Record<string,unknown>={})=>({
  chat_id:id,id:`${id}-${i}`,index_in_chat:i,role,is_user:role==='user',name:role==='user'?'Player':'Narrator',content,
  swipe_id:0,swipes:[content],swipe_dates:[i],send_date:i,created_at:i,parent_message_id:null,branch_id:null,extra,
})
type Row=ReturnType<typeof row>
// WebSocket events carry the DB message. Only getMessages adds the normalized role.
const wire=({role:_,...message}:Row):ChatMessageDTO=>structuredClone(message)
const history=(r:Row):LlmMessageDTO=>({__isChatHistory:true,sourceMessageId:r.id,sourceIndexInChat:r.index_in_chat,role:r.role,content:r.content})
// Leave the third short answer for a live MESSAGE_SENT. Loading a chat is not a send.
function seed(shortReplies=2) {
  const rows=[row(0,'user','At the harbor.')]
  for (let n=0;n<5+shortReplies;n++) {
    rows.push(row(rows.length,'assistant',n<5?`A boat arrives at pier ${n}.`:beat))
    rows.push(row(rows.length,'user',n<5?baseline:'I see.'))
  }
  rows.push(row(rows.length,'assistant',beat))
  return rows
}
const occurrences=(messages:LlmMessageDTO[],text:string)=>messages.filter(m=>m.role==='system').map(m=>String(m.content)).join('\n').split(text).length-1
async function wait(label:string,ready:()=>boolean) {
  const end=Date.now()+1500
  while (!ready()) {if (Date.now()>end) throw Error(`Timed out waiting for ${label}`); await new Promise(r=>setTimeout(r,2))}
}
let instance=0
async function fixture(rows:Row[],options:Partial<Settings>={},stored:Record<string,unknown>={}) {
  const settings={...DEFAULT_SETTINGS,scanEvery:100,scanOnEdit:false,promptOutput:'brief',scenePulseMode:'nudge',...options}
  const records=new Map<string,unknown>([[`${owner}/settings.json`,settings],[`${owner}/chats/${chat}.json`,{scene:{location:'Harbor'},...stored}]])
  const events=new Map<string,(p:unknown,u:string)=>void>(), macros=new Map<string,(ctx:MacroInvocationContextDTO)=>string>()
  let activeBarrier:Promise<void>|undefined
  let hook!:(m:LlmMessageDTO[],c:InterceptorContextDTO)=>Promise<LlmMessageDTO[]|{messages:LlmMessageDTO[]}>
  let frontend!:(m:FrontendMessage,u:string)=>void, inWriter=false
  const writerCalls:string[]=[], modelCalls:string[]=[], warnings:string[]=[], reads:{light?:boolean;tail?:number}[]=[]
  const io=(name:string)=>{if(inWriter) writerCalls.push(name)}
  const model=async()=>{modelCalls.push('generate');throw Error('Unexpected model request')}
  let state:Extract<BackendMessage,{type:'state'}>|undefined, pulse:Extract<BackendMessage,{type:'scene_pulse'}>|undefined
  const api={
    permissions:{has:(s:string)=>['chats','chat_mutation','generation','interceptor'].includes(s),onChanged:()=>{}},
    host:{capabilities:{'chat-lean-messages-v1':true}},log:{info:()=>{},warn:(s:string)=>warnings.push(s)},
    on:(name:string,cb:(p:unknown,u:string)=>void)=>{events.set(name,cb);return ()=>{}},
    registerMacro:(m:{name:string;handler:(ctx:MacroInvocationContextDTO)=>string})=>macros.set(m.name,m.handler),
    registerInterceptor:(cb:typeof hook)=>{hook=cb;return ()=>{}},onFrontendMessage:(cb:typeof frontend)=>{frontend=cb},
    sendToFrontend:(m:BackendMessage,u:string)=>{if(u===owner && 'chatId' in m && m.chatId===chat){if(m.type==='state')state=m;if(m.type==='scene_pulse')pulse=m}},
    storage:{getJson:async()=>{io('storage.getJson');return null}},
    userStorage:{exists:async(p:string,u:string)=>{io('exists');return records.has(`${u}/${p}`)},
      getJson:async(p:string,o:{userId:string})=>{io('getJson');return records.get(`${o.userId}/${p}`)},
      setJson:async(p:string,v:unknown,o:{userId:string})=>{io('setJson');records.set(`${o.userId}/${p}`,v)}},
    chats:{get:async(id:string,u:string)=>{io('chats.get');return u===owner && id===chat?{id}:null},
      getActive:async(u:string)=>{io('chats.getActive');await activeBarrier;return u===owner?{id:chat}:null}},
    chat:{getMessages:async(id:string,q:{light?:boolean;offset?:number;limit?:number;tail?:number}={})=>{
      io('getMessages');reads.push(q);const start=q.offset??0
      const page=q.tail?rows.slice(-q.tail):rows.slice(start,q.limit===undefined?undefined:start+q.limit)
      return id!==chat?[]:structuredClone(page.map(r=>({...r,hidden:!!r.extra.hidden,
        swipes:r.swipes.map((text,n)=>q.light && n!==r.swipe_id?null:text)})))}},
    connections:{list:async()=>{io('connections.list');return []}},generate:{raw:model,quiet:model,rawStream:model,quietStream:model},
  }
  Object.assign(globalThis,{spindle:api})
  await import(`../src/backend.ts?scene-pulse-events-${++instance}`)
  events.get('CHAT_SWITCHED')!({chatId:chat},owner)
  await wait('selected chat',()=>{if(warnings.length) throw Error(warnings.join('\n'));return state?.state?.chatId===chat})
  const event=(message:Row,extra:Record<string,unknown>={})=>events.get('MESSAGE_SENT')!({chatId:chat,message:wire(message),...extra},owner)
  const send=(role:Role,content:string,extra:Record<string,unknown>={})=>{const r=row(rows.length,role,content,chat,extra);rows.push(r);event(r);return r}
  const edit=(r:Row,content:string)=>{
    const saved={...r,content,swipes:r.swipes.map((s,n)=>n===r.swipe_id?content:s)}
    rows[r.index_in_chat]=saved
    events.get('MESSAGE_EDITED')!({chatId:chat,message:wire(saved)},owner)
  }
  const swipe=(r:Row,swipeId:number)=>{
    const saved={...r,swipe_id:swipeId,content:r.swipes[swipeId]}
    rows[r.index_in_chat]=saved
    const payload:MessageSwipedPayloadDTO={chatId:chat,message:wire(saved),action:'navigated',swipeId,previousSwipeId:r.swipe_id}
    events.get('MESSAGE_SWIPED')!(payload,owner)
  }
  const macro=()=>macros.get('li_tracker')!({chatId:chat,commit:false,env:{extra:{userId:owner}}})
  // The runtime can omit both the SDK spelling and the generation ID.
  const assemble=async(messages:LlmMessageDTO[],ctx:WireContext={dryRun:false})=>{
    inWriter=true
    try {
      const result=await hook(messages,{chatId:chat,userId:owner,generationType:'normal',...ctx} as InterceptorContextDTO)
      return Array.isArray(result)?result:result.messages
    } finally {inWriter=false;expect(writerCalls).toEqual([]);expect(modelCalls).toEqual([]);expect(warnings).toEqual([])}
  }
  // MESSAGE_SENT is queued. A trailing STOP acts as a barrier before host teardown.
  const stop=async(id:string)=>{
    let handled=false
    events.get('GENERATION_STOPPED')!({chatId:chat,get generationId(){handled=true;return id}},owner)
    await wait('queued generation stop',()=>handled)
  }
  const command=async(type:'snooze_scene_pulse'|'request_scene_nudge')=>{
    const before=pulse;frontend({type,chatId:chat},owner)
    await wait(type,()=>!!pulse && pulse!==before);expect(modelCalls).toEqual([])
  }
  const pace=async(value:ScenePulsePace)=>{
    frontend({type:'set_scene_pulse_pace',chatId:chat,pace:value},owner)
    await wait('saved pace',()=>pulse?.pulse.pace===value)
    expect(records.get(`${owner}/chats/${chat}.json`)).toMatchObject({scenePulsePace:value})
  }
  const saveMode=async(scenePulseMode:Settings['scenePulseMode'])=>{
    frontend({type:'save_settings',settings:{scenePulseMode}},owner)
    await wait('mode saved',()=>state?.settings.scenePulseMode===scenePulseMode)
  }
  return {send,event,edit,swipe,assemble,macro,reads,stop,pace,frontend,saveMode,
    delayActive:()=>{let resume!:()=>void;activeBarrier=new Promise<void>(r=>resume=r);return resume},
    get pulse(){return pulse?.pulse},get state(){return state},
    snooze:()=>command('snooze_scene_pulse'),request:()=>command('request_scene_nudge')}
}
// Isolate the host registration and always restore the global, including on a failed assertion.
async function withHost(rows:Row[],opts:Partial<Settings>,run:(h:Awaited<ReturnType<typeof fixture>>)=>Promise<void>,stored:Record<string,unknown>={}) {
  const old=Object.getOwnPropertyDescriptor(globalThis,'spindle')
  try {
    const h=await fixture(rows,opts,stored)
    try {await run(h)} finally {await h.stop('fixture-end')}
  } finally {if(old) Object.defineProperty(globalThis,'spindle',old);else Reflect.deleteProperty(globalThis,'spindle')}
}

test('a saved pace is chat-specific and reopening Nudge does not replay a pending direction',async()=>{
  await withHost(seed(),{},async h=>{
    expect(h.pulse?.pace).toBe('neutral');expect(h.pulse?.lastAdded).toBeNull()
    await h.pace('hold');const last=history(h.send('user','I see.'));expect(h.pulse?.queuedNote).toContain(marker)
    await h.saveMode('observe');expect(h.pulse?.queuedNote).toBeNull();await h.saveMode('nudge')
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    await h.saveMode('off');await h.saveMode('nudge');expect(h.pulse?.pace).toBe('hold');expect(h.pulse?.queuedNote).toBeNull()
  },{chatId:chat,scenePulsePace:'neutral'})
  await withHost(seed(),{},async h=>{expect(h.pulse?.pace).toBe('auto')},{chatId:'other',scenePulsePace:'advance'})
})

for (const [pace,phrase] of [['hold','Stay with the current moment.'],['advance','Move the scene forward by one small, observable consequence']] as const) {
  test(`${pace} keeps the band and traces exactly the note added to the matching live prompt`,async()=>{
    await withHost(seed(0),{},async h=>{
      expect(h.pulse?.pace).toBe('auto');await h.pace(pace)
      expect(h.pulse?.queuedNote).toBeNull()
      const last=history(h.send('user',baseline)), queued=h.pulse!.queuedNote!
      expect(h.pulse?.band).toBe('steady');expect(queued).toContain(phrase)
      expect(h.macro()).not.toContain(phrase);expect(h.state?.writerBrief).not.toContain(phrase)
      for(const [row,ctx] of [[last,{dryRun:false,preview:true}],[last,{}],[{...last,sourceMessageId:'wrong'},{isDryRun:false}]] as const) {
        expect(occurrences(await h.assemble([row],ctx),marker)).toBe(0)
        expect(h.pulse?.queuedNote).toBe(queued);expect(h.pulse?.lastAdded).toBeNull()
      }
      const prompt=await h.assemble([last],{dryRun:false,isDryRun:false})
      const line=prompt.flatMap(m=>m.role==='system'?String(m.content).split('\n'):[]).find(s=>s.startsWith(marker))
      expect(line).toBe(queued);expect(h.pulse?.lastAdded).toEqual({note:line,userIndex:last.sourceIndexInChat});expect(h.pulse?.queuedNote).toBeNull()
      expect(occurrences(await h.assemble([last]),marker)).toBe(0)
      await h.pace('neutral');expect(h.pulse?.lastAdded?.note).toBe(queued)
    })
  })
}

test('Neutral cancels a queued manual direction and never automatically directs a repeating turn',async()=>{
  await withHost(seed(),{},async h=>{
    await h.pace('advance');await h.request();expect(h.pulse?.queuedNote).toContain('Move the scene forward')
    await h.pace('neutral');expect(h.pulse?.queuedNote).toBeNull()
    const last=history(h.send('user','I see.'));expect(h.pulse?.band).toBe('repeating')
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    await h.request();expect(h.pulse?.delivery).toContain('after your next send')
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    h.send('assistant',beat);const next=history(h.send('user','I see.'))
    expect(occurrences(await h.assemble([next]),marker)).toBe(1)
  })
})

test('Hold and Advance do not override a user limit, including after a manual request',async()=>{
  await withHost(seed(),{},async h=>{
    await h.pace('hold');await h.request()
    const last=history(h.send('user','Please stop.'));expect(h.pulse?.queuedNote).toBeNull()
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    await h.pace('advance');h.send('assistant',beat);await h.request()
    const next=history(h.send('user',baseline));expect(h.pulse?.queuedNote).toBeNull()
    expect(occurrences(await h.assemble([next]),marker)).toBe(0)
  })
})

test('a slow request cannot retarget a later send; a later pace selection wins',async()=>{
  await withHost(seed(0),{},async h=>{
    let release=h.delayActive(), request=h.request()
    const last=history(h.send('user',baseline));release();await request;await h.stop('barrier')
    expect(h.pulse?.queuedNote).toBeNull();expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    release=h.delayActive()
    h.frontend({type:'set_scene_pulse_pace',chatId:chat,pace:'advance'},owner)
    const neutral=h.pace('neutral');release();await neutral
    expect(h.pulse?.queuedNote).toBeNull();expect(h.pulse?.pace).toBe('neutral')
  })
})

test('changing to a different swipe with identical prose cancels the queued note',async()=>{
  const rows=seed(), reply=rows.at(-1)!;reply.swipes.push(reply.content)
  await withHost(rows,{},async h=>{
    const last=history(h.send('user','I see.'));expect(h.pulse?.queuedNote).toContain(marker)
    h.swipe(reply,1);expect(h.pulse?.queuedNote).toBeNull()
    expect(occurrences(await h.assemble([last]),marker)).toBe(0);expect(h.pulse?.lastAdded).toBeNull()
  })
})

test('a fresh committed user authorizes one normal writer note alongside a preset macro',async()=>{
  const rows=seed()
  await withHost(rows,{},async h=>{
    expect(h.reads.some(q=>q.light && q.tail)).toBe(true)
    // A prompt with the entire synthetic loop is not evidence that its final user was sent.
    const candidate=row(rows.length,'user','I see.'), raw=[...rows,candidate].map(r=>({role:r.role,content:r.content}))
    expect(occurrences(await h.assemble(raw),marker)).toBe(0)
    expect(occurrences(await h.assemble([history(candidate)]),marker)).toBe(0)
    h.event({...candidate,chat_id:'elsewhere'})
    expect(occurrences(await h.assemble([history(candidate)]),marker)).toBe(0)

    const last=history(h.send('user','I see.'))
    await wait('saved repeating turn',()=>h.pulse?.band==='repeating')
    expect(h.pulse?.suggestion).toBeTruthy()
    for(const ctx of [{dryRun:true},{isDryRun:true},{dryRun:false,preview:true},
      {dryRun:false,generationType:'impersonate'},{dryRun:false,generationType:'swipe'},{dryRun:false,generationType:'continue'},
      {dryRun:false,isDryRun:true},{dryRun:true,isDryRun:false},{},{generationId:'no-flags'},
      {dryRun:false,generationType:'regenerate'},{dryRun:false,generationType:'quiet'},
      {dryRun:false,chatId:'elsewhere'},{dryRun:false,userId:'foreign'}] as const)
      expect(occurrences(await h.assemble([last],ctx),marker)).toBe(0)
    for(const wrong of [raw.at(-1)!,{...last,__isChatHistory:false},{...last,sourceMessageId:'other'},{...last,sourceIndexInChat:0}])
      expect(occurrences(await h.assemble([wrong]),marker)).toBe(0)

    const brief=h.macro();expect(brief).toContain('Place: Harbor');expect(brief).not.toContain(marker)
    expect(h.state?.writerBrief).toBe(brief)
    // Host regex can change the content. Bind by both source fields, not by analyzing this input.
    const preset=[{role:'system' as const,content:brief},{...last,content:'A different rendered line.'}]
    // The normal host can save an empty assistant target before assembling the prompt.
    h.send('assistant','')
    const prompt=await h.assemble(preset)
    expect(occurrences(prompt,brief)).toBe(1);expect(occurrences(prompt,marker)).toBe(1)
    expect(occurrences(await h.assemble(prompt),marker)).toBe(1)
    await h.stop('writer')
    expect(occurrences(await h.assemble(preset),marker)).toBe(0)
    h.event(candidate) // Duplicate user notification, not a second send.
    expect(occurrences(await h.assemble(preset),marker)).toBe(0)
  })
})

test('a manual request after a stopped prompt waits for a genuine send and overrides the automatic cooldown once',async()=>{
  const rows=seed()
  await withHost(rows,{},async h=>{
    const spent=h.send('user','I see.')
    expect(occurrences(await h.assemble([history(spent)],{isDryRun:false}),marker)).toBe(1)
    await h.stop('interrupted')
    expect(occurrences(await h.assemble([history(spent)]),marker)).toBe(0)
    const reply=h.send('assistant',beat)
    await h.request()
    const candidate=row(reply.index_in_chat+1,'user','I see.')
    for (const r of [spent,reply,candidate]) expect(occurrences(await h.assemble([history(r)]),marker)).toBe(0)
    const last=history(h.send('user',candidate.content))
    expect(occurrences(await h.assemble([last],{dryRun:false,generationType:'regenerate'}),marker)).toBe(0)
    expect(occurrences(await h.assemble([last]),marker)).toBe(1)
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
    h.send('assistant',beat)
    const later=h.send('user','I see.')
    expect(occurrences(await h.assemble([history(later)]),marker)).toBe(0)
  })
})

test('requesting a manual nudge immediately after STOP cannot spend the same saved row twice',async()=>{
  await withHost(seed(),{},async h=>{
    const last=history(h.send('user','I see.'))
    expect(occurrences(await h.assemble([last]),marker)).toBe(1)
    await h.stop('stopped');await h.request()
    expect(occurrences(await h.assemble([last],{dryRun:false,generationType:'regenerate'}),marker)).toBe(0)
    expect(occurrences(await h.assemble([last]),marker)).toBe(0)
  })
})

test('Keep this pace cancels a queued manual request before its target send',async()=>{
  await withHost(seed(0),{},async h=>{
    await h.request();await h.snooze()
    for(let i=0;i<4;i++) {
      if(i)h.send('assistant',beat)
      // Long replies keep automatic placement out of this test, including after snooze expires.
      const last=h.send('user',baseline)
      expect(occurrences(await h.assemble([history(last)]),marker)).toBe(0)
    }
  })
})

for (const [name,boundary] of [['pace','Please keep this pace.'],['boundary','Stop.']]) {
  test(`a recent user ${name} request vetoes a manual nudge`,async()=>{
    await withHost(seed(),{},async h=>{
      await h.request()
      const last=h.send('user',boundary)
      expect(occurrences(await h.assemble([history(last)]),marker)).toBe(0)
      h.send('assistant',beat)
      // An explicit request after the boundary must respect it too.
      await h.request()
      const next=h.send('user','I see.')
      expect(occurrences(await h.assemble([history(next)]),marker)).toBe(0)
    })
  })
}

test('an empty chat and the first saved turn cannot place a note from raw prompt text',async()=>{
  await withHost([],{},async h=>{
    const raw=seed().map(r=>({role:r.role,content:r.content}))
    raw.push({role:'user',content:'I see.'})
    expect(occurrences(await h.assemble(raw),marker)).toBe(0)
    const first=h.send('user','I see.');await wait('first saved turn',()=>h.state?.waitingForFirstMessage===false)
    expect(occurrences(await h.assemble([...raw,history(first)]),marker)).toBe(0)
  })
})

for(const [label,opts] of Object.entries({Off:{scenePulseMode:'off'},Observe:{scenePulseMode:'observe'},'Master off':{enabled:false},'autoInject off':{autoInject:false}} as const)) {
  test(`${label}: the same saved loop places no writer note`,async()=>{
    await withHost(seed(),opts,async h=>{
      const last=h.send('user','I see.')
      if(label==='Observe' || label==='autoInject off') {
        await wait('visible assessment',()=>h.pulse?.band==='repeating');expect(h.pulse?.suggestion).toBeTruthy()
      }
      expect(occurrences(await h.assemble([history(last)]),marker)).toBe(0)
      expect(h.macro()).not.toContain(marker)
    })
  })
}

test('Keep this pace suppresses an already eligible turn and the next two eligible sends',async()=>{
  await withHost(seed(),{},async h=>{
    for(let i=0;i<=2;i++) {
      if(i)h.send('assistant',beat)
      const last=h.send('user','I see.')
      expect(h.pulse?.band).toBe('repeating')
      if(!i)await h.snooze()
      h.event(last)
      expect(occurrences(await h.assemble([history(last)]),marker)).toBe(0)
    }
  })
})

test('navigating to a different swipe breaks the repeated beat on the next saved user send',async()=>{
  const rows=seed(), reply=rows.at(-1)!, alternate='A gull drops a green button beside the chart.'
  reply.swipes.push(alternate);reply.swipe_dates.push(reply.send_date+1)
  await withHost(rows,{},async h=>{
    // Without navigation this same fixture detects repetition on the third short answer.
    h.swipe(reply,1)
    await wait('selected history ready',()=>h.pulse?.band==='steady')
    const last=h.send('user','I see.')
    expect(h.pulse?.band).toBe('steady');expect(h.pulse?.suggestion).toBeNull()
    expect(occurrences(await h.assemble([history(last)]),marker)).toBe(0)
  })
})

test('a normal staged assistant row contributes its edited prose, not the blank placeholder',async()=>{
  const rows=seed();rows.pop() // The host now stages and completes the third beat live.
  await withHost(rows,{},async h=>{
    const staged=h.send('assistant','')
    h.edit(staged,beat)
    await wait('completed history ready',()=>h.pulse?.band==='steady')
    const last=h.send('user','I see.')
    expect(h.pulse?.band).toBe('repeating')
    expect(occurrences(await h.assemble([history(last)]),marker)).toBe(1)
  })
})

test('hidden and nonstory user sends cannot authorize or supply the third short reply',async()=>{
  await withHost(seed(),{},async h=>{
    for(const extra of [{hidden:true},{is_system:true}]) {
      const ignored=h.send('user','I see.',extra)
      expect(h.pulse?.band).toBe('steady')
      expect(occurrences(await h.assemble([history(ignored)]),marker)).toBe(0)
    }
    const last=h.send('user','I see.')
    expect(h.pulse?.band).toBe('repeating')
    expect(occurrences(await h.assemble([history(last)]),marker)).toBe(1)
  })
})

test('swipes, edits, duplicates and dry runs do not shorten the three-send snooze',async()=>{
  // Start earlier in the baseline so the third and fourth sends still have a longer baseline to compare.
  const rows=seed(0), reply=rows.at(-1)!
  reply.swipes.push('The hinges creak on the harbor gate.');reply.swipe_dates.push(reply.send_date+1)
  await withHost(rows,{},async h=>{
    const initial=h.send('user',baseline);await h.snooze()
    expect(occurrences(await h.assemble([history(initial)]),marker)).toBe(0)
    // The selected alternative and the edited user text are saved in place. Neither is a new user row.
    const paused=h.pulse!.delivery
    h.swipe(reply,1);await wait('assessed swipe',()=>h.pulse?.band==='steady');expect(h.pulse!.delivery).toBe(paused)
    h.edit(initial,baseline+' I fold the map.');await wait('assessed edit',()=>h.pulse?.band==='steady');expect(h.pulse!.delivery).toBe(paused)
    for(let i=1;i<=4;i++) {
      const a=h.send('assistant',beat), pending=row(a.index_in_chat+1,'user','I see.')
      h.event(pending,{isDryRun:true})
      const last=h.send('user','I see.');h.event(last)
      if(i>=3)expect(h.pulse?.band).toBe('repeating')
      expect(occurrences(await h.assemble([history(last)]),marker)).toBe(i===4?1:0)
    }
  })
})
