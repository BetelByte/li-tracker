// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import type {InterceptorContextDTO, LlmMessageDTO, MacroInvocationContextDTO} from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage} from '../src/shared'
import {BRIEF_SENTINEL} from '../src/backend/brief'
import {TRACKER_SENTINEL} from '../src/backend/format'

test('cached preview, macros and the interceptor agree across chats, accounts and switches', async()=>{
  const settings={...DEFAULT_SETTINGS,promptOutput:'brief',cyoa:{...DEFAULT_SETTINGS.cyoa,enabled:true}}
  const records = new Map<string,unknown>([
    ['a/settings.json',settings],['b/settings.json',{...settings,autoInject:false}],
    ['a/chats/ferry.json',{scene:{location:'Ferry'},secrets:[{topic:'Lost Cargo',holder:'Lee'}],cyoa:{staged:[{title:'Buy a ticket',cost:1}]}}],
    ['a/chats/park.json',{scene:{location:'Park'},plots:[{title:'Ferry repairs',revealed:true,unlock:'Hidden repair note',detail:'Hidden repair detail'}]}],['a/chats/unopened.json',{scene:{location:'Stored note'},cyoa:{staged:[{title:'Pack rope',cost:1}]}}],['b/chats/bay.json',{scene:{location:'Bay'}}],
  ])
  const stateWrites:string[]=[], warnings:string[]=[], snapshots=new Map<string,Extract<BackendMessage,{type:'state'}>>()
  const macros=new Map<string,(ctx:MacroInvocationContextDTO)=>string>(), events=new Map<string,(p:unknown,u:string)=>void>()
  let hook!:(m:LlmMessageDTO[],ctx:InterceptorContextDTO)=>Promise<LlmMessageDTO[]|{messages:LlmMessageDTO[]}>
  let frontend!:(p:FrontendMessage,uid:string)=>void
  const api={permissions:{has:(name:string)=>['chats','chat_mutation','interceptor','generation'].includes(name),onChanged:()=>{}},log:{info:()=>{},warn:(v:string)=>warnings.push(v)},
    registerMacro:(m:{name:string;handler:(ctx:MacroInvocationContextDTO)=>string})=>macros.set(m.name,m.handler),
    registerInterceptor:(cb:typeof hook)=>{hook=cb;return ()=>{}},on:(name:string,cb:(p:unknown,u:string)=>void)=>{events.set(name,cb);return ()=>{}},
    storage:{getJson:async()=>null}, userStorage:{exists:async(p:string,u:string)=>records.has(`${u}/${p}`),getJson:async(p:string,o:{userId:string})=>records.get(`${o.userId}/${p}`),setJson:async(p:string,v:unknown,o:{userId:string})=>{stateWrites.push(p);records.set(`${o.userId}/${p}`,v)}},
    chat:{getMessages:async(chat_id:string)=>chat_id==='unopened'?[]:[{chat_id,id:'user',is_user:true,role:'user',name:'Player',content:'Begin.',index_in_chat:0}]},
    chats:{getActive:async(uid:string)=>({id:snapshots.get(uid)?.chatId}),get:async(id:string,uid:string)=>records.has(`${uid}/chats/${id}.json`)?{id}:null},
    onFrontendMessage:(cb:typeof frontend)=>{frontend=cb},sendToFrontend:(m:BackendMessage,uid:string)=>{if(m.type==='state') snapshots.set(uid,m)},
  }
  const wait=async(f:()=>boolean)=>{const end=Date.now()+1500;while(!f() && Date.now()<end) await new Promise(r=>setTimeout(r,5));expect(warnings).toEqual([]);expect(f()).toBe(true)}
  const macro=(id:string,k:string,uid:string)=>macros.get(k)!({commit:false,chatId:id,env:{extra:{userId:uid}}})
  const assemble=async(id:string,uid:string,blocks:string[],dry=true)=>{
    const result=await hook(blocks.map(content=>({role:'system',content})),{chatId:id,userId:uid,generationType:'normal',isDryRun:dry} as InterceptorContextDTO)
    return (Array.isArray(result)?result:result.messages).map(m=>m.content).join('\n')
  }
  Object.assign(globalThis,{spindle:api})
  try {
    // Use a separate module instance; other backend lifecycle fixtures install their own mock host.
    const modulePath='../src/backend.ts?writer-brief-prompt'
    await import(modulePath)
    const select=(uid:string,id:string)=>events.get('CHAT_SWITCHED')!({chatId:id},uid)
    select('a','ferry');select('b','bay');await wait(()=>snapshots.get('a')?.chatId==='ferry' && snapshots.get('b')?.chatId==='bay')
    select('a','unopened');await wait(()=>snapshots.get('a')?.chatId==='unopened')
    const inactive=async()=>{
      for(const key of ['li_tracker','li_brief','li_state_json','li_scene']) expect(macro('unopened',key,'a')).toBe('')
      expect(macro('unopened','li_on','a')).toBe('0');expect(macro('unopened','li_cyoa','a')).toContain('CYOA choices')
      const prompt=await assemble('unopened','a',[]);expect(prompt).toContain('Pack rope');expect(prompt).not.toContain('Stored note')
    }
    await inactive();select('a','ferry');await wait(()=>snapshots.get('a')?.chatId==='ferry')
    const brief=macro('ferry','li_tracker','a');expect(brief).toBe(`${BRIEF_SENTINEL}\nPlace: Ferry`)
    expect(snapshots.get('a')?.writerBrief).toBe(brief);expect(snapshots.get('a')?.state?.secrets[0].topic).toBe('Lost Cargo')
    expect(macro('ferry','li_brief','b')).toBe('');expect(macro('unloaded','li_brief','a')).toBe('');expect(await assemble('ferry','b',[])).toBe('')
    const cyoa=macro('ferry','li_cyoa','a')
    for (const prompt of [await assemble('ferry','a',[]),await assemble('ferry','a',[brief]),await assemble('ferry','a',[brief,cyoa])]) {
      expect(prompt.split(BRIEF_SENTINEL)).toHaveLength(2);expect(prompt.split(cyoa)).toHaveLength(2);expect(prompt).toContain('Buy a ticket');expect(prompt).not.toContain('Lost Cargo');expect(prompt).not.toContain(TRACKER_SENTINEL)
    }
    expect(await assemble('bay','b',[])).toBe('');expect(macro('bay','li_brief','b')).toContain('Bay')
    select('a','park');await wait(()=>snapshots.get('a')?.chatId==='park');expect(snapshots.get('a')?.writerBrief).toContain('Park');expect(snapshots.get('a')?.writerBrief).not.toContain('Ferry')
    // An in-flight prompt uses its host chat, not the active drawer or another account.
    expect(macro('ferry','li_brief','a')).toBe(brief)
    const inFlight=await assemble('ferry','a',[]);expect(inFlight).toContain(brief);expect(inFlight).not.toContain('Park')
    const current=await assemble('park','a',[]);expect(current).toContain('Park');expect(current).not.toContain('Ferry')
    expect(await assemble('park','b',[])).toBe('')
    const focus={id:'ferry-repairs',title:'Ferry repairs'}
    frontend({type:'set_writer_focus',chatId:'park',focus},'a')
    await wait(()=>!!snapshots.get('a')?.plotCue)
    const cue=snapshots.get('a')!.plotCue!
    expect(cue).toContain(focus.title);expect(cue).not.toContain('Hidden repair');expect(macro('park','li_plot_cue','a')).toBe(cue)
    expect(macro('park','li_plot_cue','b')).toBe('');expect(macro('ferry','li_plot_cue','a')).toBe('')
    expect(await assemble('park','a',[cue])).not.toContain('Hidden repair');expect(snapshots.get('a')?.cueStatus).toBeUndefined()
    const manual=await assemble('park','a',[cue],false);expect(manual.split(cue)).toHaveLength(2);expect(manual).toContain('Place: Park')
    expect(snapshots.get('a')?.cueStatus).toContain('present in a preset block')
    expect((await assemble('park','a',[],false)).split(cue)).toHaveLength(2);expect(snapshots.get('a')?.cueStatus).toContain('added by automatic injection')
    frontend({type:'save_settings',settings:{enabled:false}},'a');await wait(()=>macro('ferry','li_brief','a')==='' && snapshots.get('a')?.writerBrief==='')
    expect(macro('park','li_tracker','a')).toBe('');expect(macro('bay','li_brief','b')).toContain('Bay')
    frontend({type:'save_settings',settings:{enabled:true,promptOutput:'full'}},'a');await wait(()=>macro('ferry','li_tracker','a').includes('Lost Cargo'))
    expect(macro('ferry','li_brief','a')).toBe(brief);expect(await assemble('ferry','a',[brief])).not.toContain('Lost Cargo')
    await inactive();expect(stateWrites).toEqual(['chats/park.json','settings.json','settings.json'])
  } finally {Reflect.deleteProperty(globalThis,'spindle')}
})
