// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import type {SpindleAPI} from 'lumiverse-spindle-types'
import {emptyState, type BackendMessage, type FrontendMessage} from '../src/shared'
import {TurnGate, storyRole, committedReply, latestSavedUserBefore, savedUserTurn} from '../src/backend/turn-gate'
import {readTurns, sameHistory, savedPersonaContext} from '../src/backend/scan'

const row=(id:string, is_user:boolean, content:string, index_in_chat:number, extra:Record<string,unknown>={})=>({id,is_user,name:is_user?'Player':'Guide',content,index_in_chat,extra,role:is_user?'user':'assistant'})
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
const until=async(fn:()=>boolean)=>{for(let i=0;i<350;i++){if(fn())return;await pause(10)}expect(fn()).toBe(true)}

const user={...row('sent',true,'A note',3,{persona_id:'fox'}),chat_id:'home',name:'Fenn'}

test('only a genuine saved user row proves input; a text send with media still counts',()=>{
  expect(savedUserTurn('home',{...user,role:undefined,extra:{attachments:[{}]}})).toBe(true)
  for(const patch of [{chat_id:'away'},{id:' '},{name:' '},{content:' '},{role:'assistant'},{is_user:undefined},{is_user:false},
    {index_in_chat:-1},{index_in_chat:1.5},{hidden:true},{extra:{is_system:true}},{extra:{role:'tool'}},
    {extra:{spindle_role:'user'}},{extra:{greeting:true}},{extra:{_loom_inject:true}},{extra:{hidden:true}},
    {extra:{attachments:[{}]},content:'(attached)'}]) expect(savedUserTurn('home',{...user,...patch})).toBe(false)
})

// Model the host contract: pages use row offsets; indices can have gaps after deletes.
function historyApi(rows:unknown[], lean:boolean, reads:{tail?:number;offset?:number}[]=[]) {
  return {permissions:{has:()=>true},host:{capabilities:{'chat-lean-messages-v1':lean}},chat:{getMessages:async(_id:string,o?:{tail?:number;limit?:number;offset?:number;includeExtra?:boolean})=>{
    reads.push(o??{});if(o) expect(o.includeExtra).toBe(true)
    return o?.tail ? rows.slice(-o.tail) : rows.slice(o?.offset,(o?.offset??0)+(o?.limit??rows.length))
  }}} as unknown as SpindleAPI
}

test('short scan fallback finds the latest genuine user strictly before the reply, even outside the tail',async()=>{
  const rows=Array.from({length:320},(_,i)=>({...row(`r${i}`,false,'reply', i*10),chat_id:'home'}))
  for (const [at,id] of [[2,'first'],[132,'second'],[160,'boundary'],[254,'future']] as const) rows[at]={...user,id,index_in_chat:at*10}
  rows[150]={...user,index_in_chat:1500,chat_id:'elsewhere'}
  rows[155]={...user,index_in_chat:1550,extra:{spindle_role:'user'}}
  for (const lean of [true,false]) {
    const reads:{tail?:number;offset?:number}[]=[], api=historyApi(rows,lean,reads)
    expect(await latestSavedUserBefore(api,'home',1600)).toEqual({id:'second',index_in_chat:1320,speaker:'Fenn',personaId:'fox'})
    if (lean) expect(reads.map(o=>o.offset??'tail')).toEqual(['tail',0,128])
    expect(await latestSavedUserBefore(api,'home',20)).toBeNull()
    expect(await latestSavedUserBefore(api,'home',3000)).toMatchObject({id:'future'})
    const gate=new TurnGate();await gate.check(api,'home');expect(gate.first?.id).toBe('first')
    expect(await committedReply(api,'home',gate,'r3')).toBe(true)
  }
})

test('history uses each saved name; persona-only and name-only changes invalidate a snapshot',async()=>{
  for (const lean of [true,false]) {
    const legacy={...user,id:'legacy',index_in_chat:4,name:'Avery',extra:{}}, bogus={...user,id:'runtime',extra:{spindle_role:'user'}}
    const api=historyApi([user,legacy,bogus,{...user,chat_id:'other'}],lean)
    for (const full of [true,false]) {
      const turns=await readTurns(api,'home',4,full)
      expect(turns.map(t=>[t.id,t.speaker,t.personaId])).toEqual([['sent','Fenn','fox'],['legacy','Avery',undefined]])
      expect(turns[0]).not.toHaveProperty('extra')
      for(const change of [{speaker:'Wolf'},{personaId:'wolf'}]) expect(sameHistory(turns,[{...turns[0],...change},turns[1]])).toBe(false)
    }
  }
})

