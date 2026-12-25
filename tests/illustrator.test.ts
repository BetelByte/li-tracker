// @ts-ignore Bun supplies its test runner.
import { expect,test } from 'bun:test'
import type { SpindleAPI, ImageGenConnectionDTO } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, emptyState } from '../src/shared'
import { scenePrompt } from '../src/illustrations'
import { ChatIllustrator } from '../src/backend/illustrator'
import { profileBinding } from '../src/backend/image-provider'

const profile:ImageGenConnectionDTO={id:'profile',name:'Studio',provider:'openai',model:'gpt-image-1',api_url:'',default_parameters:{},metadata:{},created_at:1,updated_at:1,has_api_key:false,is_default:false}
const binding=profileBinding(profile), target={connectionId:profile.id,revision:binding.revision}
function fixture(records=new Map<string,unknown>(),uid='alice',chatId='chat1',settings=structuredClone(DEFAULT_SETTINGS)) {
  const requests:unknown[]=[], state=emptyState(chatId); state.scene.location='Station'; state.scene.weather='Fog'
  const secret='not visible';state.secrets=[{id:'secret',holder:secret,topic:secret,knows:[],unaware:[],detail:secret,revealed:false}]
  state.motives=[{id:'m',who:secret,wants:secret,why:secret,status:secret}];state.plots=[{id:'plot',title:secret,detail:secret,unlock:secret,progress:0,revealed:false}]
  const api={permissions:{has:()=>true},chats:{get:async(id:string,user:string)=>id===chatId && user===uid?{id}:null},imageGen:{getConnection:async(id:string,user:string)=>id===profile.id && user===uid?profile:null,generate:async(req:unknown)=>{requests.push(req);return {imageId:`result-${requests.length}`}}},userStorage:{
    exists:async(path:string,user:string)=>records.has(`${user}:${path}`),getJson:async(path:string,opt:{userId:string})=>structuredClone(records.get(`${opt.userId}:${path}`)),
    setJson:async(path:string,v:unknown,opt:{userId:string})=>{expect(opt.userId).toBe(uid);records.set(`${opt.userId}:${path}`,structuredClone(v))},
  }} as unknown as SpindleAPI
  const s=new ChatIllustrator(api,uid,chatId,()=>{},()=>settings)
  const control=(m:Partial<Parameters<typeof s.control>[0]>)=>s.control({type:'illustration_control',chatId,action:'pause',...m})
  const enable=async(every=1)=>{await control({action:'bind',...target});await control({action:'interval',every});await control({action:'enable',every,imageId:'',...target})}
  const reply=(n:number)=>{const generationId=`gen-${n}`,messageId=`reply-${n}`,content=`reply ${n}`,turn={role:'assistant' as const,id:messageId,content,swipe_id:0,index_in_chat:n};return {start:{generationType:'normal',generationId,targetMessageId:messageId,targetSwipeId:0},end:{generationType:'normal',generationId,messageId,content},turn}}
  const send=async(n:number)=>{const r=reply(n);await s.start(r.start);s.end(r.end);await s.scanned(state,[r.turn],[r.turn.id])}
  return {s,control,enable,send,reply,state,api,requests,records}
}

test('scene prompt traverses only visible fields; private trackers, relationship history and embedded markup stay out',()=>{
  const {state}=fixture();state.outfits.push({id:'s',look:'',description:'black coat',character:'Lee'});state.scene.datetime='<secret>not visible</secret>'
  expect(scenePrompt(state,DEFAULT_SETTINGS)).toBe('Setting: Station. Weather: Fog. Lee wears black coat')
})
test('automatic images use enabled visual fields only and skip an empty prompt without charging',async()=>{
  const settings=structuredClone(DEFAULT_SETTINGS), f=fixture(undefined,'alice','chat1',settings)
  settings.trackers.scene=false;settings.trackers.outfits=false
  f.state.outfits=[{id:'one',character:'Lee',look:'',description:'black coat'}]
  await f.enable();await f.send(1);expect(f.requests[0]).toMatchObject({prompt:'Weather: Fog'})
  settings.trackers.weather=false;await f.send(2)
  expect(f.requests).toHaveLength(1);expect(f.s.view?.used).toBe(1);expect(f.s.view?.enabled).toBe(true)
})
test('automation requires per-account, per-chat opt-in and a matching new staged normal reply',async()=>{
  const f=fixture();await f.send(0);expect(f.s.view?.used).toBe(0)
  await f.enable(2); const r=f.reply(1)
  await f.s.scanned(f.state,[r.turn],[r.turn.id]);expect(f.requests).toHaveLength(0) // Scan of history without live events.
  for(const payload of [{generationType:'quiet'},{generationType:'swipe'},{generationType:'impersonate'},{generationType:'regenerate'},{generationType:'continue'},{isDryRun:true},{targetSwipeId:1},{backgroundSwipe:true},{extensionId:'other'}]) {
    await f.s.start({...r.start,...payload});f.s.end(r.end);await f.s.scanned(f.state,[r.turn],[r.turn.id])
  }
  await f.s.start(r.start);expect(f.s.staging(r.turn.id)).toBe(true);f.s.stop(r.start.generationId);f.s.end(r.end)
  await f.s.scanned(f.state,[r.turn],[r.turn.id]);await f.s.start(r.start);f.s.end({...r.end,error:'stopped'});await f.s.scanned(f.state,[r.turn],[r.turn.id]);
  await f.s.start(r.start);f.s.end(r.end);await f.s.scanned(f.state,[{...r.turn,content:'edited'}],[r.turn.id]);
  await f.s.start(r.start);f.s.end(r.end);f.s.invalidate();await f.s.scanned(f.state,[r.turn],[r.turn.id]) // Edit, swipe, reset, forced rescan.
  await f.send(1);await f.send(1);expect(f.requests).toHaveLength(0);await f.send(2);await f.send(2)
  expect(f.requests).toHaveLength(1);expect(f.s.view?.used).toBe(1);expect(f.s.view?.gallery.map(i=>i.id)).toEqual(['result-1'])
  expect(f.requests[0]).toMatchObject({userId:'alice',owner_chat_id:'chat1',prompt:'Setting: Station. Weather: Fog'});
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
test('pause or clear cancels preparations before dispatch; stale reference approval fails closed',async()=>{
  const f=fixture();await f.enable();const r=f.reply(1);await f.s.start(r.start);f.s.end(r.end);await f.control({action:'pause'});await f.s.scanned(f.state,[r.turn],[r.turn.id]);expect(f.requests).toHaveLength(0)
  await expect(f.control({action:'enable',...target,every:1,imageId:'stale'})).rejects.toThrow('changed');await expect(f.control({action:'reference',...target,imageId:'unlisted'})).rejects.toThrow('Select');await expect(f.s.manual('x','other','old','stale')).rejects.toThrow('changed')
})
