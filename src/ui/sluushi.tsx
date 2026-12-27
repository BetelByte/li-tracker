import { render } from 'preact'
import type { SpindleDrawerTabHandle, SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types'
import { tabIconSvg } from '../assets/sluushi-tab'
import { dockDrag } from './dock-drag'
import { SLUUSHI_LIMITS as L, type SluushiRequest, type SluushiResponse, type SluushiView } from '../companion'
import { readLocal, writeLocal } from './primitives'
import css from './sluushi.css' with {type:'text'}

type Command = Pick<Extract<SluushiRequest,{action:'ask'}>,'action'|'question'|'includeStory'> |
  {action:'open'|'clear'} | {action:'commentary';enabled:boolean}
const hideKey = 'sluushi-hide-button'
const label = 'Open Sluushi'
const storyContext = `Sends your question and up to 2 previous questions from this thread. Those questions are not evidence. Evidence is public text from up to ${L.tail} recent selected RP turns (${L.evidenceChars.toLocaleString('en-US')} characters total). No earlier model answers are sent.`
const generalContext = 'Sends your question and up to 2 consecutive recent general question-and-answer pairs that used no RP text. No RP turns or earlier story answers are sent.'

export function mountSluushi(ctx:SpindleFrontendContext, root:HTMLElement|undefined):{destroy():void} {
  // Older hosts can provide only the journal tab. Do not render into its root.
  let tab:SpindleDrawerTabHandle
  try {
    tab=ctx.ui.registerDrawerTab({id:'sluushi',title:'Sluushi',description:'Ask your out-of-character companion',iconSvg:tabIconSvg,keywords:['companion','story','recap']})
    if(!tab?.root || !tab.onActivate || !tab.activate || !tab.destroy || tab.root.classList.contains('lit-tab-root')) return {destroy(){}}
  } catch { return {destroy(){}} }
  // Resolve from the extension's declared public directory, not the bundle URL.
  // Spindle can load the entry as a blob while serving this PNG from its versioned route.
  const portrait = ctx.assets?.url('sluushi.png')
  function Portrait() {
    // The adjacent name or button label names the image for screen readers.
    return <span class="lit-sluushi-portrait" aria-hidden="true"><span>S</span><img src={portrait} hidden={!portrait} alt="" draggable={false} onError={e=>{e.currentTarget.hidden=true}}/></span>
  }
  const removeStyle = ctx.dom.addStyle(css), ui = ctx.ui.events
  const off:Array<()=>void> = [], denied = new Set<string>()
  tab.root.classList.add('lit-sluushi-root')
  let extras:SpindleInputBarActionHandle|undefined
  let session = ctx.frontendSessionId, chat = ctx.getActiveChat().chatId
  let pending:SluushiRequest|undefined, view:SluushiView|undefined, timer:ReturnType<typeof setTimeout>|undefined
  let disposed=false, open=false, loggedOut=false, stopping=false, confirming=false, returnFocus=false
  let hidden = readLocal<boolean>(hideKey,false) === true, draft='', story=false, notice=''
  const canOpen = () => !disposed && !loggedOut && !!chat && !denied.has('chats') && !denied.has('ui_panels')
  const current = () => canOpen() && open && !!session && session===ctx.frontendSessionId && chat===ctx.getActiveChat().chatId
  const storyAvailable = () => view?.canStory===true && !denied.has('chat_mutation')
  const askAvailable = () => view?.canAsk===true && !!view.connection?.trim() && !!view.model?.trim() && !denied.has('generation')
  function release() { clearTimeout(timer); pending=undefined; stopping=false }
  function stopAsk() {
    if(pending?.action!=='ask' || stopping) return
    stopping=true
    try { ctx.sendToBackend({type:'sluushi',action:'cancel',chatId:pending.chatId,requestId:pending.requestId} satisfies SluushiRequest) }
    catch { stopping=false; notice='Could not send the cancel request.' }
  }
  function reset() {
    // Detach first. A synchronous or late terminal message cannot restore this view.
    const ask=pending?.action==='ask' && !stopping ? pending : undefined
    release(); view=undefined; draft=''; story=false; notice=''; confirming=false
    if(ask) try { ctx.sendToBackend({type:'sluushi',action:'cancel',chatId:ask.chatId,requestId:ask.requestId} satisfies SluushiRequest) } catch { /* No longer attached. */ }
  }
  function send(command:Command) {
    if(!current() || !chat || pending) return
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('')
    const msg:SluushiRequest={type:'sluushi',chatId:chat,requestId,...command}
    pending=msg; notice=''; confirming=false
    if(command.action==='open') view=undefined
    timer=setTimeout(()=>{
      if(pending!==msg) return
      stopAsk(); release(); view=undefined; notice='No confirmation arrived. Check the connection before you ask again.'; paint()
    },command.action==='ask'?100_000:25_000)
    paint()
    try { ctx.sendToBackend(msg) } catch { release(); view=undefined; notice='Could not contact Sluushi.'; paint() }
  }
  // Open is a local read. Its targeted reply is the authority for route and
  // availability; until it arrives, neither Ask nor story access is enabled.
  function receive(payload:unknown) {
    const msg=payload as SluushiResponse
    if(msg?.type!=='sluushi_view' || !current() || !pending || msg.requestId!==pending.requestId || msg.chatId!==chat) return
    const action=pending.action, log=tab.root.querySelector<HTMLElement>('[role="log"]')
    const showLatest=action==='open' || (log && log.scrollHeight-log.scrollTop-log.clientHeight<4)
    release()
    if(msg.error || !msg.view || !Array.isArray(msg.view.lines)) {
      // Do not keep an old route, availability flag, or private snapshot after an error.
      view=undefined; notice=msg.error || 'Sluushi did not return a view. Check the connection.'
    } else {
      view=msg.view; if(!storyAvailable()) story=false
      if(action==='ask' || action==='clear') draft=''
      notice=action==='clear'?'Sluushi conversation cleared.':''
    }
    paint()
    if(showLatest && log && view) log.scrollTop=log.scrollHeight
  }
  function visit(next:boolean) {
    if(disposed) return
    const changed=chat!==ctx.getActiveChat().chatId || session!==ctx.frontendSessionId
    if(open!==next || changed) {
      reset(); open=next; chat=ctx.getActiveChat().chatId; session=ctx.frontendSessionId
      if(open && canOpen()) send({action:'open'})
    }
    paint()
  }
  function activate() { if(!disposed) tab.activate() }
  const drag = dockDrag(root,{key:'sluushi-launcher-position',defaultOffset:54},()=>{returnFocus=true; activate()})
  function toggleHidden(value:boolean) { hidden=value; writeLocal(hideKey,value); paint() }
  function confirmClear(value:boolean) {
    confirming=value; paint()
    tab.root.querySelector<HTMLButtonElement>(value?'[data-keep-thread]':'[data-clear-thread]')?.focus()
  }
  function ask() {
    if(!current() || !askAvailable() || !draft.trim() || draft.length>L.question || confirming) return
    send({action:'ask',question:draft.trim(),includeStory:story && storyAvailable()})
  }
  function paint() {
    if(disposed) return
    const drawer=ui?.getDrawerState?.()
    if(root) {
      render(!hidden && canOpen() && !open && !drawer?.open && !ui?.getKeyboardState?.().visible ?
        <button {...drag.props} class="lit-sluushi-launcher" type="button" title={`${label} · Drag to move · Home to reset`} aria-label={label}><Portrait/></button> : null,root)
      drag.layout()
    }
    if(!open) { render(null,tab.root); return }
    const waiting=!!pending, asking=pending?.action==='ask', ready=askAvailable(), canStory=storyAvailable()
    const status=loggedOut?'Sign in to use Sluushi.':!session?'This host does not support session-specific replies. Update the host to use Sluushi.':!chat?'Open a chat to use Sluushi.':!canOpen()?'Chat or panel access is not available.':
      notice || (asking ? stopping?'Waiting for cancel confirmation…':'Waiting for Sluushi…':waiting?'Checking Sluushi…':view && !ready?'The tracker text model is not available.':'')
    render(<main class="lit-scope lit-sluushi" aria-label="Sluushi companion">
      <header class="lit-sluushi-header"><Portrait/><div><h1>Sluushi</h1><p>Out-of-character companion</p></div></header>
      <section class="lit-sluushi-card" aria-label="Model and cost"><dl>
        <div><dt>Connection</dt><dd>{view?.connection || 'Not confirmed'}</dd></div>
        <div><dt>Model</dt><dd>{view?.model || 'Not confirmed'}</dd></div>
        <div><dt>Cost</dt><dd>Ask sends at most 1 model request. Provider charges can apply. Opening this panel does not call the model.</dd></div>
      </dl></section>
      <p class="lit-sluushi-status" role="status">{status}</p>
      {current() && !waiting && (!view || !ready) && <button type="button" class="lit-btn" onClick={()=>send({action:'open'})}>Check connection</button>}
      <section aria-label="Sluushi conversation" class="lit-sluushi-card"><h2>Conversation</h2>
        <div class="lit-sluushi-log" role="log" aria-label="Conversation history" tabIndex={0}>
          {view?.lines.length ? view.lines.map((line,i)=><div class="lit-sluushi-line" key={i}><strong>{line.role==='sluushi' && <Portrait/>}{line.role==='you'?'You':line.role==='local'?'Local commentary':'Sluushi'}</strong><p>{line.text}</p>{line.receipt && <small>{line.receipt}</small>}</div>) : <p>{view?'No messages in this thread.':'No confirmed conversation.'}</p>}
        </div></section>
      <form class="lit-sluushi-card" onSubmit={e=>{e.preventDefault();ask()}} autoComplete="off">
        <label class="lit-sluushi-check"><input type="checkbox" checked={story && canStory} disabled={waiting || !canStory} onChange={e=>{story=e.currentTarget.checked;paint()}}/> Include story context</label>
        <p id="sluushi-context"><strong>Context: </strong>{story && canStory?storyContext:generalContext}</p>
        {view && !canStory && <small>Story access is unavailable.</small>}
        <div class="lit-sluushi-actions lit-sluushi-presets" role="group" aria-label="Story question presets">{[
          ['Catch me up','Catch me up on the recent story in order. Which public turns support the recap?'],
          ['Who knows what?','Who knows what? Separate what each character saw or heard from what we can only infer.'],
        ].map(([name,text])=><button type="button" key={name} class="lit-btn" disabled={waiting || !ready || !canStory || confirming} onClick={()=>{
          if(current() && storyAvailable()) { draft=text; story=true; paint() }
        }}>{name}</button>)}</div>
        <label class="lit-sluushi-question">Question for Sluushi<textarea rows={3} value={draft} maxLength={L.question} disabled={!view || waiting || !ready || confirming} onInput={e=>{draft=e.currentTarget.value; paint()}}/></label>
        <div class="lit-sluushi-actions"><button class="lit-btn" type="submit" disabled={waiting || !ready || !draft.trim() || confirming} aria-describedby="sluushi-context">Ask Sluushi</button>
          {asking && <button class="lit-btn" type="button" disabled={stopping} onClick={()=>{stopAsk();paint()}}>Cancel request</button>}</div>
      </form>
      <section class="lit-sluushi-card" aria-label="Companion settings"><h2>Companion settings</h2>
        <label class="lit-sluushi-check"><input type="checkbox" checked={view?.commentary===true} disabled={waiting || !view || (!view.commentary && !canStory)} onChange={e=>send({action:'commentary',enabled:e.currentTarget.checked})}/> Local commentary</label>
        <small>Off by default. When on, Sluushi can add a local note when you open this panel after 6 new turns, at most once every 10 minutes. Turn it off to pause. No model request.</small>
        <label class="lit-sluushi-check"><input type="checkbox" checked={hidden} onChange={e=>toggleHidden(e.currentTarget.checked)}/> Hide Sluushi button in chat</label>
        <small>You can still open Sluushi from Extras or the drawer. Drag the chat button to move it, or focus it and press Home to reset it.</small>
        <button type="button" class="lit-btn" onClick={drag.resetPosition}>Reset Sluushi button position</button>
        {confirming ? <div role="group" aria-label="Confirm clear conversation"><p>Clear only this chat’s Sluushi conversation? This does not change the RP chat.</p><div class="lit-sluushi-actions">
          <button type="button" class="lit-btn" data-keep-thread onClick={()=>confirmClear(false)}>Keep conversation</button><button type="button" class="lit-btn" onClick={()=>{if(confirming && view) send({action:'clear'})}}>Confirm clear</button>
        </div></div> : <button type="button" class="lit-btn" data-clear-thread disabled={waiting || !view?.lines.length} onClick={()=>confirmClear(true)}>Clear Sluushi conversation</button>}
      </section></main>,tab.root)
  }
  function onPermission(raw:unknown) {
    const p=raw as {extensionId?:string;permission?:string;granted?:boolean;allGranted?:string[]}|null
    if(p?.extensionId && p.extensionId!=='li_tracker') return
    reset()
    for(const name of ['generation','chats','chat_mutation','ui_panels']) {
      const granted=Array.isArray(p?.allGranted)?p.allGranted.includes(name):p?.permission===name?p.granted===true:undefined
      if(granted===false) denied.add(name); else if(granted===true) denied.delete(name)
    }
    if(current()) send({action:'open'}); else paint()
  }
  const syncChat=()=>{drag.observe(); visit(open)}
  off.push(ctx.onBackendMessage(receive),ctx.events.on('CHAT_CHANGED',syncChat),ctx.events.on('CHAT_SWITCHED',syncChat),
    ctx.events.on('USER_LOGGED_OUT',()=>{loggedOut=true; reset(); paint()}),ctx.events.on('PERMISSION_CHANGED',onPermission),ctx.events.on('SPINDLE_PERMISSION_CHANGED',onPermission),
    tab.onActivate(()=>{
      // activate() can select the tab before it opens the drawer. Do not issue
      // a read for that intermediate state; the open event will start the visit.
      const drawer=ui?.getDrawerState?.()
      if(!drawer || (drawer.open && drawer.tabId===tab.tabId)) visit(true)
    }))
  if(ui?.onKeyboardChange) off.push(ui.onKeyboardChange(paint))
  if(ui?.onDrawerChange) off.push(ui.onDrawerChange(s=>{
    visit(s.open && s.tabId===tab.tabId)
    if(!s.open && returnFocus) { returnFocus=false; drag.focus() }
    else if(s.open && s.tabId!==tab.tabId) returnFocus=false
  }))
  try { extras=ctx.ui.registerInputBarAction({id:'open-sluushi',label,iconUrl:portrait}); off.push(extras.onClick(activate)) } catch { /* The independent drawer tab still works. */ }
  const drawer=ui?.getDrawerState?.(); visit(!!drawer?.open && drawer.tabId===tab.tabId)
  return {destroy(){if(disposed) return; disposed=true; reset(); off.forEach(fn=>fn()); extras?.destroy(); drag.destroy(); if(root) render(null,root); render(null,tab.root); tab.destroy(); removeStyle()}}
}
