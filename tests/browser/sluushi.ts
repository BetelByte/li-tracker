// Test the real companion UI. The host records commands and controls reply order.
import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import type { SluushiRequest, SluushiResponse, SluushiView } from '../../src/companion'
import { mountSluushi } from '../../src/ui/sluushi'
import css from '../../src/styles.css' with {type:'text'}
import dockCss from '../../src/ui/chat-dock.css' with {type:'text'}

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw Error(label)
}
function channel<T>() {
  const listeners = new Set<(value: T) => void>()
  return {
    on(fn: (value: T) => void) { listeners.add(fn); return () => listeners.delete(fn) },
    emit(value: T) { listeners.forEach(fn => fn(value)) },
  }
}
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const noop = () => {}
const drawer = document.createElement('section'), extras = document.createElement('button')
const dock = document.createElement('div')
dock.style.cssText = 'position:absolute;bottom:60px;width:100%'
const slot = dock.appendChild(document.createElement('div'))
slot.className = 'lit-sluushi-slot'
drawer.hidden = true
extras.hidden = true
document.body.append(extras, dock, drawer)
let chatId = 'alpha', tabId = ''
drawer.style.cssText='position:fixed;top:64px;right:0;width:min(calc(100% - 144px),900px);height:calc(100% - 64px);background:#171424'
let keys=false
const keyboard=()=>({visible:keys,insetBottom:keys?360:0,viewportHeight:innerHeight-(keys?360:0),viewportWidth:innerWidth})
const keyboardChanged=channel<ReturnType<typeof keyboard>>()
const drawerState = () => ({open: !drawer.hidden, tabId})
const activation = channel<void>(), drawerChange = channel<ReturnType<typeof drawerState>>()
const switched = channel<{chatId:string}>(), backend = channel<SluushiResponse>()
const sent: SluushiRequest[] = []
function show(open: boolean) {
  drawer.hidden = !open
  drawerChange.emit(drawerState())
  if (open) activation.emit()
}
const ctx = {
  ui: {
    registerDrawerTab({id}: {id:string}) {
      tabId = id
      return {tabId, root:drawer, activate:() => show(true), onActivate:activation.on, destroy:noop}
    },
    registerInputBarAction({label}: {label:string}) {
      extras.textContent = label
      extras.hidden = false
      return {onClick(fn: () => void) { extras.onclick = fn; return () => { extras.onclick = null } }, destroy:noop}
    },
    events: {getDrawerState:drawerState, onDrawerChange:drawerChange.on,
      getKeyboardState:keyboard, onKeyboardChange:keyboardChanged.on},
  },
  dom: {addStyle(css:string) {
    const style = document.createElement('style'); style.textContent = css; document.head.append(style)
    return () => style.remove()
  }},
  events: {on:(name:string, fn:(event:{chatId:string}) => void) => name === 'CHAT_SWITCHED' ? switched.on(fn) : noop},
  frontendSessionId:'mock-document', getActiveChat: () => ({chatId}), onBackendMessage:backend.on,
  sendToBackend: (m:SluushiRequest) => sent.push(m),
} as unknown as SpindleFrontendContext

// Consume each command once. An extra ask on mount or open must fail the check.
let cursor = 0
function take(action:SluushiRequest['action'], chat = chatId) {
  const m = sent[cursor++]
  check(m?.type === 'sluushi' && m.action === action && m.chatId === chat &&
    typeof m.requestId === 'string' && m.requestId.length > 0,
    `Expected ${action} for ${chat}; got ${JSON.stringify(m)}`)
  return m
}
function fits(el:HTMLElement, name:string) {
  const r = el.getBoundingClientRect()
  check(r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth &&
    el.scrollWidth <= el.clientWidth + 1, `${name} does not fit the ${innerWidth}px viewport`)
}
function button(root:HTMLElement, name:string) {
  const el = Array.from(root.querySelectorAll('button')).find(b =>
    !b.closest('[hidden]') && (b.getAttribute('aria-label') || b.textContent).trim() === name)
  check(el && !el.disabled && el.getClientRects().length, `Missing active button: ${name}`)
  return el
}
function idle(label:string) {
  check(cursor === sent.length, `Unexpected command ${label}: ${JSON.stringify(sent.slice(cursor))}`)
}
const emptyView: SluushiView = {scope:'none',recentCount:16,context:{userTurns:0,assistantTurns:0,fits:true,note:'No RP messages will be sent.'},lines:[], commentary:false, connection:'Fixture connection', model:'Fixture model', canAsk:true, canStory:true}
async function reply(m:SluushiRequest, view:SluushiView) {
  backend.emit({type:'sluushi_view', chatId:m.chatId, requestId:m.requestId, view})
  await tick()
}

