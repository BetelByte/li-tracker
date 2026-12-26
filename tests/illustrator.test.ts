// @ts-ignore Bun supplies its test runner.
import { expect,test } from 'bun:test'
import type { SpindleAPI, ImageGenConnectionDTO } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, emptyState } from '../src/shared'
import { contentRevision, scenePrompt } from '../src/illustrations'
import { ChatIllustrator } from '../src/backend/illustrator'
import { profileBinding } from '../src/backend/image-provider'

const profile:ImageGenConnectionDTO={id:'profile',name:'Studio',provider:'openai',model:'gpt-image-1',api_url:'',default_parameters:{},metadata:{},created_at:1,updated_at:1,has_api_key:false,is_default:false}
const binding=profileBinding(profile), target={connectionId:profile.id,revision:binding.revision}
function fixture(records=new Map<string,unknown>(),uid='alice',chatId='chat1',settings=structuredClone(DEFAULT_SETTINGS)) {
  const requests:unknown[]=[], state=emptyState(chatId); state.scene.location='Station'; state.scene.weather='Fog'
  const secret='not visible';state.secrets=[{id:'secret',holder:secret,topic:secret,knows:[],unaware:[],detail:secret,revealed:false}]
  state.motives=[{id:'m',who:secret,wants:secret,why:secret,status:secret}];state.plots=[{id:'plot',title:secret,detail:secret,unlock:secret,progress:0,revealed:false}]
  let rows:Record<string,unknown>[]=[]
  const api={chat:{getMessages:async()=>rows},permissions:{has:()=>true},chats:{get:async(id:string,user:string)=>id===chatId && user===uid?{id}:null},imageGen:{getConnection:async(id:string,user:string)=>id===profile.id && user===uid?profile:null,generate:async(req:unknown)=>{requests.push(req);return {imageId:`result-${requests.length}`}}},userStorage:{
    exists:async(path:string,user:string)=>records.has(`${user}:${path}`),getJson:async(path:string,opt:{userId:string})=>structuredClone(records.get(`${opt.userId}:${path}`)),
    setJson:async(path:string,v:unknown,opt:{userId:string})=>{expect(opt.userId).toBe(uid);records.set(`${opt.userId}:${path}`,structuredClone(v))},
  }} as unknown as SpindleAPI
  const s=new ChatIllustrator(api,uid,chatId,()=>{},()=>settings)
  const control=(m:Partial<Parameters<typeof s.control>[0]>)=>s.control({type:'illustration_control',chatId,action:'pause',...m})
  const enable=async(every=1)=>{await control({action:'bind',...target});await control({action:'interval',every});await control({action:'enable',every,imageId:'',...target})}
  const reply=(n:number)=>{const generationId=`gen-${n}`,messageId=`reply-${n}`,content=`reply ${n}`,turn={role:'assistant' as const,id:messageId,content,chat_id:chatId,is_user:false,hidden:false,extra:{},swipe_id:0,index_in_chat:n};return {start:{generationType:'normal',generationId,targetMessageId:messageId,targetSwipeId:0},end:{generationType:'normal',generationId,messageId,content},turn}}
  const finish=(r:ReturnType<typeof reply>,row:Record<string,unknown>=r.turn,p:Record<string,unknown>=r.end)=>{rows=[{chat_id:chatId,id:'sender',role:'user',is_user:true,name:'Player',extra:{},content:'I enter.',index_in_chat:0},row];return s.end(p,async()=>state)}
  const send=async(n:number)=>{const r=reply(n);await s.start(r.start);await finish(r)}
  return {s,control,enable,send,reply,finish,state,api,requests,records}
}

