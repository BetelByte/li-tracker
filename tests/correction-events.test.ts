// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import {correctionRows, type CorrectionCommand} from '../src/corrections'
import {emptyState, DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage, type TrackerState} from '../src/shared'

test('correct_record updates the brief and survives a delayed scan and restart on unchanged evidence',async()=>{
  const uid='owner', chat='journal-a', other='journal-b', path=`${uid}:chats/${chat}.json`
  const initial:TrackerState={...emptyState(chat), secrets:[{id:'cargo',topic:'Sealed cargo',holder:'Pilot',knows:[],unaware:[],detail:'Hidden charts',revealed:false}], personaStats:[{id:'rank',label:'Rank',value:'Cadet'},{id:'fleet',label:'Fleet',value:'Third'}], stats:[{id:'health',label:'Health',value:55}]}
  const stale={scene:{location:'Dock',weather:'Mist'},personaStats:initial.personaStats,npcs:[{name:'Pilot'}]}
  const source=`<json>${JSON.stringify(stale)}</json>`
  const row=(id:string,role:'assistant'|'system'|'user',content:string,index_in_chat:number,extra={})=>({id,chat_id:chat,role,content,index_in_chat,extra,is_user:role==='user',name:role==='user'?'Stored turn persona':'Mara'})
  const turns=[row('greeting','assistant','Opening message',0)]
  const records=new Map<string,unknown>([[path,initial],[uid+':settings.json',{...DEFAULT_SETTINGS,scanMode:'sidecar',scanDepth:3,promptOutput:'brief'}]])
  const saved=()=>records.get(path) as TrackerState
  const events=new Map<string,(event:unknown,user:string)=>void>(), macros=new Map<string,(ctx:{chatId:string})=>string>()
  const messages:{message:BackendMessage;user:string}[]=[], warnings:string[]=[]
  let active=chat, frontend!:(m:FrontendMessage,uid:string)=>void, providerCalls=0, pauseActiveCheck=false, checking=false
  const lateScan=Promise.withResolvers<void>(), activeCheck=Promise.withResolvers<void>()
  const queries:{cardContext:string;selectedHistory:string[]}[]=[], personaReads:string[][]=[]
  let selector='turn-persona'
  const api={
    permissions:{has:(permission:string)=>permission!=='characters',onChanged:()=>{}},host:{capabilities:{}},frontendCapabilities:{declare:()=>{}},
    log:{info:()=>{},warn:(s:string)=>warnings.push(s)}, registerInterceptor:()=>()=>{},
    registerMacro:(m:{name:string;handler:(ctx:{chatId:string})=>string})=>macros.set(m.name,m.handler),
    on:(e:string,h:(p:unknown,u:string)=>void)=>{events.set(e,h);return ()=>{}},storage:{getJson:async()=>null},
    userStorage:{exists:async(p:string,u:string)=>records.has(u+':'+p),getJson:async(p:string,o:{userId:string})=>structuredClone(records.get(o.userId+':'+p)),
      setJson:async(p:string,x:unknown,o:{userId:string})=>{records.set(o.userId+':'+p,structuredClone(x))}},
    chats:{get:async(id:string,u:string)=>u===uid && [chat,other].includes(id)?{id,metadata:{active_persona_id:selector}}:null,getActive:async(u:string)=>{
      if(pauseActiveCheck){checking=true;await activeCheck.promise;pauseActiveCheck=false}return {id:u===uid?active:other}}},
    chat:{getMessages:async(id:string)=>id===chat?structuredClone(turns):[]},
    personas:{get:async(id:string,user:string)=>{personaReads.push([id,user]);return {id,name:'Renamed card',title:'Scout',description:`Card ${id}`}},
      getActive:async()=>{personaReads.push(['global']);return {id:'global'}}, list:async()=>{personaReads.push(['list']);return []}},
    connections:{list:async()=>[{id:'fake',model:'fake'}]},generate:{quiet:async(r:{messages:{content:string}[]})=>{
      queries.push(JSON.parse(r.messages[1].content));if(++providerCalls===1)await lateScan.promise;return {content:JSON.stringify(stale)}}},
    onFrontendMessage:(cb:typeof frontend)=>{frontend=cb},sendToFrontend:(message:BackendMessage,user:string)=>{messages.push({message,user})},
  }
  const wait=async(label:string,f:()=>boolean)=>{const end=Date.now()+3500;while(!f()){
    if(Date.now()>end)throw new Error(`Timed out: ${label}. ${warnings.join('; ')}`);await new Promise(r=>setTimeout(r,5))}}
  const latest=()=>messages.findLast(m=>m.user===uid && m.message.type==='state')?.message as Extract<BackendMessage,{type:'state'}>|undefined
  const idle=()=>messages.filter(m=>m.user===uid && m.message.type==='scan_status' && m.message.status.phase==='idle').length
  const boot=async(suffix:string)=>{await import(`../src/backend.ts?correction-test-${suffix}`);messages.length=0;frontend({type:'get_state'},uid);await wait('owner journal',()=>latest()?.state?.chatId===chat)}
  const command=(operation:'delete'|'edit',requestId:string,section:CorrectionCommand['section'],id:string,fields:Record<string,string>={}):CorrectionCommand=>({
    type:'correct_record',section,chatId:chat,requestId,operation,id,before:correctionRows(latest()!.state!,section).find(r=>r.id===id)!.before,fields})
  const submit=async(cmd:CorrectionCommand, user=uid)=>{
    const result=()=>messages.find(m=>m.user===user && m.message.type==='correction_result' && m.message.requestId===cmd.requestId)?.message
    frontend(cmd,user);await wait(cmd.requestId,()=>!!result());return result()}
  const verifyBrief=()=>{
    expect(latest()?.writerBrief).toContain('Place: Public square');expect(latest()?.writerBrief).not.toContain('Dock')
    expect(latest()?.writerBrief).not.toMatch(/Sealed cargo|Hidden charts/);expect(latest()?.state?.secrets[0].revealed).toBe(false)
    expect(macros.get('li_brief')!({chatId:chat})).toBe(latest()!.writerBrief)
    expect(macros.get('li_tracker')!({chatId:chat})).toBe(latest()!.writerBrief)
    expect(saved().scene.location).toBe('Public square');expect(latest()?.state?.scene.location).toBe('Public square')
  }
  Object.assign(globalThis,{spindle:api})
  try {
    await boot('first')
    expect(await submit(command('edit','before-user','personaStats','rank',{value:'Captain'}))).toMatchObject({error:null})
    expect(saved().personaStats[0].value).toBe('Captain')
    events.get('MESSAGE_SENT')!({chatId:chat,message:turns[0]},uid)
    frontend({type:'rescan'},uid);await new Promise(r=>setTimeout(r,850))
    expect(latest()).toMatchObject({waitingForFirstMessage:true,writerBrief:''})
    expect(messages.some(m=>m.message.type==='scan_status')).toBe(false);expect(providerCalls).toBe(0)

    const user=row('user-1','user','We arrive.',1,{persona_id:'turn-persona'})
    turns.push(user);events.get('MESSAGE_SENT')!({chatId:chat,message:user},uid)
    await wait('first saved user turn',()=>latest()?.waitingForFirstMessage===false)
    selector='other-persona' // A selector change after the stored send does not change its author.
    const reply=row('asst-1','assistant',source,3)
    turns.push(row('sys','system','Not story',2),reply);events.get('MESSAGE_SENT')!({chatId:chat,message:reply},uid)
    await wait('pending side request',()=>providerCalls===1)
    expect(JSON.parse(queries[0].cardContext).persona).toEqual({name:'Stored turn persona',title:'Scout',description:'Card turn-persona'})
    expect(queries[0].selectedHistory).toEqual(['user (Stored turn persona): We arrive.',`assistant: ${source}`])
    expect(personaReads).toEqual([['turn-persona',uid]])

    const edit=command('edit','edit-fleet','personaStats','fleet',{value:'First'})
    expect(await submit(edit)).toMatchObject({error:null})
    expect(await submit({...edit,requestId:'old-token',fields:{value:'Wrong'}})).toMatchObject({error:expect.any(String)})
    expect(await submit(command('delete','delete-rank','personaStats','rank'))).toMatchObject({error:null})
    expect(await submit(command('edit','edit-place','scene','scene',{location:'Public square'}))).toMatchObject({error:null})
    verifyBrief()
    lateScan.resolve();await wait('discard stale response',()=>idle()>0);verifyBrief()
    expect(saved().scan.lastAt).toBe(initial.scan.lastAt)
    await new Promise(r=>setTimeout(r,900));expect(providerCalls).toBe(1)
    frontend({type:'rescan',chatId:chat,full:false},uid)
    await wait('deliberate rescan on unchanged history',()=>providerCalls===2 && !!saved().scan.lastAt)
    verifyBrief();expect(saved().scene.weather).toBe('Mist')
    expect(saved().personaStats.map(r=>[r.id,r.value])).toEqual([['fleet','First']])

    frontend({type:'save_settings',settings:{scanMode:'harvest'}},uid)
    await wait('harvest mode',()=>(records.get(uid+':settings.json') as {scanMode:string}).scanMode==='harvest')
    await boot('second');frontend({type:'rescan'},uid);await wait('restart rescan',()=>idle()===1)
    verifyBrief();expect(saved().stats).toEqual(initial.stats);expect(saved().npcs[0].name).toBe('Pilot')
    expect(saved().personaStats.map(r=>[r.id,r.value])).toEqual([['fleet','First']])
    expect(latest()?.state).not.toHaveProperty('_journalCorrections')
    // New evidence can update the corrected records. This is not a permanent lock.
    turns.push(row('asst-2','assistant',source.replace('Cadet','Captain'),4));frontend({type:'rescan'},uid)
    await wait('rescan changed history',()=>idle()===2);expect(saved().personaStats.find(r=>r.id==='rank')?.value).toBe('Captain')

    // A legacy user row has a saved name but no ID. Neither the old row nor the selector supplies its card.
    const readsBeforeLegacy=personaReads.length
    expect(personaReads.every(([id,owner])=>id==='turn-persona' && owner===uid)).toBe(true)
    turns.push({...row('legacy-user','user','Time to leave.',5),name:'Avery'},row('legacy-reply','assistant','The ferry leaves.',6))
    frontend({type:'save_settings',settings:{scanMode:'sidecar'}},uid)
    await wait('sidecar mode',()=>(records.get(uid+':settings.json') as {scanMode:string}).scanMode==='sidecar')
    frontend({type:'rescan'},uid);await wait('legacy row rescan',()=>idle()===3)
    expect(JSON.parse(queries.at(-1)!.cardContext).persona).toEqual({name:'Avery'})
    expect(queries.at(-1)!.selectedHistory).toContain('user (Avery): Time to leave.')
    expect(personaReads).toHaveLength(readsBeforeLegacy)

    const remove=command('delete','late','personaStats','rank'), before=structuredClone(records)
    pauseActiveCheck=true;const pending=submit(remove);await wait('last active chat check',()=>checking)
    active=other;events.get('CHAT_SWITCHED')!({chatId:other},uid);activeCheck.resolve()
    expect(await pending).toMatchObject({chatId:chat,error:expect.any(String)})
    expect(await submit({...remove,requestId:'foreign'},'other-account')).toMatchObject({chatId:chat,error:expect.any(String)})
    expect(records).toEqual(before);expect(providerCalls).toBe(3)
  } finally {lateScan.resolve();activeCheck.resolve();Reflect.deleteProperty(globalThis,'spindle')}
},12000)
