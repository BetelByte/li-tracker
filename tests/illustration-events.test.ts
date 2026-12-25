// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import type { ImageGenConnectionDTO } from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, type BackendMessage,type FrontendMessage,type TrackerToggles} from '../src/shared'
import { profileBinding } from '../src/backend/image-provider'

test('1.3.0 stages, edits, then commits a normal reply: one automatic image, saved for its chat with no drawer',async()=>{
  const uid='owner',id='chat',records=new Map<string,unknown>(),messages:BackendMessage[]=[],warn:string[]=[],requests:unknown[]=[]
  const events=new Map<string,(p:unknown,u:string)=>void>(),normal={chatId:id,generationId:'gen',generationType:'normal'}
  const profile:ImageGenConnectionDTO={id:'local',name:'Local',provider:'custom_openai',model:'test',api_url:'http://localhost:9000/v1',default_parameters:{},metadata:{},has_api_key:false,is_default:true,created_at:1,updated_at:1}
  // Event rows from chats.service are Message, with is_user but no `role`. WorkerHost adds `role` to chat.getMessages results only.
  const content='<scene><location>Courtyard</location></scene>\nMara lifts the lantern.', row={id:'msg',chat_id:id,is_user:false,name:'Mara',content,swipe_id:0,swipes:[content],index_in_chat:1,extra:{character_id:'char',reasoning:'Never send this thought'}}
  const user={...row,id:'msg-user',name:'Player',index_in_chat:0,is_user:true,content:'I step outside.',swipes:['I step outside.'],extra:{}}
  let selected={...row,content:'',swipes:['']}
  const macros=new Map<string,(ctx:{chatId:string})=>string>()
  let intercept!:(messages:unknown[],ctx:unknown)=>Promise<unknown>
  let frontend!:(p:FrontendMessage,uid:string)=>void, textCalls=0
  const api={permissions:{has:()=>true,onChanged:()=>{}},host:{capabilities:{'chat-lean-messages-v1':1}},frontendCapabilities:{declare:()=>{}},log:{warn:(s:string)=>warn.push(s),info:()=>{}},registerMacro:(m:{name:string;handler:(ctx:{chatId:string})=>string})=>macros.set(m.name,m.handler),registerInterceptor:(cb:typeof intercept)=>{intercept=cb;return ()=>{}},on:(e:string,h:(p:unknown,u:string)=>void)=>{events.set(e,h);return ()=>{}},storage:{getJson:async()=>null},userStorage:{exists:async(p:string,u:string)=>records.has(`${u}:${p}`),getJson:async(p:string,o:{userId:string})=>records.get(`${o.userId}:${p}`),setJson:async(p:string,x:unknown,o:{userId:string})=>{records.set(`${o.userId}:${p}`,structuredClone(x))}},chats:{get:async(chat:string,u:string)=>chat===id && u===uid?{id}:null,getActive:async()=>({id})},chat:{getMessages:async()=>[{...user,role:'user',hidden:false},{...selected,role:selected.is_user?'user':'assistant',hidden:false}]},imageGen:{getConnection:async()=>profile,generate:async(req:unknown)=>{requests.push(req);return {imageId:'saved'}}},generate:async()=>{textCalls++;throw new Error('Unexpected text generation')},onFrontendMessage:(h:typeof frontend)=>{frontend=h},sendToFrontend:(m:BackendMessage)=>{messages.push(m)}}
  const wait=async(f:()=>boolean)=>{const max=Date.now()+3500;while(!f() && Date.now()<max) await new Promise(r=>setTimeout(r,10));expect(warn).toEqual([]);expect(f()).toBe(true)}
  Object.assign(globalThis,{spindle:api})
  try {
    await import('../src/backend')
    frontend({type:'save_settings',settings:{scanMode:'harvest',scanEvery:1}},uid); await wait(()=>records.has(`${uid}:settings.json`))
    frontend({type:'get_state'},uid);await wait(()=>messages.some(m=>m.type==='state' && m.chatId===id && !!m.studio))
    const revision=profileBinding(profile).revision,action=(m:Partial<Extract<FrontendMessage,{type:'illustration_control'}>>)=>frontend({type:'illustration_control',chatId:id,action:'pause',...m},uid)
    action({action:'bind',connectionId:profile.id,revision});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.profile?.id===profile.id));action({action:'interval',every:1});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.every===1));action({action:'enable',connectionId:profile.id,revision,imageId:'',every:1});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.enabled===true))
    events.get('MESSAGE_SENT')!({chatId:id,message:user},uid);events.get('MESSAGE_SENT')!({chatId:id,message:selected},uid);events.get('GENERATION_STARTED')!({...normal,targetMessageId:row.id,targetSwipeId:0,backgroundSwipe:false,model:'test',characterId:'char',characterName:'Mara',frontendSessionId:'session'},uid)
    events.get('MESSAGE_EDITED')!({chatId:id,message:{...row,content:'Mara lifts {{object}}.'}},uid);selected=row
    events.get('MESSAGE_EDITED')!({chatId:id,message:row},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid)
    // Leave the chat before the debounced scan runs. No frontend commands after the switch.
    events.get('CHAT_SWITCHED')!({chatId:null},uid)
    await wait(()=>!!(records.get(`${uid}:illustrations/${id}.json`) as {gallery?:{id:string}[]})?.gallery?.some(i=>i.id==='saved'))
    expect(requests).toHaveLength(1);expect(requests[0]).toMatchObject({userId:uid,owner_chat_id:id});expect(JSON.stringify(requests[0])).toContain('Mara lifts the lantern');expect(JSON.stringify(requests[0])).toContain('Courtyard');expect(JSON.stringify(requests[0])).not.toContain('Never send');expect(textCalls).toBe(0)
    await wait(()=>records.has(`${uid}:chats/${id}.json`)) // tracker scan is independent and can finish later
    // A settings change updates the live macro cache and the interceptor without a new scan.
    const off=Object.fromEntries(Object.keys(DEFAULT_SETTINGS.trackers).map(k=>[k,false])) as unknown as TrackerToggles
    const before=records.get(`${uid}:chats/${id}.json`), macro=(key:string)=>macros.get(key)!({chatId:id})
    expect(macro('li_scene')).toContain('Courtyard')
    frontend({type:'save_settings',settings:{trackers:off,cyoa:{...DEFAULT_SETTINGS.cyoa,enabled:true}}},uid)
    await wait(()=>macro('li_tracker')==='' && macro('li_cyoa')!=='')
    expect(macro('li_state_json')).toBe('')
    const ctx={userId:uid,chatId:id,generationType:'normal',isDryRun:true}
    expect(JSON.stringify(await intercept([],ctx))).not.toContain('Courtyard')
    expect(JSON.stringify(await intercept([],ctx))).toContain('CYOA choices')
    frontend({type:'save_settings',settings:{trackers:DEFAULT_SETTINGS.trackers}},uid)
    await wait(()=>macro('li_scene').includes('Courtyard'))
    expect(records.get(`${uid}:chats/${id}.json`)).toEqual(before)
    expect(requests).toHaveLength(1)
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
})
