// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import type { ImageGenConnectionDTO } from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, type BackendMessage,type FrontendMessage,type TrackerToggles} from '../src/shared'
import { profileBinding } from '../src/backend/image-provider'
import {contentRevision, type IllustrationView} from '../src/illustrations'

test('1.3.0 stages, edits, then commits a normal reply: one automatic image, saved for its chat with no drawer',async()=>{
  const uid='owner',id='chat',records=new Map<string,unknown>(),messages:BackendMessage[]=[],warn:string[]=[],requests:unknown[]=[]
  const events=new Map<string,(p:unknown,u:string)=>void>(),normal={chatId:id,generationId:'gen',generationType:'normal'}
  const profile:ImageGenConnectionDTO={id:'local',name:'Local',provider:'custom_openai',model:'test',api_url:'http://localhost:9000/v1',default_parameters:{},metadata:{},has_api_key:false,is_default:true,created_at:1,updated_at:1}
  // Event rows from chats.service are Message, with is_user but no `role`. WorkerHost adds `role` to chat.getMessages results only.
  const content='<scene><location>Courtyard</location></scene>\nMara lifts the lantern.', row={id:'msg',chat_id:id,is_user:false,name:'Mara',content,swipe_id:0,swipes:[content],index_in_chat:2,extra:{character_id:'char',reasoning:'Never send this thought'}}
  const user={...row,id:'msg-user',name:'Player',index_in_chat:1,is_user:true,content:'I step outside.',swipes:['I step outside.'],extra:{}}
  const welcome='Fenn opens the gate.', greeting={...row,id:'greeting',index_in_chat:0,content:welcome,swipes:[welcome]}
  let selected=greeting, sent=false, persona='furry', reads=0
  const history=()=>[...(sent?[greeting,user]:[]),selected].map(m=>({...m,role:m.is_user?'user':'assistant',hidden:false}))
  const macros=new Map<string,(ctx:{chatId:string})=>string>()
  let intercept!:(messages:unknown[],ctx:unknown)=>Promise<unknown>
  let frontend!:(p:FrontendMessage,uid:string)=>void, textCalls=0
  const api={permissions:{has:()=>true,onChanged:()=>{}},host:{capabilities:{'chat-lean-messages-v1':1}},frontendCapabilities:{declare:()=>{}},log:{warn:(s:string)=>warn.push(s),info:()=>{}},registerMacro:(m:{name:string;handler:(ctx:{chatId:string})=>string})=>macros.set(m.name,m.handler),registerInterceptor:(cb:typeof intercept)=>{intercept=cb;return ()=>{}},on:(e:string,h:(p:unknown,u:string)=>void)=>{events.set(e,h);return ()=>{}},storage:{getJson:async()=>null},userStorage:{exists:async(p:string,u:string)=>records.has(`${u}:${p}`),getJson:async(p:string,o:{userId:string})=>records.get(`${o.userId}:${p}`),setJson:async(p:string,x:unknown,o:{userId:string})=>{records.set(`${o.userId}:${p}`,structuredClone(x))}},chats:{get:async(chat:string,u:string)=>chat===id && u===uid?{id,metadata:{active_persona_id:persona}}:null,getActive:async()=>({id})},chat:{getMessages:async()=>{reads++;return history()}},imageGen:{getConnection:async()=>profile,generate:async(req:unknown)=>{requests.push(req);return {imageId:'saved'}}},generate:{quiet:async()=>{textCalls++;throw new Error('Unexpected text generation')}},onFrontendMessage:(h:typeof frontend)=>{frontend=h},sendToFrontend:(m:BackendMessage)=>{messages.push(m)}}
  const wait=async(f:()=>boolean)=>{const max=Date.now()+3500;while(!f() && Date.now()<max) await new Promise(r=>setTimeout(r,10));expect(warn).toEqual([]);expect(f()).toBe(true)}
  Object.assign(globalThis,{spindle:api})
  try {
    const entry='../src/backend.ts?illustration-events';await import(entry)
    frontend({type:'save_settings',settings:{scanMode:'sidecar',scanEvery:1,promptOutput:'brief',cyoa:{...DEFAULT_SETTINGS.cyoa,enabled:true}}},uid); await wait(()=>records.has(`${uid}:settings.json`))
    frontend({type:'get_state'},uid);await wait(()=>messages.some(m=>m.type==='state' && m.chatId===id && !!m.studio))
    const revision=profileBinding(profile).revision,action=(m:Partial<Extract<FrontendMessage,{type:'illustration_control'}>>)=>frontend({type:'illustration_control',chatId:id,action:'pause',...m},uid)
    action({action:'bind',connectionId:profile.id,revision});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.profile?.id===profile.id));action({action:'interval',every:1});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.every===1));action({action:'enable',connectionId:profile.id,revision,imageId:'',every:1});await wait(()=>messages.some(m=>m.type==='state' && m.studio?.enabled===true))
    const greet={...normal,generationId:'initial'}
    events.get('MESSAGE_SENT')!({chatId:id,message:greeting},uid)
    events.get('GENERATION_STARTED')!({...greet,targetMessageId:greeting.id,targetSwipeId:0},uid)
    events.get('GENERATION_ENDED')!({...greet,messageId:greeting.id,content:greeting.content},uid)
    // A selector change and a dry-run prompt must not activate even an enabled image profile.
    for (const selector of ['furry','human','furry']) {
      persona=selector;events.get('CHAT_CHANGED')!({chatId:id,changedFields:['metadata']},uid)
      const n=messages.length;frontend({type:'get_state'},uid)
      await wait(()=>messages.slice(n).some(m=>m.type==='state' && m.chatId===id))
      expect(messages.slice(n).findLast(m=>m.type==='state')).toMatchObject({waitingForFirstMessage:true,writerBrief:''})
      for(const key of ['li_tracker','li_brief','li_state_json']) expect(macros.get(key)!({chatId:id})).toBe('')
      const draft=[{role:'user',content:'Unsent text'}]
      const prompt=JSON.stringify(await intercept(draft,{userId:uid,chatId:id,generationType:'normal',isDryRun:true}))
      expect(prompt).toContain('CYOA choices');expect(prompt).not.toContain('LI-TRACKER');expect(prompt).not.toContain(welcome)
      frontend({type:'rescan'},uid)
    }
    // Drain queued chat events with a replayed user notification that has no saved row.
    const beforeReads=reads; events.get('MESSAGE_SENT')!({chatId:id,message:user},uid)
    await wait(()=>reads>beforeReads);expect(macros.get('li_cyoa')!({chatId:id})).toContain('CYOA choices')
    await new Promise(r=>setTimeout(r,900)) // Past the scan debounce with only the greeting in storage.
    expect(messages.some(m=>m.type==='scan_status')).toBe(false);expect(textCalls).toBe(0)
    expect(requests).toHaveLength(0);expect(records.has(`${uid}:chats/${id}.json`)).toBe(false)
    const book=()=>records.get(`${uid}:illustrations/${id}.json`) as IllustrationView
    expect(book()).toMatchObject({used:0,gallery:[]})
    frontend({type:'save_settings',settings:{scanMode:'harvest'}},uid)
    await wait(()=>(records.get(`${uid}:settings.json`) as {scanMode:string}).scanMode==='harvest')
    sent=true;selected={...row,content:'',swipes:['']}
    events.get('MESSAGE_SENT')!({chatId:id,message:user},uid);events.get('MESSAGE_SENT')!({chatId:id,message:selected},uid);events.get('GENERATION_STARTED')!({...normal,targetMessageId:row.id,targetSwipeId:0,backgroundSwipe:false,model:'test',characterId:'char',characterName:'Mara',frontendSessionId:'session'},uid)
    events.get('MESSAGE_EDITED')!({chatId:id,message:{...row,content:'Mara lifts {{object}}.'}},uid);selected=row
    events.get('MESSAGE_EDITED')!({chatId:id,message:row},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid)
    // Leave the chat before the debounced scan runs. No frontend commands after the switch.
    events.get('CHAT_SWITCHED')!({chatId:null},uid)
    await wait(()=>book().gallery.some(i=>i.id==='saved'))
    expect(book().gallery).toHaveLength(1)
    expect(book().gallery[0]).toMatchObject({id:'saved',kind:'auto',source:{messageId:row.id,swipeId:0,revision:await contentRevision(content)}})
    expect(book().gallery[0].prompt).not.toContain(welcome)
    expect(requests).toHaveLength(1);expect(requests[0]).toMatchObject({userId:uid,owner_chat_id:id});expect(JSON.stringify(requests[0])).toContain('Mara lifts the lantern');expect(JSON.stringify(requests[0])).toContain('Courtyard');expect(JSON.stringify(requests[0])).not.toContain('Never send');expect(textCalls).toBe(0)
    await wait(()=>records.has(`${uid}:chats/${id}.json`)) // tracker scan is independent and can finish later
    // A settings change updates the live macro cache and the interceptor without a new scan.
    const off=Object.fromEntries(Object.keys(DEFAULT_SETTINGS.trackers).map(k=>[k,false])) as unknown as TrackerToggles
    const before=records.get(`${uid}:chats/${id}.json`), macro=(key:string)=>macros.get(key)!({chatId:id})
    expect(macro('li_brief')).toContain('Courtyard')
    expect(macro('li_tracker')).toContain('LI-TRACKER WRITER BRIEF');expect(macro('li_cyoa')).toContain('CYOA choices')
    frontend({type:'save_settings',settings:{trackers:off,cyoa:{...DEFAULT_SETTINGS.cyoa,enabled:true}}},uid)
    await wait(()=>macro('li_tracker')==='' && macro('li_cyoa')!=='')
    expect(macro('li_state_json')).toBe('')
    const ctx={userId:uid,chatId:id,generationType:'normal',isDryRun:true}
    expect(JSON.stringify(await intercept([],ctx))).not.toContain('Courtyard')
    expect(JSON.stringify(await intercept([],ctx))).toContain('CYOA choices')
    frontend({type:'save_settings',settings:{trackers:DEFAULT_SETTINGS.trackers}},uid)
    await wait(()=>macro('li_brief').includes('Courtyard'))
    expect(records.get(`${uid}:chats/${id}.json`)).toEqual(before)
    expect(requests).toHaveLength(1)
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
})
