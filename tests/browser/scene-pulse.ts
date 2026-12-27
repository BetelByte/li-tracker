// Exercise the real drawer and message handlers. The host is local and can delay a reply.
import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { setup } from '../../src/frontend'
import { DEFAULT_SETTINGS, emptyState, type BackendMessage, type FrontendMessage, type ScenePulseView, type Settings } from '../../src/shared'

const root = document.createElement('div')
root.style.cssText='width:100%;height:100vh'; document.body.append(root)
let chatId='alpha', open=false, settings:Settings={...DEFAULT_SETTINGS,enabled:true,scenePulseMode:'observe'}
const sent:FrontendMessage[]=[]
let mutation=true, chatSends=0
const noop=()=>{}, listeners=new Map<string,Set<(p?:unknown)=>void>>()
let receive:(m:BackendMessage)=>void, activate:()=>void, drawerChanged:(s:ReturnType<typeof drawer>)=>void
const drawer=()=>({open,tabId:'journal'})
function state(){receive({type:'state',state:emptyState(chatId),writerBrief:'',settings,chatId,hasUser:true,permissions:{chats:true,chat_mutation:mutation}})}
function publish(id:string,band:'steady'|'learning'|'repeating',reason:string,suggestion:string|null,delivery:string,fields:Partial<ScenePulseView>={}){receive({type:'scene_pulse',chatId:id,pulse:{pace:'auto',queuedNote:null,lastAdded:null,band,reason,suggestion,delivery,...fields}})}
const ctx={ui:{registerDrawerTab:()=>({root,tabId:'journal',onActivate:(fn:()=>void)=>{activate=fn;return noop},destroy:noop}),
  events:{getDrawerState:drawer,onDrawerChange:(fn:typeof drawerChanged)=>{drawerChanged=fn;return noop}}},
  events:{on:(name:string,fn:(p?:unknown)=>void)=>{const group=listeners.get(name)??new Set();group.add(fn);listeners.set(name,group);return noop}},
  messages:{},composer:{send:()=>{chatSends++}},dom:{addStyle:(css:string)=>{const el=document.createElement('style');el.textContent=css;document.head.append(el);return noop}},
  getActiveChat:()=>({chatId}), onBackendMessage:(fn:typeof receive)=>{receive=fn;return noop},sendToBackend:(m:FrontendMessage)=>{
    sent.push(m);if(m.type==='get_state') state(); if(m.type==='save_settings'){settings={...settings,...m.settings};state()}
  }} as unknown as SpindleFrontendContext
const tick=()=>new Promise<void>(r=>setTimeout(r,0)), card=()=>root.querySelector<HTMLElement>('.lit-pulse')
const reads=()=>sent.flatMap(m=>m.type==='get_scene_pulse' ? [m.chatId] : [])
function check(ok:unknown,label:string){if(!ok) throw Error(label)}
async function tab(name:string){root.querySelector<HTMLButtonElement>('#lit-tab-'+name)!.click();await tick()}
async function mode(name:string){await tab('Settings')
  const radio=Array.from(root.querySelectorAll<HTMLInputElement>('input[name="lit-Scene Pulse mode"]')).find(r=>r.parentElement?.textContent===name)
  check(radio,'Missing mode: '+name);radio!.click();await tick();await tab('Overview')}
