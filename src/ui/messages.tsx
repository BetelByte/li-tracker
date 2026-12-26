import { render, type ComponentChildren } from 'preact'
import type { SpindleFrontendContext, SpindleMessageTagIntercept } from 'lumiverse-spindle-types'
import { CYOA_TAGS, type Settings, type StagedPick, type FrontendMessage } from '../shared'
import { Budget, readLocal, writeLocal } from './primitives'

const hidden = ['dashboard', 'hiddenplots', 'json']
const tags = ['scene', ...Object.values(CYOA_TAGS)]
const plain = (s:string) => s.replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_,k:string) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '}[k] ?? '')).trim()
const parts = (s:string,tag:string) => [...s.matchAll(new RegExp(`<${tag}(?=\\s|>)([^>]*)>([\\s\\S]*?)</${tag}\\s*>`,'gi'))]
function scenePart(s:string,name:string) {
  const self = s.match(new RegExp(`<${name}\\s+[^>]*?(?:value|text)\\s*=\\s*(?:"([^"]*)"|'([^']*)')[^>]*/>`,'i'))
  return plain(parts(s,name)[0]?.[2] ?? self?.[1] ?? self?.[2] ?? '')
}
function picks(tag:string,content:string):StagedPick[] {
  return parts(content,tag===CYOA_TAGS.major?'mchoice':tag===CYOA_TAGS.multi?'option':'choice').slice(0,12).map(([,attrs,body])=>{
    const cost=Number(attrs.match(/\bcost\s*=\s*["']?(\d+)/i)?.[1] ?? 1)
    return {title:plain(body),cost:cost>=1 && cost<=3 ? cost : 1}
  }).filter(p=>p.title)
}
function choiceEnabled(settings:Settings,tag:string) {
  return settings.enabled && settings.cyoa.enabled && tag!=='scene' && (tag!==CYOA_TAGS.major || settings.cyoa.major)
}
type Entry={cards:Map<string,string>; source?:string; swipe?:number; selected?:string; confirm?:{tag:string;title:string}; error?:string}
type RawMessage={id:string;chat_id?:string;content:string;is_user:boolean;role?:string;swipe_id?:number;extra?:Record<string,unknown>}
type MessageEvent={messageId?:string; chatId?:string; generationId?:string; generationType?:string; backgroundSwipe?:boolean; inserted?:boolean; message?:RawMessage}
// Lumiverse 1.3 chat_attachment creates a separate empty ImageGen row.
// An attachment on a real reply, an empty staged reply, and a user upload
// are NOT that row. Never skip an unknown, non-image turn to find choices.
function auxiliary(m:RawMessage) {
  return !m.is_user && (!assistantMessage(m) || (!m.content.trim() && !!m.extra?.image_gen && Array.isArray(m.extra.attachments) && m.extra.attachments.length>0))
}
// Short local revision key. Do not store the reply or private tags in localStorage.
function revision(s:string) {let n=2166136261;for(let i=0;i<s.length;i++) n=Math.imul(n^s.charCodeAt(i),16777619);return `${s.length}:${n>>>0}`}
function assistantMessage(m:RawMessage) {return !m.is_user && (!m.role || m.role==='assistant') && !m.extra?.is_system && m.extra?.role!=='system' && m.extra?.spindle_role!=='system'}
type Model={chatId:string|null;settings:Settings;staged:StagedPick[];canSend:boolean}
export function mountMessages(ctx:SpindleFrontendContext,get:()=>Model,send:(m:FrontendMessage)=>boolean,dock?:HTMLElement, attachImage?:(root:HTMLElement,id:string)=>()=>void) {
  const entries = new Map<string,Entry>(), reads = new Map<string,symbol>(), tried=new Set<string>()
  const canIntercept=typeof ctx.messages?.registerTagInterceptor==='function'
  // The 1.3 frontend implements getRecent (local store projection), not the
  // async get() present in some versions of spindle-types. The store sorts by
  // index_in_chat. The DOM can omit the latest turn if the list is virtualized.
  const messages=ctx.messages as typeof ctx.messages & {getRecent?(limit:number):RawMessage[]}
  const nonStory=new Set<string>(), generations=new Set<string>()
  let ahead:string|null=null
  function recent(n:number) {return messages?.getRecent?.(n).filter(m=>m.chat_id===chatId) ?? []}
  function latest() {
    let id=messages?.getLatestMessageId?.() ?? null, offset=-1
    if(ahead){if(id===ahead || messages?.listMessageIds?.().includes(ahead)) ahead=null;else return null}
    while(id && nonStory.has(id)) id=messages?.getMessageIdAtIndex?.(--offset) ?? null
    return id
  }
  let active=true, queued=false, chatId:string|null=null, trayId:string|null=null, expanded=false
  let sending:{observe:(m:RawMessage)=>void}|undefined, pending:{title:string;add:boolean}|undefined, stageTimer:ReturnType<typeof setTimeout>|undefined
  const storageKey=(id:string,e:Entry)=>`pick-v2:${chatId}:${id}:${e.swipe??0}:${e.source??revision([...e.cards.values()].join('\n'))}`
  // ui.mount() returns one root per mount name, not one per message. The
  // 1.3.0 UI decorator gets a separate root for each live body-after slot.
  // Its UI signature is not present in spindle-types 0.6.88.
  type MessagePlacement={registerDomDecorator?(options:{mount:'message_body_after';render:(root:HTMLElement)=>()=>void}):()=>void}
  const placements=new Map<HTMLElement,string>()
  const clearStage=()=>{pending=undefined; clearTimeout(stageTimer)}
  function syncChat() {
    const next=ctx.getActiveChat().chatId
    if(next!==chatId){entries.clear();reads.clear();tried.clear();clearStage();nonStory.clear();generations.clear();sending=undefined;ahead=null;chatId=next;trayId=null;expanded=false}
  }
  function entry(id:string) {
    let e=entries.get(id)
    if(!e){e={cards:new Map()};entries.set(id,e)}
    return e
  }
  function current(id:string,e:Entry,tag:string) {
    const m=get()
    return active && !!chatId && chatId===ctx.getActiveChat().chatId && chatId===m.chatId && entries.get(id)===e && !e.selected && !generations.size &&
      (!ctx.messages?.getLatestMessageId || latest()===id) && choiceEnabled(m.settings,tag) && e.cards.has(tag)
  }
  function stage(id:string,e:Entry,tag:string,p:StagedPick) {
    if(pending || sending || !current(id,e,tag)) return
    const staged=get().staged, add=!staged.some(s=>s.title===p.title)
    if(add && staged.reduce((n,s)=>n+s.cost,0)+p.cost>3) return
    pending={title:p.title,add}
    if(!send({type:'stage_pick',pick:p,add})) clearStage()
    else stageTimer=setTimeout(()=>{clearStage();refresh()},5000)
    refresh()
  }
  async function choose(id:string,e:Entry,tag:string,title:string) {
    if(sending || !current(id,e,tag) || !get().canSend || e.confirm?.title!==title || e.confirm.tag!==tag) return
    const composer=ctx.composer, draft=composer?.getState()
    if(!composer || !draft?.mounted || draft.chatId!==chatId) {e.error='The chat composer is unavailable.';refresh();return}
    // Never replace a draft, even if it changed after the first tap.
    if(draft.text.length){e.error='Send or clear your draft first. Your draft has not changed.';refresh();return}
    const key=storageKey(id,e), targetChat=chatId, before=new Set(messages?.listMessageIds?.() ?? [])
    let committed=false
    // InputArea.handleSend can resolve without creating a message (e.g. a
    // failed save). Only a NEW matching durable user row confirms this send.
    const observe=(m:RawMessage)=>{
      if(committed || !active || m.chat_id!==targetChat || !m.is_user || before.has(m.id) || m.content!==title) return
      committed=true;e.selected=title;writeLocal(key,title)
      if(tag===CYOA_TAGS.major && ctx.getActiveChat().chatId===targetChat && choiceEnabled(get().settings,tag) && !send({type:'record_major',choice:title,messageId:id})) e.error='Choice sent. The journal could not record it.'
    }
    const attempt={observe};sending=attempt; e.confirm=undefined; e.error=undefined; refresh()
    try {
      composer.setText(title); await composer.send()
      if(!committed && active && targetChat===ctx.getActiveChat().chatId && before.size) recent(8).forEach(observe)
      if(!committed) throw new Error('No committed choice')
    } catch(err) {
      if(committed || !active) return
      const now=composer.getState()
      if(now.mounted && now.chatId===targetChat && now.text===title) composer.setText(draft.text)
      e.error=String(err).includes('COMPOSER_BUSY')?'Wait for the current reply, then try again.':'The choice could not be sent.'
    } finally {if(sending===attempt) sending=undefined;refresh()}
  }
  // Inline and floating views render these same controls and use one pending
  // confirmation, one send lock, and the same authoritative backend budget.
  function card(id:string,e:Entry,tag:string,content:string):ComponentChildren {
    const m=get()
    if(tag==='scene') {
      if(!m.settings.enabled) return null
      const t=m.settings.trackers
      const values=[['◷',t.scene && scenePart(content,'datetime')],['☂',t.weather && scenePart(content,'weather')],['⌖',t.scene && scenePart(content,'location')]].filter(([,v])=>v) as string[][]
      return values.length ? <div key={tag} class="lit-msg-chips" aria-label="Scene">{values.map(([icon,v])=><span key={icon} class="lit-msg-chip"><span aria-hidden="true">{icon}</span>{v}</span>)}</div> : null
    }
    if(!choiceEnabled(m.settings,tag)) return null
    const options=picks(tag,content); if(!options.length) return null
    const multi=tag===CYOA_TAGS.multi, major=tag===CYOA_TAGS.major
    const used=m.staged.reduce((n,p)=>n+p.cost,0), available=current(id,e,tag)
    const composer=ctx.composer?.getState(), canSend=m.canSend && !!composer?.mounted && composer.chatId===chatId
    const confirm=available && e.confirm?.tag===tag ? e.confirm.title : undefined
    return <section key={tag} class={`lit-cyoa ${major?'major':multi?'multi':''}`}><h3 class="lit-cyoa-head">{major?'◆ Crossroads':multi?'⊞ Stage your actions':'↳ Choose your path'}{multi && <span class="lit-cyoa-right">{Math.max(0,3-used)} / 3 points left</span>}</h3>
      {multi && <Budget used={used}/>}<div class="lit-cyoa-list">{options.map((p,i)=>{
        const staged=multi && m.staged.some(s=>s.title===p.title)
        return <button key={i} type="button" class={`lit-choice ${e.selected===p.title?'picked':''}`} aria-pressed={multi?staged:undefined} disabled={!available || !!sending || (multi ? !!pending || (!staged && used+p.cost>3) : !canSend)} onClick={()=>{
          if(multi) stage(id,e,tag,p); else if(current(id,e,tag) && !sending){e.confirm={tag,title:p.title};e.error=undefined;refresh()}
        }}><span class="lit-choice-n" aria-hidden="true">{i+1}</span><span class="lit-choice-text">{p.title}</span>{multi && <span class="lit-choice-cost">{p.cost} pt</span>}</button>
      })}</div>{confirm && <div class="lit-send-check"><p>Send “{confirm}” as your next message?</p><div class="lit-send-actions"><button type="button" class="lit-btn" onClick={()=>void choose(id,e,tag,confirm)}>Send choice</button><button type="button" class="lit-btn" onClick={()=>{e.confirm=undefined;e.error=undefined;refresh()}}>Cancel</button></div></div>}
      {multi && <p class="lit-cyoa-hint">Commit on your next message.</p>}{!multi && e.selected && <p class="lit-cyoa-done">✓ Choice sent</p>}</section>
  }
  function collapse() {expanded=false;const e=trayId && entries.get(trayId);if(e){e.confirm=undefined;e.error=undefined}}
  function paintTray(id:string|null) {
    if(!dock) return
    const e=id && entries.get(id), ui=ctx.ui.events
    const cards=e && !e.selected && get().chatId===chatId && !generations.size && !ui?.getKeyboardState?.().visible && !ui?.getDrawerState?.().open ? [...e.cards].filter(([tag,body])=>choiceEnabled(get().settings,tag) && picks(tag,body).length) : []
    if(!id || !e || !cards.length){collapse();trayId=null;render(null,dock);return}
    if(id!==trayId){collapse();trayId=id}
    const hide=()=>{collapse();refresh();dock.querySelector<HTMLButtonElement>('.lit-choices-chip')?.focus({preventScroll:true})}
    render(<div class="lit-scope lit-choices-widget" data-open={expanded?'':undefined} onKeyDown={ev=>{if(expanded && ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();hide()}}}>
      <button type="button" class="lit-choices-chip" aria-expanded={expanded} aria-controls={expanded?'lit-floating-choices':undefined} onClick={()=>{if(expanded) hide();else {expanded=true;refresh()}}}><span aria-hidden="true">⑂</span> Choices <span aria-hidden="true">{expanded?'−':'+'}</span></button>
      {expanded && <section id="lit-floating-choices" role="region" aria-label="Current choices" class="lit-choices-tray" tabIndex={0}>{cards.map(([tag,body])=>card(id,e,tag,body))}{e.error && <p role="alert" class="lit-banner danger">{e.error}</p>}<button type="button" class="lit-btn" onClick={hide}>Close choices</button></section>}</div>,dock)
  }
  function refresh() {
    if(!active || queued) return
    queued=true;queueMicrotask(()=>{
      queued=false;if(!active) return
      syncChat();const m=get()
      // Cold mount: classify trailing image rows even if their original socket
      // notifications predate this frontend. Usually only one row is needed.
      let id=latest()
      for(let n=1;id && !tried.has(id) && messages?.getRecent && n<=256;n*=2){
        const tail=recent(n);for(const row of tail.reverse()) {if(!tried.has(row.id)) raw(row.id,row);if(!auxiliary(row)) break}
        id=latest();if(tail.length<n) break
      }
      if(pending && m.staged.some(s=>s.title===pending?.title)===pending.add) clearStage()
      for(const [root,key] of placements){
        const e=entries.get(key)
        const body=e && [...e.cards].map(([tag,content])=>card(key,e,tag,content)).filter(Boolean)
        render(e && body?.length ? <div class="lit-scope lit-msg">{body}{e.error && <p class="lit-banner danger" role="alert">{e.error}</p>}</div> : null,root)
      }
      paintTray(id)
      if(id && dock && m.settings.enabled && m.settings.cyoa.enabled && !entries.has(id) && !tried.has(id) && !generations.size) void loadRaw(id)
      if(!canIntercept) for(const key of placements.values()) if(!entries.has(key) && !tried.has(key)) void loadRaw(key)
    })
  }
  function receive(p:SpindleMessageTagIntercept) {
    syncChat();if(!active || !p.messageId || !p.chatId || p.chatId!==chatId || p.isUser || p.isStreaming) return
    // Tag delivery has no swipe identity. Once we have a canonical message,
    // a late display intercept must not overwrite its selected swipe.
    if(entries.get(p.messageId)?.source===undefined && !nonStory.has(p.messageId)) entry(p.messageId).cards.set(p.tagName,p.content)
    refresh()
  }
  function raw(id:string,m:RawMessage) {
    tried.add(id)
    if(auxiliary(m)) nonStory.add(id);else nonStory.delete(id)
    if(!assistantMessage(m) || nonStory.has(id)){entries.delete(id);return}
    const content=m.content, source=revision(content), swipe=m.swipe_id??0, old=entries.get(id)
    // appendMessageAttachment changes only extra. Keep confirmation, pending
    // send and selection on both surfaces. An edit or new swipe gets new state.
    if(old?.source===source && old.swipe===swipe) return
    const e:Entry={source,swipe,cards:new Map()};entries.set(id,e)
    // Strip private blocks before finding public cards. Never use an alternate
    // swipe, dashboard JSON, plot, or reasoning text to populate the picker.
    const publicText=content.replace(/<(dashboard|hiddenplots|json|think|thinking)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'')
    for(const tag of tags) for(const [,,body] of parts(publicText,tag)) e.cards.set(tag,body)
    if(e.cards.size) e.selected=readLocal(storageKey(id,e),undefined)
  }
  async function loadRaw(id:string) {
    const requestedChat=chatId, token=Symbol()
    if(!requestedChat || !ctx.messages?.get) return
    tried.add(id)
    reads.set(id,token)
    try {
      const m=await ctx.messages.get(id)
      if(!active || reads.get(id)!==token || requestedChat!==ctx.getActiveChat().chatId || !m || (m.chat_id && m.chat_id!==requestedChat)) return
      raw(id,m);refresh()
    } catch { /* Older hosts can lack message reads. */ }
    finally {if(reads.get(id)===token) reads.delete(id)}
  }
  const off=canIntercept ? [...hidden,...tags].map(tagName=>ctx.messages.registerTagInterceptor({tagName,removeFromMessage:true},hidden.includes(tagName)?()=>{}:receive)) : []
  // Do not guess at a card descendant or use the card itself as a fallback.
  // Without a body-after slot the journal and floating choices remain usable.
  const unregister=(ctx.ui as MessagePlacement).registerDomDecorator?.({
    mount:'message_body_after',render(root){
      const key=ctx.dom.getMessageId(root)
      if(!active || !key) return ()=>{}
      root.classList.add('lit-msg-slot')
      // One host registration per owner/mount. Preact owns the cards child;
      // the image adapter owns its sibling and shares the host slot lifetime.
      const cards = root.ownerDocument.createElement('div')
      cards.className='lit-card-slot';root.appendChild(cards)
      placements.set(cards,key)
      const imageSlot = attachImage && root.ownerDocument.createElement('div')
      if (imageSlot) {imageSlot.className='lit-image-slot';root.appendChild(imageSlot)}
      const detach=imageSlot && attachImage?.(imageSlot,key);refresh()
      return ()=>{detach?.();imageSlot?.remove();placements.delete(cards);render(null,cards);cards.remove()}
    }
  })
  if(unregister) off.push(unregister)
  const on=(name:string,fn:(p:MessageEvent)=>void)=>off.push(ctx.events.on(name,p=>{
    syncChat();const data=(p??{}) as MessageEvent, scope=data.chatId ?? data.message?.chat_id
    if(!scope || scope===chatId) fn(data)
  }))
  for(const name of ['CHAT_CHANGED','CHAT_SWITCHED','CHARACTER_MESSAGE_RENDERED','USER_MESSAGE_RENDERED']) on(name,()=>refresh())
  on('MESSAGE_SENT',({message,inserted})=>{
    if(message && typeof message.content==='string'){
      sending?.observe(message);raw(message.id,message)
      // Retire an old story even when the socket event precedes the store.
      // Do not retire it for an inserted history row or a native image row.
      if(!inserted && !auxiliary(message) && messages?.getLatestMessageId?.()!==message.id && !messages?.listMessageIds?.().includes(message.id)) ahead=message.id
    }
    refresh()
  })
  // Native image jobs use IMAGE_GEN_* / IMAGE_UPLOADED, not foreground
  // GENERATION_* events. Leave all foreground text types under the guard.
  const foreground=(p:MessageEvent)=>!p.backgroundSwipe && p.generationType!=='quiet'
  on('GENERATION_STARTED',p=>{if(foreground(p)){generations.add(p.generationId??'foreground');collapse();refresh()}})
  for(const name of ['GENERATION_ENDED','GENERATION_STOPPED']) on(name,p=>{if(foreground(p)){generations.delete(p.generationId??'foreground');refresh()}})
  for(const name of ['MESSAGE_SWIPED','SWIPE_EDITED','MESSAGE_EDITED','MESSAGE_DELETED']) on(name,data=>{
    const id=data.messageId ?? data.message?.id
    if(id){
      reads.delete(id)
      if(name==='MESSAGE_DELETED'){entries.delete(id);nonStory.delete(id);tried.add(id);if(ahead===id) ahead=null}
      else if(data.message && typeof data.message.content==='string') raw(id,data.message)
      else {entries.delete(id);tried.delete(id);nonStory.delete(id);void loadRaw(id)}
    }
    refresh()
  })
  const ui=ctx.ui.events
  if(ctx.composer?.onChange) off.push(ctx.composer.onChange(refresh))
  if(ui?.onKeyboardChange) off.push(ui.onKeyboardChange(refresh))
  if(ui?.onDrawerChange) off.push(ui.onDrawerChange(refresh))
  refresh()
  return {refresh,destroy(){active=false;off.forEach(stop=>stop());clearStage();reads.clear();tried.clear();for(const root of placements.keys()) render(null,root);placements.clear();entries.clear();if(dock)render(null,dock)}}
}