test('scene prompt traverses only visible fields; private trackers, relationship history and embedded markup stay out',()=>{
  const {state}=fixture();state.outfits.push({id:'s',look:'',description:'black coat',character:'Lee'});state.scene.datetime='<secret>not visible</secret>'
  expect(scenePrompt(state,DEFAULT_SETTINGS)).toBe('Setting: Station. Weather: Fog. Lee wears black coat')
})
test('automatic images use enabled visual fields only and skip an empty prompt without charging',async()=>{
  const settings=structuredClone(DEFAULT_SETTINGS), f=fixture(undefined,'alice','chat1',settings)
  settings.trackers.scene=false;settings.trackers.outfits=false
  f.state.outfits=[{id:'one',character:'Lee',look:'',description:'black coat'}]
  await f.enable();await f.send(1);expect(JSON.stringify(f.requests[0])).toContain('Fog');expect(JSON.stringify(f.requests[0])).not.toContain('Station')
  settings.trackers.weather=false;await f.send(2)
  expect(f.requests).toHaveLength(1);expect(f.s.view?.used).toBe(1);expect(f.s.view?.enabled).toBe(true)
})
test('automation requires per-account, per-chat opt-in and a matching new staged normal reply',async()=>{
  const f=fixture();await f.send(0);expect(f.s.view?.used).toBe(0)
  await f.enable(2); const r=f.reply(99); let seq=100
  await f.finish(r);expect(f.requests).toHaveLength(0) // No STARTED: never illustrate history.
  for(const payload of [{generationType:'quiet'},{generationType:'swipe'},{generationType:'impersonate'},{generationType:'regenerate'},{generationType:'continue'},{isDryRun:true},{targetSwipeId:1},{backgroundSwipe:true},{extensionId:'other'}]) {
    await f.s.start({...r.start,...payload});await f.finish(r)
  }
  await f.s.start(r.start);expect(f.s.staging(r.turn.id)).toBe(true);f.s.stop(r.start.generationId);await f.finish(r)
  for (const flag of [{error:'stopped'},{finish_reason:'cancelled'},{aborted:true},{extensionId:'fixture'}]) {
    const r=f.reply(++seq);await f.s.start(r.start);await f.finish(r,r.turn,{...r.end,...flag})
  }
  for (const changed of [{content:'edited'},{swipe_id:1},{role:'user'},{role:'system'},{is_user:true},{extra:{image_gen:{}}},{hidden:true},{chat_id:'other'}]) {
    const r=f.reply(++seq);await f.s.start(r.start);await f.finish(r,{...r.turn,...changed});expect(f.s.view?.last).toContain('Skipped:')
  }
  {const r=f.reply(++seq);await f.s.start(r.start);f.s.invalidate();await f.finish(r)}
  await f.send(1);await f.send(1);expect(f.requests).toHaveLength(0);await f.send(2);await f.send(2)
  expect(f.requests).toHaveLength(1);expect(f.s.view?.used).toBe(1);expect(f.s.view?.gallery.map(i=>i.id)).toEqual(['result-1'])
  expect(f.requests[0]).toMatchObject({userId:'alice',owner_chat_id:'chat1'});expect(JSON.stringify(f.requests[0])).toContain('Station');
  expect(f.records.size).toBe(1)
  for(const [u,c] of [['bob','chat1'],['alice','chat2']]) {const other=fixture(f.records,u,c);await other.send(3);expect(other.s.view?.enabled).toBe(false);expect(other.s.view?.gallery).toEqual([])}
  const restored=fixture(f.records);await restored.s.load();expect(restored.s.view?.used).toBe(1);expect(restored.s.view?.gallery.length).toBe(1)
  await restored.send(1);await restored.send(2);expect(restored.requests).toHaveLength(0)
})
test('cooldown, hard cap and failure consume the persisted budget; reset is explicit and leaves automation off',async()=>{
  const f=fixture();await f.enable();await f.send(1);await f.send(2);expect(f.s.view?.last).toContain('cooldown');expect(f.requests).toHaveLength(1)
  const key='alice:illustrations/chat1.json'
  // Simulate restarts separated by more than five minutes without changing the host clock.
  for(let n=3;n<=6;n++) {const row=f.records.get(key) as {chargedAt:number};row.chargedAt=0;await fixture(f.records).send(n)}
  const last=fixture(f.records);await last.send(7);expect(last.requests).toHaveLength(0);expect(last.s.view?.used).toBe(5);expect(last.s.view?.enabled).toBe(false)
  await expect(last.control({action:'enable',...target,imageId:'',every:1})).rejects.toThrow('limit');await last.control({action:'reset'});expect(last.s.view?.used).toBe(0);expect(last.s.view?.enabled).toBe(false)
  const err=fixture();await err.enable();err.api.imageGen.generate=async()=>{throw new Error('confidential response')};await err.send(1);expect(err.s.view?.used).toBe(1);expect(err.s.view?.enabled).toBe(false);expect(err.s.view?.last).not.toContain('confidential response')
})
test('a late provider result stays with its original chat, reply, first swipe and exact text after a swipe and pause',async()=>{
  const f=fixture();await f.enable();const r=f.reply(1)
  let release!:()=>void, announced!:()=>void
  const started=new Promise<void>(resolve=>announced=resolve), delayed=new Promise<void>(resolve=>release=resolve)
  f.api.imageGen.generate=async req=>{f.requests.push(req);announced();await delayed;return {imageId:'late',imageDataUrl:'',model:profile.model,provider:profile.provider}}
  await f.s.start(r.start);const first=f.finish(r);await started
  expect(f.s.view?.readiness).toContain('Generating:');expect(f.s.view?.used).toBe(1)
  await f.finish(r);await f.send(1);expect(f.requests).toHaveLength(1)
  f.s.messageChanged('MESSAGE_SWIPED',{message:{...r.turn,swipe_id:1,content:'other swipe'}})
  await f.control({action:'pause'});const other=fixture(f.records,'alice','chat2');await other.s.load();release();await first
  expect(f.s.view?.gallery[0]).toMatchObject({id:'late',kind:'auto',source:{messageId:r.turn.id,swipeId:0,revision:await contentRevision(r.turn.content)}})
  expect(other.s.view?.gallery).toEqual([]);expect(f.s.view?.enabled).toBe(false)
  await f.s.saveManual('manual-1','My prompt');const restored=fixture(f.records);await restored.s.load()
  expect(restored.s.view?.gallery.map(i=>[i.id,i.kind])).toEqual([['manual-1','manual'],['late','auto']]);expect(restored.s.view?.gallery[0].source).toBeUndefined()
})

