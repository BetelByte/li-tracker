// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import {correctionRows, type CorrectionCommand} from '../src/corrections'
import {emptyState, DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage, type TrackerState} from '../src/shared'
import type { Turn } from '../src/backend/scan'

test('account journal: first-turn gate, stale scan, unchanged-history retry and chat-scoped writes',async()=>{
  const uid='owner', chat='journal-a', other='journal-b', p=`${uid}:chats/${chat}.json`
  const initial: TrackerState = {...emptyState(chat),personaStats:[{id:'rank',label:'Rank',value:'Cadet'},{id:'fleet',label:'Fleet',value:'Third'}],stats:[{id:'health',label:'Health',value:55}]}
  const source = '<json>{"personaStats":[{"id":"rank","label":"Rank","value":"Cadet"},{"id":"fleet","label":"Fleet","value":"Third"}],"npcs":[{"name":"Pilot"}]}</json>'
  const turns:Turn[]=[{id:'greeting',role:'assistant',content:'Opening message',index_in_chat:0}]
  const storage=new Map<string,unknown>([[p,initial],[uid+':settings.json',{...DEFAULT_SETTINGS,scanMode:'sidecar',scanDepth:3}]])
  const events=new Map<string,(event:unknown,user:string)=>void>(), replies:BackendMessage[]=[]
  let active=chat, frontend!:(m:FrontendMessage,uid:string)=>void, providerCalls=0, release:()=>void=()=>{}, pauseActiveCheck=false, checking=false, releaseCheck:()=>void=()=>{}
  const saved=()=>storage.get(p) as TrackerState
  const wait=async(f:()=>boolean)=>{const end=Date.now()+3500;while(!f() && Date.now()<end) await new Promise(r=>setTimeout(r,5));expect(f()).toBe(true)}
  const queries:{cardContext:string;selectedHistory:string[]}[]=[]
  const api={permissions:{has:(permission:string)=>permission!=='characters',onChanged:()=>{}},host:{capabilities:{}},frontendCapabilities:{declare:()=>{}},log:{info:()=>{},warn:()=>{}},registerMacro:()=>{},registerInterceptor:()=>()=>{},on:(e:string,h:(p:unknown,u:string)=>void)=>{events.set(e,h);return ()=>{}},storage:{getJson:async()=>null},userStorage:{exists:async(path:string,u:string)=>storage.has(u+':'+path),getJson:async(path:string,o:{userId:string})=>structuredClone(storage.get(o.userId+':'+path)),setJson:async(path:string,x:unknown,o:{userId:string})=>{storage.set(o.userId+':'+path,structuredClone(x))}},chats:{get:async(id:string,u:string)=>u===uid && [chat,other].includes(id)?{id}:null,getActive:async(u:string)=>{if(pauseActiveCheck){checking=true;await new Promise<void>(r=>{releaseCheck=r});pauseActiveCheck=false}return {id:u===uid?active:other}}},chat:{getMessages:async()=>structuredClone(turns)},personas:{get:async(id:string,user:string)=>id==='turn-persona' && user===uid?{id,name:'Stored turn persona'}:null},connections:{list:async()=>[{id:'fake',model:'fake'}]},generate:{quiet:async(r:{messages:{content:string}[]})=>{queries.push(JSON.parse(r.messages[1].content));if(++providerCalls===1)await new Promise<void>(r=>{release=r});return {content:'{"personaStats":[{"id":"rank","label":"Rank","value":"Stale"}]}'}}},onFrontendMessage:(cb:typeof frontend)=>{frontend=cb},sendToFrontend:(m:BackendMessage)=>{replies.push(m)}}
  const boot=async(suffix:string)=>{await import(`../src/backend.ts?correction-test-${suffix}`);replies.length=0;frontend({type:'get_state'},uid);await wait(()=>replies.some(m=>m.type==='state' && m.chatId===chat && !!m.state))}
  const edit=(command:CorrectionCommand)=>frontend(command,uid)
  const cmd=(operation:'delete'|'edit',requestId:string):CorrectionCommand=>({type:'correct_record',section:'personaStats',chatId:chat,requestId,operation,id:'rank',before:correctionRows(saved(),'personaStats').find(r=>r.id==='rank')?.before??null,fields:operation==='edit'?{value:'Captain'}:{}})
  const ack=(id:string)=>replies.find(m=>m.type==='correction_result' && m.requestId===id)
  const rescan=async()=>{replies.length=0;frontend({type:'rescan'},uid);await wait(()=>replies.some(m=>m.type==='scan_status' && m.status.phase==='idle'))}
  Object.assign(globalThis,{spindle:api})
  try {
    await boot('first')
    edit(cmd('edit','before-user'));await wait(()=>!!ack('before-user'))
    expect(ack('before-user')).toMatchObject({error:null});expect(saved().personaStats[0].value).toBe('Captain')
    events.get('MESSAGE_SENT')!({chatId:chat,message:turns[0]},uid)
    frontend({type:'rescan'},uid);await new Promise(r=>setTimeout(r,850))
    expect(replies.findLast(m=>m.type==='state')).toMatchObject({waitingForFirstMessage:true})
    expect(replies.some(m=>m.type==='scan_status')).toBe(false);expect(providerCalls).toBe(0)
    const user={id:'user-1',role:'user' as const,content:'We arrive.',index_in_chat:1,extra:{persona_id:'turn-persona'}}
    turns.push(user);events.get('MESSAGE_SENT')!({chatId:chat,message:user},uid)
    await wait(()=>replies.some(m=>m.type==='state' && m.waitingForFirstMessage===false))
    const reply:Turn={id:'asst-1',role:'assistant',content:source,index_in_chat:3}
    turns.push({id:'sys',role:'system',content:'Not story',index_in_chat:2},reply)
    events.get('MESSAGE_SENT')!({chatId:chat,message:reply},uid);await wait(()=>providerCalls===1)
    expect(JSON.parse(queries[0].cardContext).persona?.name).toBe('Stored turn persona')
    expect(queries[0].selectedHistory).toEqual(['user: We arrive.',`assistant: ${source}`])
    edit({...cmd('edit','edit-two'),id:'fleet',before:correctionRows(saved(),'personaStats')[1].before,fields:{value:'First'}});await wait(()=>!!ack('edit-two'))
    edit(cmd('delete','delete-one'));await wait(()=>!!ack('delete-one'));expect(saved().personaStats.map(r=>r.id)).toEqual(['fleet'])
    release();await wait(()=>replies.some(m=>m.type==='scan_status' && m.status.phase==='idle'));expect(saved().personaStats.map(r=>r.value)).toEqual(['First'])
    expect(saved().scan.lastAt).toBe(initial.scan.lastAt) // The stale result did not commit.
    await wait(()=>providerCalls===2 && !!saved().scan.lastAt) // Automatic retry, same history.
    expect(saved().personaStats.map(r=>[r.id,r.value])).toEqual([['fleet','First']])
    frontend({type:'save_settings',settings:{scanMode:'harvest'}},uid);await wait(()=>(storage.get(uid+':settings.json') as {scanMode:string}).scanMode==='harvest')
    await boot('second');await rescan()
    expect(saved().personaStats.map(r=>[r.id,r.value])).toEqual([['fleet','First']]);expect(saved().stats).toEqual(initial.stats);expect(saved().npcs[0].name).toBe('Pilot')
    const drawer=replies.findLast(m=>m.type==='state');expect(drawer?.type==='state' && drawer.state).not.toHaveProperty('_journalCorrections')
    turns.push({id:'asst-2',role:'assistant',index_in_chat:4,content:source.replace('Cadet','Captain')});await rescan();expect(saved().personaStats.find(r=>r.id==='rank')?.value).toBe('Captain')
    // Change the host selection while the edit waits for its last scope check.
    pauseActiveCheck=true;edit(cmd('delete','late'));await wait(()=>checking);active=other;events.get('CHAT_SWITCHED')?.({chatId:other},uid);releaseCheck()
    await wait(()=>!!ack('late'));expect(ack('late')).toMatchObject({type:'correction_result',chatId:chat,error:expect.any(String)})
    expect(saved().personaStats.find(r=>r.id==='rank')?.value).toBe('Captain');expect(storage.has(`${uid}:chats/${other}.json`)).toBe(false)
    frontend(cmd('delete','foreign'),'other-account');await wait(()=>!!ack('foreign'));expect(ack('foreign')).toMatchObject({error:expect.any(String)});expect(storage.has(`other-account:chats/${chat}.json`)).toBe(false)
    expect(providerCalls).toBe(2)
  } finally {release();releaseCheck();Reflect.deleteProperty(globalThis,'spindle')}
},10000)