async function test(){
  check(window.innerWidth===320 && root.clientWidth===320,'Test must use a real 320px layout viewport')
  const dispose=setup(ctx);await tick();check(!reads().length,'Requested pulse while drawer closed')
  open=true;drawerChanged(drawer());activate();await tick();check(reads().length===1 && reads()[0]===chatId,'Wrong initial request')
  const reason='Recent replies: '+'x'.repeat(160)
  publish(chatId,'repeating',reason,'Offer a new detail.','Observe only.');await tick()
  const content=()=>card()?.textContent??''
  check(card()?.querySelector('[role=status]') && ['Repeating',reason,'Offer a new detail.','Observe only.'].every(v=>content().includes(v)),'Missing explanation')
  check(!card()?.querySelector('button') && !card()?.querySelector('[role=meter],[role=progressbar]'),'Unexpected control or score')
  check(card()!.scrollWidth<=card()!.clientWidth && card()!.getBoundingClientRect().right<=root.getBoundingClientRect().right,'Pulse overflows phone')
  open=false;drawerChanged(drawer());await tick();open=true;drawerChanged(drawer());activate();await tick();check(reads().length===2,'No request on reopen')
  await mode('Nudge');await new Promise(r=>setTimeout(r,400));check(settings.scenePulseMode==='nudge' && !content().includes(reason),'Mode change kept obsolete pulse')
  publish(chatId,'steady','New scene.',null,'Nudges on.');await tick()
  const select=card()!.querySelector('select')!
  check(select.value==='auto' && Array.from(select.options).map(o=>o.value).join(',')==='auto,hold,advance,neutral','Missing default or pace settings')
  const note='Private scene direction (do not quote): Stay with the current moment.'
  for(const pace of ['hold','advance','neutral'] as const){
    select.value=pace;select.dispatchEvent(new Event('change',{bubbles:true}));await tick()
    check(JSON.stringify(sent.at(-1))===JSON.stringify({type:'set_scene_pulse_pace',chatId,pace}) && !chatSends,'Wrong pace command')
    publish(chatId,'steady','New scene.',null,'Nudges on.',{pace,queuedNote:pace==='hold'?note:null,lastAdded:pace==='neutral'?{note,userIndex:12}:null});await tick()
    check(select.value===pace && content().includes('Queued note: '+note)===(pace==='hold') && content().includes('Last added to prompt (row 12): '+note)===(pace==='neutral'),'Incorrect pace or trace')
  }
  const [button,nudge]=card()!.querySelectorAll('button')
  check(button.textContent==='Pause 3 sends' && nudge.textContent==='Direct next reply','Missing actions')
  const bounds=card()!.getBoundingClientRect()
  for(const el of [button,nudge]){
    const r=el.getBoundingClientRect();check(r.height>=44 && r.width>=44 && r.left>=bounds.left && r.right<=bounds.right && el.scrollWidth<=el.clientWidth,'Clipped mobile button: '+el.textContent)
  }
  check(card()!.scrollWidth<=card()!.clientWidth && bounds.left>=0 && bounds.right<=320,'Nudge card exceeds viewport')
  check(button.getBoundingClientRect().right<=nudge.getBoundingClientRect().left && button.offsetTop===nudge.offsetTop,'Actions must fit side by side at 320px')
  const n=sent.length; nudge.click();await tick()
  check(sent.length===n+1 && JSON.stringify(sent[n])===JSON.stringify({type:'request_scene_nudge',chatId}) && !chatSends,'Manual nudge must send only the request')
  check(content().includes('Steady') && !content().includes('Suggestion:'),'Empty suggestion label')
  button.click();check(sent.filter(m=>m.type==='snooze_scene_pulse' && m.chatId==='alpha').length===1,'Wrong snooze command')
  publish(chatId,'steady','New scene.',null,'Paused for 3 more turns.');await tick();check(content().includes('Paused for 3 more turns.'),'Countdown missing')
  chatId='beta';button.click();check(sent.filter(m=>m.type==='snooze_scene_pulse').length===1,'Stale button sent snooze')
  const beforePace=sent.length;select.dispatchEvent(new Event('change',{bubbles:true}));check(sent.length===beforePace,'Stale selector changed chat pace')
  nudge.click();check(sent.filter(m=>m.type==='request_scene_nudge').length===1,'Stale button sent nudge')
  listeners.get('CHAT_SWITCHED')!.forEach(fn=>fn());await tick();publish('alpha','steady','Late alpha',null,'Paused');await tick()
  check(reads().at(-1)==='beta' && !/New scene|Paused|Late alpha/.test(root.textContent!), 'Stale chat report')
  publish('beta','learning','Not enough exchanges yet.',null,'Waiting.');await tick();check(content().includes('Learning') && !content().includes(note) && card()!.querySelector('select')!.value==='auto','Cross-chat pace or trace')
  const revoke=(granted:boolean)=>listeners.get('PERMISSION_CHANGED')!.forEach(fn=>fn({permission:'chat_mutation',granted}))
  const betaNudge=card()!.querySelectorAll('button')[1]
  revoke(false);betaNudge.click();publish('beta','steady','Late observation',null,'Paused');await tick()
  check(!card() && sent.filter(m=>m.type==='request_scene_nudge').length===1,'Revocation accepted a stale snapshot or action')
  revoke(true);await tick();check(reads().at(-1)==='beta' && !content().includes('Learning'),'Did not refresh after grant')
  publish('beta','steady','Refreshed',null,'Available');await tick();mutation=false;state();await tick();check(!card(),'Snapshot revocation retained observation')
  mutation=true;state();await tick();check(!content().includes('Refreshed'),'Snapshot grant restored stale observation')
  const before=reads().length
  root.querySelector<HTMLButtonElement>('[aria-label="Enable Li-Tracker"]')!.click();await tick();publish('beta','steady','Disabled',null,'Paused');await tick()
  check(!card() && before===reads().length,'Master did not disable pulse')
  await mode('Off');root.querySelector<HTMLButtonElement>('[aria-label="Enable Li-Tracker"]')!.click();await tick();activate();await tick()
  await new Promise(r=>setTimeout(r,400));check(settings.enabled && settings.scenePulseMode==='off' && !card() && before===reads().length,'Off did not disable pulse');dispose()
}
test().then(()=>parent.postMessage('PASS','*'),err=>parent.postMessage(String(err),'*'))