test('saved persona lookup uses the owner and the saved ID; without a matching card use only the saved name',async()=>{
  const calls:string[][]=[];let granted=true
  const api={permissions:{has:()=>granted},personas:{get:async(id:string,uid:string)=>{
    calls.push([id,uid]);if (id==='deleted') throw Error('Not found')
    return {id:id==='wrong'?'another':id,name:'Renamed card',title:'Scout',description:'fox card'}
  }}} as unknown as SpindleAPI
  const ctx=(personaId?:string)=>savedPersonaContext(api,'owner',{speaker:'Fenn',personaId})
  expect(await ctx('fox')).toEqual({name:'Fenn',title:'Scout',description:'fox card'})
  for(const id of ['deleted','wrong',undefined]) expect(await ctx(id)).toEqual({name:'Fenn'})
  granted=false;expect(await ctx('fox')).toEqual({name:'Fenn'})
  expect(calls).toEqual([['fox','owner'],['deleted','owner'],['wrong','owner']])
})

test('cold gates verify stored roles outside the scan tail; another chat cannot arm this chat',async()=>{
  const old=Array.from({length:400},(_,i)=>row(String(i),false,'Assistant',i));old[139]=row('u',true,'Hello',139)
  const cold=[row('a',false,'Greeting',0),row('s',false,'System',1,{spindle_role:'system'}),row('file',true,'(attached)',2,{attachments:[{}]})]
  const pages:string[]=[]
  const api={permissions:{has:()=>true},host:{capabilities:{'chat-lean-messages-v1':1}},chat:{getMessages:async(id:string,o:{offset:number;limit:number;tail?:number})=>{pages.push(`${id}:${o.offset}`);const rows=(id==='old'?old:cold).map(m=>({...m,chat_id:id}));return o.tail ? rows.slice(-o.tail) : rows.slice(o.offset,o.offset+o.limit)}}} as unknown as SpindleAPI
  const a=new TurnGate(),b=new TurnGate();await a.check(api,'old');await b.check(api,'cold')
  expect(a.first).toEqual({id:'u',index:139});expect(b.armed).toBe(false);expect(pages).toEqual(['old:0','old:128','cold:0'])
  expect(await committedReply(api,'old',a,'138')).toBe(false);expect(await committedReply(api,'old',a,'140')).toBe(true)
  expect(storyRole(row('mixed',true,'Here is my note',2,{attachments:[{}]}))).toBe('user')
})

