// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import type {SpindleAPI} from 'lumiverse-spindle-types'
import {emptyState, type BackendMessage, type FrontendMessage} from '../src/shared'
import {TurnGate, storyRole, committedReply} from '../src/backend/turn-gate'

const row=(id:string, is_user:boolean, content:string, index_in_chat:number, extra:Record<string,unknown>={})=>({id,is_user,content,index_in_chat,extra,role:is_user?'user':'assistant'})
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
const until=async(fn:()=>boolean)=>{for(let i=0;i<350;i++){if(fn())return;await pause(10)}expect(fn()).toBe(true)}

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

test('greeting, switch from human to furry, first send, committed reply; stale persona neither saves nor leaks across chats',async()=>{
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
    connections:{list:async()=>[{id:'test',model:'fixture',is_default:true}]},generate:{quiet:async(r:{messages:{content:string}[]})=>{payloads.push(r.messages[1].content);const n=payloads.length;if(n===1)await new Promise<void>(resolve=>{release=resolve});return {content:JSON.stringify({scene:{location:n===1?'Stale scan':'Correct scan'}})}}},
    imageGen:{generate:async()=>{requests.push('image');return {imageId:'image'}}},registerMacro:(m:{name:string;handler:(c:{chatId:string})=>string})=>macros.set(m.name,m.handler),registerInterceptor:(cb:typeof intercept)=>{intercept=cb;return ()=>{}},onFrontendMessage:(fn:typeof frontend)=>{frontend=fn},sendToFrontend:(m:BackendMessage)=>messages.push(m)}
  const fire=(name:string,p:Record<string,unknown>,chatId=id)=>events.get(name)!({chatId,...p},uid)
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
    meta.active_persona_id='furry';const user=row('user',true,'Real send',1,{persona_id:'furry'});rows[id].push(user);fire('MESSAGE_SENT',{message:user})
    // Delayed notifications for the earlier greeting must not scan it after activation.
    fire('MESSAGE_SENT',{message:greeting});fire('GENERATION_ENDED',{generationId:'g0',generationType:'normal',messageId:greeting.id,content:greeting.content});await pause(900)
    expect(payloads).toEqual([]);expect(selected).toEqual([]);expect(requests).toEqual([]);expect(writeCount).toBe(0);expect(files.get(`chats/${id}.json`)).toEqual(legacy)
    const reply=row('reply',false,'We meet outside.',2);rows[id].push(reply);fire('MESSAGE_SENT',{message:reply});await until(()=>payloads.length===1)
    expect(payloads[0]).toContain('furry description');expect(payloads[0]).not.toContain('Wrong greeting data');expect(payloads[0]).not.toContain('Other chat journal');expect(selected).toEqual(['furry'])
    // The host override changes while the side model runs. Reject its result. The old user row no longer proves the new selection.
    meta.active_persona_id='newPersona';release();await until(()=>payloads.length===2 && writeCount>0)
    expect(payloads[1]).not.toContain('furry description');expect(macro(id)).toContain('Correct scan');expect(macro(other)).toContain('Other chat journal');expect(writeCount).toBe(1);expect(warn).toEqual([])
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
},10000)
