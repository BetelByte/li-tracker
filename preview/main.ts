// Local, in-memory host. Never connects to Lumiverse or to a provider.
import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { setup } from '../src/frontend'
import { scanFixture } from './scan-fixture'
import { applyCorrection } from '../src/corrections'
import { writerBrief } from '../src/backend/brief'
import type { IllustrationView } from '../src/illustrations'
import { DEFAULT_SETTINGS, emptyState, type BackendMessage, type FrontendMessage } from '../src/shared'
const $ = <T extends HTMLElement = HTMLElement>(q:string) => document.querySelector<T>(q)!
const query = new URLSearchParams(location.search)
let chatId = 'preview'; let state = emptyState(chatId), settings = structuredClone(DEFAULT_SETTINGS)
if (!query.has('empty')) {
  state.updatedAt = Date.now()
  state.scene = {location:'The Saltglass Observatory at the Northern Breakwater', datetime:'Seventeenth of Frostwane · 19:42, after the last ferry', weather:'Wind-driven rain; patches of sea fog along the harbor wall', timeOfDay:'evening', weatherKind:'rain'}
  state.outfits = [{id:'mira', character:'Mira Vale', look:'Fieldwear', description:'A rain-darkened expedition coat with brass clasps.'},{id:'ivo', character:'Ivo Ren', look:'Harbor watch uniform', description:'A slate jacket, salt-stained cuffs and leather gloves.'}]
  state.relationships = [{id:'a',from:'Mira Vale',to:'Ivo Ren',stage:'Uneasy allies',mood:'Guarded warmth',tension:'medium',bond:72,trust:61,arousal:28,note:'Ivo lent Mira the tide clock.',history:[41,52,66,72]}]
  state.secrets = [{id:'r',holder:'Ivo',topic:'The red logbook',detail:'The missing entries are tide readings.',revealed:false,knows:['Ivo'],unaware:['Mira']}]
  state.stats = [{id:'st',group:'Mira',label:'Stamina',value:8,max:10}]
  state.personaStats = [{id:'ps',group:'Navigator',label:'Sounding line',value:'Ready'}]
  state.npcs = [{id:'n',name:'Captain Linn',role:'Pilot',description:'She knows the harbor by sound.',status:'On watch',firstSeen:'At the jetty'}]
  state.plots = [{id:'p',title:'The drowned bell',detail:'The bell rings below the pier.',unlock:'Find the bronze key.',progress:30,revealed:false}]
  state.motives = [{id:'m',who:'Mira',wants:'Bring the ferry home',why:'The fog is thickening.',status:'Active'}]
  state.ledger = {flags:{beacon_lit:true},majorChoices:[{id:'choice',at:Date.now(),choice:'Light the eastern beacon'}],revealedPlots:[]}
}
// Show each toggle independently, without changing or deleting the saved snapshot.
if (query.has('track')) {
  const active = query.get('track')!.split(',')
  for (const k of Object.keys(settings.trackers) as (keyof typeof settings.trackers)[]) settings.trackers[k]=active.includes(k)
}
const journal = $('#journal'), action = $<HTMLButtonElement>('#action'), extras = $('#extras-toggle'), draft = $('#composer input')
// Optional current-turn card for the combined dock and drawer smoke check.
const choice = query.has('choice'), replyId='preview-reply'
if (choice) settings.cyoa.enabled=true
const bubble=$('#stream p'), draftInput=draft as HTMLInputElement
let sends=0
const keyboard = () => ({visible:document.activeElement === draft})
const drawer = () => ({open:!journal.hidden, tabId:'li-tracker'})
const drawerListeners = new Set<(v:ReturnType<typeof drawer>)=>void>(), keyboardListeners = new Set<()=>void>()
const backendListeners = new Set<(v:BackendMessage)=>void>()
const activations = new Set<()=>void>()
function show(open:boolean) { journal.hidden=!open; drawerListeners.forEach(fn=>fn(drawer())); if(open) activations.forEach(fn=>fn()) }
function dismissExtras() {action.hidden=true; extras.setAttribute('aria-expanded','false')}
extras.onclick=()=>{action.hidden=!action.hidden; extras.setAttribute('aria-expanded',String(!action.hidden))}
$('#theme').onclick=()=>{const el=document.documentElement;el.dataset.themeMode=el.dataset.themeMode==='dark'?'light':'dark'}
$('#close').onclick=()=>show(false)
document.onkeydown=e=>{if(e.key==='Escape' && !journal.hidden) show(false)}
draft.onfocus = draft.onblur = () => queueMicrotask(()=>keyboardListeners.forEach(fn=>fn()))
const push = (v:BackendMessage) => backendListeners.forEach(fn=>fn(v))
const permissions={chats:true,chat_mutation:true,ui_panels:!query.has('no-panels'),generation:true,image_gen:true,images:true}
const studio: IllustrationView = {enabled:false,every:4,used:0,last:'Off. No automatic requests.',profile:null,reference:null,gallery:[]}
const chatListeners = new Set<()=>void>()
const hostEvents = new Map<string,Set<(p?:unknown)=>void>>()
const event = (name:string,p?:unknown)=>hostEvents.get(name)?.forEach(fn=>fn(p))
const scan = query.has('scan') ? scanFixture(push,id=>{ chatId=id; state=emptyState(id); chatListeners.forEach(fn=>fn()) }) : undefined
if (scan) Object.assign(window,{scanFixture:scan,scanHostEvent:event})
const snapshot=()=>push({type:'state',state,settings,scanStatus:scan?.status,writerBrief:writerBrief(state,settings),studio,chatId,hasUser:true,permissions})
const ctx = {
  ui:{
    mount:()=>$('#dock').appendChild(document.createElement('div')),
    registerDrawerTab:()=>({root:$('#drawer'),tabId:'li-tracker',activate:()=>show(true),onActivate:(fn:()=>void)=>{activations.add(fn);return ()=>activations.delete(fn)},destroy:()=>{}}),
    registerInputBarAction:({label}:{label:string})=>({onClick:(fn:()=>void)=>{action.textContent=label;action.onclick=()=>{dismissExtras();fn()};return ()=>{action.onclick=null}},destroy:()=>{action.hidden=true}}),
    createFloatWidget:()=>{const el=document.createElement('div');el.id='widget';document.body.append(el);return {root:el,destroy:()=>el.remove()}},
    events:{getKeyboardState:keyboard, getDrawerState:drawer, onDrawerChange:(fn:(v:ReturnType<typeof drawer>)=>void)=>{drawerListeners.add(fn);return ()=>drawerListeners.delete(fn)}, onKeyboardChange:(fn:()=>void)=>{keyboardListeners.add(fn);return ()=>keyboardListeners.delete(fn)}},
  },
  dom:{addStyle:(css:string)=>{const s=document.createElement('style');s.textContent=css;document.head.append(s);return ()=>s.remove()},
    listMessageElements:()=>choice?[{messageId:replyId,element:bubble}]:[],
    inject:(el:HTMLElement)=>el.appendChild(document.createElement('span')),uninject:(el:HTMLElement)=>el.remove()},
  frontendSessionId:query.has('legacy') ? undefined : 'mock-document',
  host:{capabilities:{'composer-v1':1,'frontend-session-origin-v1':1}},
  messages:{getLatestMessageId:()=>choice?replyId:null,get:async()=>({id:replyId,chat_id:chatId,is_user:false,content:'<cyoa><choice>Check the tide clock</choice></cyoa>'})},
  composer:{getState:()=>({mounted:true,chatId,text:draftInput.value}),setText:(s:string)=>{draftInput.value=s},send:async()=>{bubble.dataset.sends=String(++sends);draftInput.value=''}},
  getActiveChat:()=>({chatId}), events:{on:(name:string,fn:()=>void)=>{const fns=name==='CHAT_SWITCHED' ? chatListeners : hostEvents.get(name) ?? new Set(); hostEvents.set(name,fns); fns.add(fn); return ()=>fns.delete(fn)},emit:()=>{}},
  onBackendMessage:(fn:(v:BackendMessage)=>void)=>{backendListeners.add(fn);return ()=>backendListeners.delete(fn)},
  sendToBackend:(m:FrontendMessage)=>{
    if(m.type==='get_state') snapshot()
    else if(m.type==='scan_preview_watch') scan?.watches.push(m)
    else if(m.type==='stop_scan' || m.type==='rescan') scan?.command(m)
    else if(m.type==='save_settings'){settings={...settings,...m.settings};snapshot()}
    else if(m.type==='correct_record'){
      let error: string | null = null
      try { state=applyCorrection(state,settings,m); snapshot() }
      catch (e) { error=e instanceof Error ? e.message : 'Correction failed.' }
      push({type:'correction_result',chatId:m.chatId,requestId:m.requestId,error})
    }
    else if(m.type==='list_options') push({type:'options',options:{connections:[],imageConnections:[],imageGenAvailable:false}})
    else if(m.type==='illustration_control' && m.chatId===chatId && m.action==='interval' && m.every && m.every>=1 && m.every<=50){studio.every=m.every;snapshot()}
  },
} as unknown as SpindleFrontendContext
const stop=setup(ctx); window.addEventListener('pagehide',stop,{once:true})
