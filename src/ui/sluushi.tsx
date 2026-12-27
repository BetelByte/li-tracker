import { render } from 'preact'
import type { SpindleDrawerTabHandle, SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types'
import { tabIconSvg } from '../assets/sluushi-tab'
import { dockDrag } from './dock-drag'
import { SLUUSHI_LIMITS as L, type SluushiRequest, type SluushiResponse, type SluushiScope, type SluushiView } from '../companion'
import { readLocal, writeLocal } from './primitives'
import css from './sluushi.css' with {type:'text'}

type Command = Omit<Extract<SluushiRequest,{action:'ask'}>,'type'|'chatId'|'requestId'> |
  Omit<Extract<SluushiRequest,{action:'context'}>,'type'|'chatId'|'requestId'> |
  {action:'open'|'clear'} | {action:'commentary';enabled:boolean}
const hideKey = 'sluushi-hide-button'
const label = 'Open Sluushi'
const scopes:Record<SluushiScope,string> = {none:'No story context',recent:'Recent messages',full:'Full current chat'}
const presets = [
  ['Catch me up','Catch me up on the story in order. Which messages support the recap?'],
  ['Who knows what?','Who knows what? Separate what each character saw or heard from what we can only infer.'],
]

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
  let hidden = readLocal<boolean>(hideKey,false) === true, draft='', notice=''
  let details=false, scopeInput:SluushiScope='none', countInput=String(L.tail), detailOpener='[data-settings]'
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
    release(); view=undefined; draft=''; notice=''; confirming=false; details=false; scopeInput='none'; countInput=String(L.tail)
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
      view=msg.view
      if(action==='open' || action==='context') syncScope()
      if(action==='ask' || action==='clear') draft=''
      notice=action==='clear'?'Sluushi conversation cleared.':action==='context'?'Story context updated.':''
    }
    paint()
    if(showLatest && view) scrollLatest()
    if(action==='clear' && details) focus('[data-back]')
  }
  function visit(next:boolean) {
    if(disposed) return
    const changed=chat!==ctx.getActiveChat().chatId || session!==ctx.frontendSessionId
    if(open!==next || changed) {
      reset(); open=next; chat=ctx.getActiveChat().chatId; session=ctx.frontendSessionId
      if(open && canOpen()) { send({action:'open'}); if(returnFocus) focus('[role="log"]') }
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
  function syncScope() { scopeInput=view?.scope ?? 'none'; countInput=String(view?.recentCount ?? L.tail) }
  function scopeReady() {
    return view?.context?.fits===true && (view.scope==='none' || storyAvailable())
  }
  function scrollLatest() { const log=tab.root.querySelector<HTMLElement>('[role="log"]'); if(log) log.scrollTop=log.scrollHeight }
  function focus(selector:string) { tab.root.querySelector<HTMLElement>(selector)?.focus({preventScroll:true}) }
  function settings(value:boolean, opener='[data-settings]') {
    if(value) { detailOpener=opener; syncScope() }
    details=value; confirming=false; paint(); focus(value?'[data-back]':detailOpener)
  }
  function ask() {
    if(!current() || !askAvailable() || !scopeReady() || !view || !draft.trim() || draft.length>L.question || details || pending) return
    send({action:'ask',question:draft.trim(),includeStory:view.scope!=='none',scope:view.scope,recentCount:view.recentCount}); scrollLatest()
    if(pending) focus('[data-cancel]')
  }
  function paint() {
    if(disposed) return
    const drawer=ui?.getDrawerState?.(), keyboard=ui?.getKeyboardState?.()
    if(root) {
      render(!hidden && canOpen() && !open && !drawer?.open && !keyboard?.visible ?
        <button {...drag.props} class="lit-sluushi-launcher" type="button" title={`${label} · Drag to move · Home to reset`} aria-label={label}><Portrait/></button> : null,root)
      drag.layout()
    }
    if(!open) { render(null,tab.root); return }
    // The 1.3 drawer can resize for the keyboard or remain behind it. Cap the
    // chat at the visible bottom; do not subtract the keyboard height twice.
    if(keyboard?.visible) {
      const rect=tab.root.getBoundingClientRect(), scale=tab.root.offsetHeight?rect.height/tab.root.offsetHeight:1
      const visual=window.visualViewport
      const bottom=(visual?.offsetTop || 0) + Math.min(visual?.height ?? Infinity,keyboard.viewportHeight)
      if(Number.isFinite(bottom) && scale>0) tab.root.style.setProperty('--sluushi-visible',`${Math.max(0,(bottom-rect.top)/scale)}px`)
    } else tab.root.style.removeProperty('--sluushi-visible')
    const waiting=!!pending, asking=pending?.action==='ask', ready=askAvailable(), canStory=storyAvailable()
    const scope=view?.scope, count=view?.recentCount ?? L.tail, countValue=Number(countInput)
    const scopeName=!view?.context?'Context not confirmed':scope==='recent'?`Last ${count} messages`:scope?scopes[scope]:'Context not confirmed'
    const canApply=!!view && !waiting && (scopeInput==='none' || canStory) && (scopeInput!=='recent' || (Number.isInteger(countValue) && countValue>=1 && countValue<=L.recentMax))
    const status=loggedOut?'Sign in to use Sluushi.':!session?'This host does not support session-specific replies.':!chat?'Open a chat to use Sluushi.':!canOpen()?'Chat or panel access is not available.':
      notice || (asking ? stopping?'Stopping the request…':'Waiting for a reply…':waiting?'Checking…':view && !ready?'Tracker text model unavailable.':'Out-of-character companion')
    const presetsAvailable=ready && !waiting && canStory
    render(<main class="lit-scope lit-sluushi" aria-label="Sluushi companion" onKeyDown={e=>{
      if(details && e.key==='Escape') { e.stopPropagation(); e.preventDefault(); settings(false) }
    }}>
      <header class="lit-sluushi-header"><Portrait/><div class="lit-sluushi-title"><h1>Sluushi</h1><p role="status">{status}</p></div>
        {details?<button type="button" class="lit-btn" data-back onClick={()=>settings(false)}>Back</button>:
          <button type="button" class="lit-btn" data-settings disabled={asking} aria-label="Companion settings" title="Companion settings" onClick={()=>settings(true)}>Settings</button>}</header>
      {details && <section class="lit-sluushi-settings" aria-label="Companion settings">
        <section><h2>Story context</h2>
          <p>Choose which public roleplay messages Sluushi can read from this chat. Both your messages and assistant replies count.</p>
          <form onSubmit={e=>{e.preventDefault(); if(canApply) send({action:'context',scope:scopeInput,recentCount:scopeInput==='recent'?countValue:count})}}>
            <label>Messages to include<select class="lit-select" value={scopeInput} disabled={!view || waiting} onChange={e=>{scopeInput=e.currentTarget.value as SluushiScope;paint()}}>
              {(['none','recent','full'] as const).map(key=><option value={key} key={key} disabled={key!=='none' && !canStory}>{scopes[key]}</option>)}
            </select></label>
            {scopeInput==='recent' && <label>Number of recent messages (1–{L.recentMax})<input class="lit-input" type="number" min="1" max={L.recentMax} step="1" required value={countInput} disabled={waiting} onInput={e=>{countInput=e.currentTarget.value;paint()}}/></label>}
            <button class="lit-btn" disabled={!canApply}>Apply context</button>
          </form>
          <p><strong>Current: {scopeName}</strong>{view?.context && view.scope!=='none' && <> · {view.context.userTurns} user / {view.context.assistantTurns} assistant</>}</p>
          <p>{view?.context?.note ?? 'No context preview is available.'}</p>
          {scope && <p>{scope==='none'?'Without story context, up to 2 recent general exchanges can accompany your question. No earlier story answers are sent.':'With story context, up to 2 earlier companion questions can accompany your question. They are not story evidence. No previous model answers are sent.'}</p>}
          {view && !canStory && <small>Story access is unavailable.</small>}
        </section>
        <section><h2>Model and cost</h2><dl>
          <div><dt>Connection</dt><dd>{view?.connection || 'Not confirmed'}</dd></div>
          <div><dt>Model</dt><dd>{view?.model || 'Not confirmed'}</dd></div>
        </dl><p>Sending a question can make 1 model request. Provider charges can apply. Opening this chat or changing its settings does not call the model.</p></section>
        <section><h2>Companion preferences</h2>
          <label class="lit-sluushi-check"><input type="checkbox" checked={view?.commentary===true} disabled={waiting || !view || (!view.commentary && !canStory)} onChange={e=>send({action:'commentary',enabled:e.currentTarget.checked})}/> Local commentary</label>
          <p>When on, Sluushi can add a local note when you open this panel after 6 new turns, at most once every 10 minutes. No model request.</p>
          <label class="lit-sluushi-check"><input type="checkbox" checked={hidden} onChange={e=>toggleHidden(e.currentTarget.checked)}/> Hide Sluushi button in chat</label>
          <p>You can still open Sluushi from Extras or the drawer. Drag the square button to move it, or press Home when it has focus to reset it.</p>
          <p class="lit-sluushi-resize-hint">On desktop, drag the edge of an unpinned drawer for a wider chat.</p>
          <button type="button" class="lit-btn" onClick={drag.resetPosition}>Reset Sluushi button position</button>
        </section>
        <section><h2>Conversation</h2>{confirming ? <div role="group" aria-label="Confirm clear conversation"><p>Clear only this chat’s Sluushi conversation? This does not change the RP chat or your context settings.</p><div class="lit-sluushi-actions">
          <button type="button" class="lit-btn" data-keep-thread onClick={()=>confirmClear(false)}>Keep conversation</button><button type="button" class="lit-btn" onClick={()=>{if(confirming && view) send({action:'clear'})}}>Confirm clear</button>
        </div></div> : <button type="button" class="lit-btn" data-clear-thread disabled={waiting || !view?.lines.length} onClick={()=>confirmClear(true)}>Clear Sluushi conversation</button>}</section>
      </section>}
      <div class="lit-sluushi-log" role="log" aria-label="Conversation history" aria-live="polite" tabIndex={0} hidden={details}>
        {view?.lines.map((line,i)=><article class="lit-sluushi-line" data-role={line.role} key={i}><strong>{line.role==='sluushi' && <Portrait/>}{line.role==='you'?'You':line.role==='local'?'Local commentary':'Sluushi'}</strong><p>{line.text}</p>{line.receipt && <small>{line.receipt}</small>}</article>)}
        {asking && pending?.action==='ask' && <article class="lit-sluushi-line" data-role="you"><strong>You</strong><p>{pending.question}</p><small>Pending reply</small></article>}
        {!asking && view && !view.lines.length && <div class="lit-sluushi-empty"><h2>Start a conversation</h2><p>Ask Sluushi a question without adding a turn to your roleplay.</p>
          {canStory && <div class="lit-sluushi-actions" role="group" aria-label="Story question drafts">{presets.map(([name,text])=><button type="button" key={name} class="lit-btn" disabled={!presetsAvailable} onClick={()=>{
            draft=text; if(view?.scope==='none') { settings(true,'[data-scope]'); scopeInput='recent';paint(); focus('select') }
            else { paint(); focus('textarea') }
          }}>{name}</button>)}</div>}
        </div>}
        {current() && !waiting && (!view || !ready) && <button type="button" class="lit-btn" onClick={()=>send({action:'open'})}>Check connection</button>}
      </div>
      <form class="lit-sluushi-compose" hidden={details} onSubmit={e=>{e.preventDefault();ask()}} autoComplete="off">
        <button type="button" data-scope disabled={asking} class="lit-sluushi-scope" id="sluushi-context" title="Change story context" onClick={()=>settings(true,'[data-scope]')}>Context: {scopeName}{scope && view?.context && !scopeReady()?' · unavailable':''} ▸</button>
        <div class="lit-sluushi-entry"><textarea title="Ctrl+Enter or Command+Enter to send" aria-label="Question for Sluushi" placeholder="Message Sluushi…" rows={2} value={asking?'':draft} maxLength={L.question} disabled={!ready || waiting} onInput={e=>{draft=e.currentTarget.value; paint()}} onKeyDown={e=>{
          if(e.key==='Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); ask() }
        }}/>
        {asking ? <button class="lit-btn" type="button" data-cancel disabled={stopping} onClick={()=>{stopAsk();paint()}}>Cancel request</button>:
          <button class="lit-btn lit-sluushi-send" type="submit" disabled={waiting || !ready || !scopeReady() || !draft.trim()} aria-describedby="sluushi-context">Send</button>}</div>
      </form></main>,tab.root)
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
