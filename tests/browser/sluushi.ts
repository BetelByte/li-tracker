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
      getKeyboardState:() => ({visible:false}), onKeyboardChange:() => noop},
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
    el.scrollWidth <= el.clientWidth + 1, `${name} does not fit the 320px viewport`)
}
function button(root:HTMLElement, name:string) {
  const el = Array.from(root.querySelectorAll('button')).find(b =>
    (b.getAttribute('aria-label') || b.textContent).trim() === name)
  check(el && !el.disabled && el.getClientRects().length, `Missing active button: ${name}`)
  return el
}
function idle(label:string) {
  check(cursor === sent.length, `Unexpected command ${label}: ${JSON.stringify(sent.slice(cursor))}`)
}
const emptyView: SluushiView = {lines:[], commentary:false, connection:'Fixture connection', model:'Fixture model', canAsk:true, canStory:true}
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
  const box = checkbox('Include story context')
  if (box.checked !== story) box.click()
  text.value = question
  text.dispatchEvent(new Event('input', {bubbles:true}))
  idle('before manual ask')
  const submit = button(drawer, 'Ask Sluushi')
  fits(submit, 'Ask button')
  submit.click(); await tick()
  const m = take('ask')
  check(m.action === 'ask' && m.question === question && m.includeStory === story, 'Incorrect manual ask')
  idle('after manual ask')
  return m
}
const log = () => drawer.querySelector('[role=log]')?.textContent ?? ''
async function test() {
  check(innerWidth === 320, 'The fixture needs a 320px iframe')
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
  check(drawer.innerText.includes(emptyView.connection) && drawer.innerText.includes(emptyView.model), 'Missing route information')

  checkbox('Hide Sluushi button in chat').click()
  show(false); await tick(); idle('on hide')
  check(!slot.querySelector('button') && !drawer.querySelector('textarea'), 'The dock button or panel remained after hide')
  check(!extras.hidden && extras.textContent === 'Open Sluushi', 'Missing Extras action')
  extras.click(); await tick()
  await reply(take('open'), emptyView); idle('on reopen from Extras')
  check(!drawer.hidden && checkbox('Hide Sluushi button in chat').checked, 'Reopen lost the hide setting')

  for(const label of ['Catch me up','Who knows what?']) {
    const preset=button(drawer,label);fits(preset,label);preset.click();await tick();idle('after choosing a story question')
    check(checkbox('Include story context').checked && !!drawer.querySelector('textarea')?.value,'A preset did not prepare a story question')
  }
  const first = await ask('What did we see?', false)
  const answer = 'A' + 'b'.repeat(220), receipt = 'Fixture model · no RP text'
  const history:SluushiView = {...emptyView, lines:[{role:'you',text:'What did we see?'}, {role:'sluushi',text:answer,receipt}]}
  await reply(first, history)
  check([answer, receipt, 'What did we see?'].every(text => log().includes(text)), 'Missing answer or receipt')
  fits(drawer, 'Drawer'); fits(drawer.querySelector<HTMLElement>('[role=log]')!, 'Conversation history')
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
  const commentary = checkbox('Local commentary')
  check(!commentary.checked, 'Commentary is on before opt-in')
  commentary.click(); await tick()
  const enable = take('commentary')
  check(enable.action === 'commentary' && enable.enabled, 'Incorrect commentary command')
  await reply(enable, {...emptyView, commentary:true}); idle('after commentary opt-in')
  show(false); show(true); await tick()
  const note = 'New turns are available.'
  const local:SluushiView = {...emptyView, commentary:true, lines:[{role:'local',text:note}]}
  await reply(take('open'), local); idle('on reopen with commentary')
  check(checkbox('Local commentary').checked && log().includes('Local commentary') && log().includes(note), 'Missing local note')
  button(drawer, 'Clear Sluushi conversation').click()
  button(drawer, 'Keep conversation').click(); idle('after canceling clear')
  check(log().includes(note), 'Cancel removed the conversation')
  button(drawer, 'Clear Sluushi conversation').click(); idle('before clear confirmation')
  button(drawer, 'Confirm clear').click(); await tick()
  await reply(take('clear'), {...emptyView, commentary:true})
  check(!log().includes(note) && log().includes('No messages'), 'Clear did not reset the conversation')
  checkbox('Hide Sluushi button in chat').click(); show(false); await tick()
  fits(button(slot, 'Open Sluushi'), 'Restored dock button')
  companion.destroy(); idle('at teardown')
}
test().then(() => parent.postMessage('PASS', '*'), err => parent.postMessage(String(err), '*'))
