// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import {DEFAULT_SETTINGS, type BackendMessage,type FrontendMessage,type TrackerToggles} from '../src/shared'

test('a legacy enabled studio stays inert: no provider access, asset lookup, gallery read or transfer',async()=>{
  const uid='owner',id='chat',records=new Map<string,unknown>(),messages:BackendMessage[]=[],warn:string[]=[],unexpected:string[]=[]
  // Use only fake storage. A saved opt-in, reference and old provider fields must have no effect.
  const book={version:2,enabled:true,every:1,used:1,count:0,chargedAt:0,cursor:-1,profile:{id:'local'},reference:{id:'old-reference'},gallery:[{id:'old-result',kind:'manual'}]}
  const key=`${uid}:illustrations/${id}.json`, oldImage={connectionId:'local',enhancePrompt:true}
  records.set(key,structuredClone(book));records.set(`${uid}:settings.json`,{imageGen:oldImage})
  const guard=(path:string)=>{if(path.startsWith('illustrations/')) unexpected.push(path)}
  const events=new Map<string,(p:unknown,u:string)=>void>(),normal={chatId:id,generationId:'gen',generationType:'normal'}
  // Event rows from chats.service are Message, with is_user but no `role`. WorkerHost adds `role` to chat.getMessages results only.
  const content='<scene><location>Courtyard</location></scene>\nMara lifts the lantern.', row={id:'msg',chat_id:id,is_user:false,name:'Mara',content,swipe_id:0,swipes:[content],index_in_chat:2,extra:{character_id:'char',reasoning:'Never send this thought'}}
  const user={...row,id:'msg-user',name:'Player',index_in_chat:1,is_user:true,content:'I step outside.',swipes:['I step outside.'],extra:{}}
  const welcome='Fenn opens the gate.', greeting={...row,id:'greeting',index_in_chat:0,content:welcome,swipes:[welcome]}
  let selected=greeting, sent=false, persona='furry', reads=0
  const history=()=>[...(sent?[greeting,user]:[]),selected].map(m=>({...m,role:m.is_user?'user':'assistant',hidden:false}))
  const macros=new Map<string,(ctx:{chatId:string})=>string>()
  let intercept!:(messages:unknown[],ctx:unknown)=>Promise<unknown>
  let frontend!:(p:FrontendMessage,uid:string)=>void, textCalls=0
  const api={permissions:{has:()=>true,onChanged:()=>{}},host:{capabilities:{'chat-lean-messages-v1':1}},frontendCapabilities:{declare:()=>{}},log:{warn:(s:string)=>warn.push(s),info:()=>{}},registerMacro:(m:{name:string;handler:(ctx:{chatId:string})=>string})=>macros.set(m.name,m.handler),registerInterceptor:(cb:typeof intercept)=>{intercept=cb;return ()=>{}},on:(e:string,h:(p:unknown,u:string)=>void)=>{events.set(e,h);return ()=>{}},storage:{getJson:async()=>null},userStorage:{exists:async(p:string,u:string)=>{guard(p);return records.has(`${u}:${p}`)},getJson:async(p:string,o:{userId:string})=>{guard(p);return records.get(`${o.userId}:${p}`)},setJson:async(p:string,x:unknown,o:{userId:string})=>{guard(p);records.set(`${o.userId}:${p}`,structuredClone(x))}},chats:{get:async(chat:string,u:string)=>chat===id && u===uid?{id,metadata:{active_persona_id:persona}}:null,getActive:async()=>({id})},chat:{getMessages:async()=>{reads++;return history()}},get imageGen(){unexpected.push('imageGen');throw Error('image API accessed')},get images(){unexpected.push('images');throw Error('asset API accessed')},connections:{list:async()=>[]},generate:{quiet:async()=>{textCalls++;throw new Error('Unexpected text generation')}},onFrontendMessage:(h:typeof frontend)=>{frontend=h},sendToFrontend:(m:BackendMessage)=>{messages.push(m)}}
  const wait=async(f:()=>boolean)=>{const max=Date.now()+3500;while(!f() && Date.now()<max) await new Promise(r=>setTimeout(r,10));expect(warn).toEqual([]);expect(f()).toBe(true)}
  Object.assign(globalThis,{spindle:api})
  try {
    const entry='../src/backend.ts?retired-images';await import(entry)
    frontend({type:'save_settings',settings:{scanMode:'sidecar',scanEvery:1,promptOutput:'brief',cyoa:{...DEFAULT_SETTINGS.cyoa,enabled:true}}},uid); await wait(()=>(records.get(`${uid}:settings.json`) as {scanMode?:string}).scanMode==='sidecar')
    frontend({type:'get_state'},uid);await wait(()=>messages.some(m=>m.type==='state' && m.chatId===id && !!m.state))
    const snapshot=messages.findLast(m=>m.type==='state')!
    expect(snapshot).not.toHaveProperty('studio');expect(snapshot).not.toHaveProperty('settings.imageGen')
    frontend({type:'list_options'},uid);await wait(()=>messages.some(m=>m.type==='options'))
    expect(messages.find(m=>m.type==='options')).toMatchObject({options:{connections:[]}})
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
    expect(unexpected).toEqual([]);expect(records.has(`${uid}:chats/${id}.json`)).toBe(false)
    frontend({type:'save_settings',settings:{scanMode:'harvest'}},uid)
    await wait(()=>(records.get(`${uid}:settings.json`) as {scanMode:string}).scanMode==='harvest')
    sent=true;selected={...row,content:'',swipes:['']}
    events.get('MESSAGE_SENT')!({chatId:id,message:user},uid);events.get('MESSAGE_SENT')!({chatId:id,message:selected},uid);events.get('GENERATION_STARTED')!({...normal,targetMessageId:row.id,targetSwipeId:0,backgroundSwipe:false,model:'test',characterId:'char',characterName:'Mara',frontendSessionId:'session'},uid)
    events.get('MESSAGE_EDITED')!({chatId:id,message:{...row,content:'Mara lifts {{object}}.'}},uid);selected=row
    events.get('MESSAGE_EDITED')!({chatId:id,message:row},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid);events.get('GENERATION_ENDED')!({...normal,messageId:row.id,content},uid)
    // Leave the chat before the debounced scan runs. No frontend commands after the switch.
    events.get('CHAT_SWITCHED')!({chatId:null},uid)
    await wait(()=>records.has(`${uid}:chats/${id}.json`)) // The normal Harvest scan still finishes.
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
    expect(records.get(key)).toEqual(book)
    expect(records.get(`${uid}:settings.json`)).toHaveProperty('imageGen',oldImage)
    // The journal can recover the finished scan from cache without reading history or the old studio.
    const switchAt=messages.length
    events.get('CHAT_SWITCHED')!({chatId:id},uid)
    await wait(()=>messages.slice(switchAt).some(m=>m.type==='state' && m.chatId===id))
    const refreshAt=messages.length, beforeRefreshReads=reads
    frontend({type:'get_state',chatId:id},uid)
    await wait(()=>messages.slice(refreshAt).some(m=>m.type==='state'))
    const refreshed=messages.slice(refreshAt).find(m=>m.type==='state')!
    expect(refreshed).toMatchObject({chatId:id,scanStatus:{chatId:id,outcome:'completed',running:false}})
    expect(refreshed).not.toHaveProperty('studio');expect(reads).toBe(beforeRefreshReads)
    // Even an old drawer cannot dispatch enhancement or image requests to this backend.
    for (const type of ['illustration_control','enhance_prompt','generate_image']) frontend({type,chatId:id,action:'enable',requestId:'old',prompt:'test'} as unknown as FrontendMessage,uid)
    const timeout=Date.now()+1500
    while(warn.length<3 && Date.now()<timeout) await new Promise(r=>setTimeout(r,10))
    expect(warn).toEqual(Array(3).fill('[Li-Tracker] Unknown Li-Tracker command.'))
    expect(textCalls).toBe(0);expect(unexpected).toEqual([]);expect(records.get(key)).toEqual(book)
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
})