test('a cold worker accepts a fast completion; a swipe before dispatch prevents the request',async()=>{
  const f=fixture();await f.enable();const cold=fixture(f.records);const r=cold.reply(10)
  const a=cold.s.start(r.start), b=cold.finish(r);await Promise.all([a,b]);expect(cold.requests).toHaveLength(1)
  const untouched=fixture();await untouched.enable();const first=untouched.reply(0);await untouched.s.start(first.start);await untouched.finish(first);expect(untouched.requests).toHaveLength(0);expect(untouched.s.view?.last).toContain('no saved user turn')
  const v=fixture();await v.enable();const s=v.reply(1);await v.s.start(s.start)
  const pending=v.finish(s);v.s.messageChanged('MESSAGE_SWIPED',{message:{...s.turn,swipe_id:1}});await pending
  expect(v.requests).toEqual([]);expect(v.s.view?.last).toContain('Skipped:')
})

test('old opt-ins retain their gallery, destination, reference and budget, but not consent for expanded turn prompts',async()=>{
  const f=fixture();await f.enable();await f.send(1)
  const raw=f.records.get('alice:illustrations/chat1.json') as {version?:number};delete raw.version
  const cold=fixture(f.records);await cold.send(2);expect(cold.requests).toEqual([]);expect(cold.s.view).toMatchObject({enabled:false,used:1,profile:binding});expect(cold.s.view?.gallery).toHaveLength(1)
})

test('pause or clear cancels preparations before dispatch; stale reference approval fails closed',async()=>{
  const f=fixture();await f.enable();const r=f.reply(1);await f.s.start(r.start);const pending=f.finish(r);await f.control({action:'pause'});await pending;expect(f.requests).toHaveLength(0)
  await expect(f.control({action:'enable',...target,every:1,imageId:'stale'})).rejects.toThrow('changed');await expect(f.control({action:'reference',...target,imageId:'unlisted'})).rejects.toThrow('Select');await expect(f.s.manual('x','other','old','stale')).rejects.toThrow('changed')
})