test('greeting and drafts cannot arm; a selector change during a scan does not replace the saved speaker or start a second scan',async()=>{
  const events=new Map<string,(p:unknown,u:string)=>void>(), macros=new Map<string,(ctx:{chatId:string})=>string>(), messages:BackendMessage[]=[],warn:string[]=[]
  const uid='owner',id='newChat',other='oldChat',meta={active_persona_id:'human'},selected:string[]=[]
  const greeting=row('greeting',false,'<scene><location>Wrong greeting data</location></scene>',0)
  const rows:Record<string,ReturnType<typeof row>[]>={[id]:[greeting],[other]:[row('uOld',true,'Old text',0,{persona_id:'human'}),row('aOld',false,'Old answer',1)]}
  const legacy={...emptyState(id),scene:{...emptyState(id).scene,location:'Saved manual note'}}
  const old={...emptyState(other),scene:{...emptyState(other).scene,location:'Other chat journal'}}
  const files=new Map<string,unknown>([[`chats/${id}.json`,legacy],[`chats/${other}.json`,old]])
  let writeCount=0, frontend!:(p:FrontendMessage,uid:string)=>void,intercept!:(m:unknown[],c:unknown)=>Promise<unknown>,release!:()=>void
  const payloads:string[]=[],requests:string[]=[]
  const api={permissions:{has:()=>true,onChanged:()=>{}},host:{capabilities:{'chat-lean-messages-v1':1}},log:{warn:(s:string)=>warn.push(s),info:()=>{}},on:(name:string,fn:(p:unknown,u:string)=>void)=>{events.set(name,fn);return ()=>{}},storage:{getJson:async()=>null},
    userStorage:{exists:async(p:string)=>files.has(p),getJson:async(p:string)=>files.get(p),setJson:async(p:string,v:unknown)=>{if(p===`chats/${id}.json`)writeCount++;files.set(p,structuredClone(v))}},
    chats:{getActive:async()=>({id}),get:async(chat:string,u:string)=>u!==uid||!rows[chat]?null:{id:chat,metadata:chat===id?{...meta}:{active_persona_id:'human'}}},
    chat:{getMessages:async(chat:string,o?:{offset?:number;limit?:number;tail?:number})=>{const r=rows[chat].map(m=>({...m,chat_id:chat}));return structuredClone(o?.tail?r.slice(-o.tail):r.slice(o?.offset,(o?.offset??0)+(o?.limit??r.length))) }},
    personas:{getActive:async()=>{throw new Error('Global persona read')},get:async(p:string,u:string)=>{expect(u).toBe(uid);selected.push(p);return {id:p,name:p,description:`${p} description`}}},
    connections:{list:async()=>[{id:'test',model:'fixture',is_default:true}]},generate:{quiet:async(r:{messages:{content:string}[]})=>{payloads.push(r.messages[1].content);const n=payloads.length;if(n===1)await new Promise<void>(resolve=>{release=resolve});return {content:JSON.stringify({scene:{location:'Saved scan'}})}}},
    imageGen:{generate:async()=>{requests.push('image');return {imageId:'image'}}},registerMacro:(m:{name:string;handler:(c:{chatId:string})=>string})=>macros.set(m.name,m.handler),registerInterceptor:(cb:typeof intercept)=>{intercept=cb;return ()=>{}},onFrontendMessage:(fn:typeof frontend)=>{frontend=fn},sendToFrontend:(m:BackendMessage)=>messages.push(m)}
  const fire=(name:string,p:Record<string,unknown>,chatId=id)=>events.get(name)!({chatId,...p,...(typeof p.message==='object' && {message:{chat_id:chatId,...p.message}})},uid)
  const macro=(chatId:string)=>macros.get('li_tracker')!({chatId})
  const ctx={userId:uid,chatId:id,generationType:'normal',isDryRun:true}
  Object.assign(globalThis,{spindle:api})
  try {
    // Give this worker fixture its own module instance, even in a combined bun test run.
    const entry='../src/backend.ts?turn-gate-fixture';await import(entry)
    fire('CHAT_SWITCHED',{},other);await until(()=>macro(other).includes('Other chat journal'))
    fire('CHAT_SWITCHED',{});await until(()=>messages.some(m=>m.type==='state'&&m.chatId===id&&m.waitingForFirstMessage===true))
    fire('MESSAGE_SENT',{message:greeting});fire('GENERATION_STARTED',{generationId:'g0',generationType:'normal',targetMessageId:greeting.id,targetSwipeId:0});fire('MESSAGE_EDITED',{message:greeting})
    frontend({type:'rescan'},uid);await pause(20);expect(macro(id)).toBe('');expect(await intercept([{role:'user',content:'Preview text'}],ctx)).toEqual([{role:'user',content:'Preview text'}]);expect(selected).toEqual([])
    fire('MESSAGE_SENT',{isDryRun:true,message:row('draft',true,'Preview',1,{persona_id:'human'})});await pause(10);expect(macro(id)).toBe('')
    meta.active_persona_id='furry';const user={...row('user',true,'Real send',1,{persona_id:'furry'}),name:'Fenn'};rows[id].push(user);fire('MESSAGE_SENT',{message:user})
    // Delayed notifications for the earlier greeting must not scan it after activation.
    fire('MESSAGE_SENT',{message:greeting});fire('GENERATION_ENDED',{generationId:'g0',generationType:'normal',messageId:greeting.id,content:greeting.content});await pause(900)
    expect(payloads).toEqual([]);expect(selected).toEqual([]);expect(requests).toEqual([]);expect(writeCount).toBe(0);expect(files.get(`chats/${id}.json`)).toEqual(legacy)
    const reply=row('reply',false,'We meet outside.',2);rows[id].push(reply);fire('MESSAGE_SENT',{message:reply});await until(()=>payloads.length===1)
    expect(payloads[0]).toContain('furry description');expect(payloads[0]).not.toContain('Wrong greeting data');expect(payloads[0]).not.toContain('Other chat journal');expect(selected).toEqual(['furry'])
    const persona=JSON.parse(JSON.parse(payloads[0]).cardContext).persona
    expect(persona.name).toBe('Fenn')
    // Changing the selector does not reattribute an already saved turn.
    meta.active_persona_id='newPersona';events.get('CHAT_CHANGED')?.({chatId:id,chat:{id,metadata:{...meta}},changedFields:['metadata']},uid)
    release();await until(()=>macro(id).includes('Saved scan'));await pause(900)
    expect(payloads).toHaveLength(1);expect(selected.every(p=>p==='furry')).toBe(true)
    expect(macro(other)).toContain('Other chat journal');expect(writeCount).toBe(1);expect(warn).toEqual([])
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
},10000)