function checkbox(label:string) {
  const box = Array.from(drawer.querySelectorAll<HTMLInputElement>('input[type=checkbox]')).find(el =>
    el.labels?.[0]?.textContent?.trim() === label)
  check(box && !box.disabled, `Missing active checkbox: ${label}`)
  return box
}
async function ask(question:string, story:boolean) {
  const text = drawer.querySelector('textarea')
  check(text && !text.disabled, 'Question field is unavailable')
  text.value = question
  text.dispatchEvent(new Event('input', {bubbles:true}))
  idle('before manual ask')
  const submit = button(drawer, 'Send')
  fits(submit, 'Ask button')
  submit.click(); await tick()
  const m = take('ask')
  check(m.action === 'ask' && m.question === question && m.includeStory === story && m.scope === (story?'full':'none'), 'Incorrect manual ask')
  idle('after manual ask')
  return m
}
const log = () => drawer.querySelector('[role=log]')?.textContent ?? ''
async function test() {
  ctx.dom.addStyle(css + '\n' + dockCss)
  const companion = mountSluushi(ctx, slot)
  await tick(); idle('on mount')
  const launch = button(slot, 'Open Sluushi')
  fits(launch, 'Dock button')
  const r = launch.getBoundingClientRect()
  check(r.width === r.height && r.width >= 44, 'The dock button must be square and at least 44px wide')
  launch.click(); await tick()
  check(!drawer.hidden, 'The dock button did not open the drawer')
  await reply(take('open'), emptyView); idle('on open')
  const settings=()=>button(drawer,'Companion settings').click(), back=()=>button(drawer,'Back').click()
  const logEl=()=>drawer.querySelector<HTMLElement>('[role=log]')!
  const changed=(el:HTMLElement)=>el.dispatchEvent(new Event('change',{bubbles:true}))
  const apply=(scope:'none'|'full'|'recent',count:number)=>{
    const select=drawer.querySelector('select')!; select.value=scope; changed(select)
    if(scope==='recent') {const n=drawer.querySelector<HTMLInputElement>('input[type=number]')!;n.value=String(count);n.dispatchEvent(new Event('input',{bubbles:true}))}
    button(drawer,'Apply context').click();const m=take('context');check(m.action==='context' && m.scope===scope && m.recentCount===count,'Wrong context choice');return m
  }
  check(!drawer.innerText.includes(emptyView.model),'Verbose settings displaced the transcript')
  settings(); check(document.activeElement?.hasAttribute('data-back') && drawer.innerText.includes(emptyView.model) && drawer.innerText.includes(emptyView.connection),'Missing settings or keyboard focus')
  checkbox('Hide Sluushi button in chat').click();back()
  check(document.activeElement?.hasAttribute('data-settings'),'Focus did not return to Settings')
  show(false);await tick();idle('on hide')
  check(!slot.querySelector('button') && !drawer.querySelector('textarea'),'Hidden panel remained')
  extras.click();await tick();await reply(take('open'),emptyView)
  settings();check(checkbox('Hide Sluushi button in chat').checked,'Reopen lost preference');back()
  for(const name of ['Who knows what?','Catch me up']) {
    button(drawer,name).click();idle('after choosing a draft');check(document.activeElement===drawer.querySelector('select'),'The preset did not request explicit context consent');back()
    check(!!drawer.querySelector('textarea')?.value,'Missing preset draft')
  }
  const first = await ask('What did we see?', false)
  const answer='A'+'b'.repeat(1800), receipt='Fixture model · no RP text'
  const history:SluushiView={...emptyView,lines:[{role:'you',text:'What did we see?'},{role:'sluushi',text:answer,receipt}]}
  await reply(first,history)
  check([answer,receipt,'What did we see?'].every(v=>log().includes(v)),'Missing answer or receipt')
  fits(drawer,'Drawer');fits(logEl(),'Conversation history')
  check(!drawer.innerText.includes('Catch me up') && logEl().scrollHeight>logEl().clientHeight && drawer.scrollHeight<=drawer.clientHeight+1,'History must scroll without moving the composer')
  const scopeChip=()=>drawer.querySelector<HTMLButtonElement>('[data-scope]')!
  scopeChip().click();const m=apply('recent',7)
  const recent:SluushiView={...history,scope:'recent',recentCount:7,context:{fits:false,note:'Too large. Select fewer messages.',userTurns:3,assistantTurns:4}}
  await reply(m,recent);check(drawer.innerText.includes(recent.context.note),'Missing limit');back();
  const blockedText=drawer.querySelector('textarea')!;blockedText.value='Can you see it?';blockedText.dispatchEvent(new Event('input',{bubbles:true}))
  check(drawer.querySelector<HTMLButtonElement>('.lit-sluushi-send')?.disabled,'Send must not use a partial selection')
  check(scopeChip().textContent.includes('Last 7 messages') && scopeChip().textContent.includes('unavailable'),'Missing scope limit before send')
  settings();const full:SluushiView={...history,scope:'full',recentCount:7,context:{fits:true,note:'The selection fits.',userTurns:5,assistantTurns:5}}
  await reply(apply('full',7),full);back();idle('after context selection')
  const textarea=drawer.querySelector('textarea')!;textarea.focus();keys=true;keyboardChanged.emit(keyboard());await tick()
  const sendRect=drawer.querySelector('[type=submit]')!.getBoundingClientRect()
  check(textarea===document.activeElement && sendRect.bottom<=keyboard().viewportHeight+1 && sendRect.top>=64,'Keyboard covers Send or removed focus')
  keys=false;keyboardChanged.emit(keyboard());await tick()
  if(innerWidth>900)check(logEl().clientWidth>=800,'Desktop panel did not use the resized host width')
  const query='What did I say about the map near the start?'
  const older=await ask(query,true)
  check(older.action==='ask' && older.recentCount===7 && log().includes(query),'Missing pending question or full context')
  const earlier='You said the map was under the cabin floor.'
  const conversation:SluushiView={...full,lines:[...history.lines,{role:'you',text:query},{role:'sluushi',text:earlier,receipt:'Full current chat · 5 user / 5 assistant'}]}
  logEl().scrollTop=0
  await reply(older,conversation);check(log().includes(earlier) && logEl().scrollTop<2,'A reply moved a reader away from older messages')
  const u=logEl().querySelector('[data-role=you]')!.getBoundingClientRect(), a=logEl().querySelector('[data-role=sluushi]')!.getBoundingClientRect()
  check(u.right>a.right && u.left>a.left,'The speakers must align to opposite sides')
  const cancelAsk=await ask('Please stop this one.',true);button(drawer,'Cancel request').click();check(take('cancel').requestId===cancelAsk.requestId,'Cancel request mismatch')
  backend.emit({type:'sluushi_view',chatId,requestId:cancelAsk.requestId,error:'The request stopped. No retry was made.'});await tick()
  check(drawer.innerText.includes('No retry') && textarea.value==='Please stop this one.','Cancel lost the draft or error')
  button(drawer,'Check connection').click();await reply(take('open'),conversation);idle('after cancel recovery')
  const pending = await ask('Who saw it?', true)
  chatId = 'beta'; switched.emit({chatId}); await tick()
  check(take('cancel', 'alpha').requestId === pending.requestId, 'Chat switch canceled the wrong request')
  const readBeta = take('open'); idle('on chat switch')
  const late:SluushiView = {...emptyView, lines:[{role:'sluushi',text:'Late alpha reply'}]}
  await reply(pending, late)
  // Match each key separately. Neither the old chat nor an old request can update beta.
  await reply({...readBeta, chatId:'alpha'}, late)
  await reply({...pending, chatId:'beta'}, late)
  check(!drawer.innerText.includes(answer) && !drawer.innerText.includes('Late alpha reply'), 'Stale content after chat switch')
  await reply(readBeta, emptyView)
  settings();const commentary = checkbox('Local commentary')
  check(!commentary.checked, 'Commentary is on before opt-in')
  commentary.click(); await tick()
  const enable = take('commentary')
  check(enable.action === 'commentary' && enable.enabled, 'Incorrect commentary command')
  await reply(enable, {...emptyView, commentary:true}); idle('after commentary opt-in')
  show(false); show(true); await tick()
  const note = 'New turns are available.'
  const local:SluushiView = {...emptyView, commentary:true, lines:[{role:'local',text:note}]}
  await reply(take('open'), local); idle('on reopen with commentary')
  settings();check(checkbox('Local commentary').checked && log().includes('Local commentary') && log().includes(note), 'Missing local note')
  button(drawer, 'Clear Sluushi conversation').click()
  check(document.activeElement?.hasAttribute('data-keep-thread'),'Clear confirmation must focus the safe action')
  button(drawer, 'Keep conversation').click(); idle('after canceling clear')
  check(log().includes(note), 'Cancel removed the conversation')
  button(drawer, 'Clear Sluushi conversation').click(); idle('before clear confirmation')
  button(drawer, 'Confirm clear').click(); await tick()
  await reply(take('clear'), {...emptyView, commentary:true})
  check(!log().includes(note) && log().includes('Start a conversation'), 'Clear did not reset the conversation')
  checkbox('Hide Sluushi button in chat').click(); show(false); await tick()
  fits(button(slot, 'Open Sluushi'), 'Restored dock button')
  companion.destroy(); idle('at teardown')
}
test().then(() => parent.postMessage('PASS', '*'), err => parent.postMessage(String(err), '*'))
