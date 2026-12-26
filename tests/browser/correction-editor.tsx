// Local fixture. See check-correction-editor.py. No host or provider connection.
import { render } from 'preact'
import { CorrectionEditor } from '../../src/ui/correction-editor'
import { correctionRows, correctionUnlockBefore, type CorrectionCommand } from '../../src/corrections'
import { DEFAULT_SETTINGS, emptyState, type CorrectionResult } from '../../src/shared'
import css from '../../src/styles.css' with {type: 'text'}

const root = document.createElement('main')
root.className = 'lit-scope lit-col'
root.style.width = 'min(100%, 320px)'
document.body.append(root)
const style = document.createElement('style'); style.textContent = css; document.head.append(style)
const report = document.createElement('output'); document.body.append(report)
const chatId = 'test-chat'
let state = emptyState(chatId), settings = {...DEFAULT_SETTINGS}, tab = 'Secrets'
let result: CorrectionResult | undefined, accept = true
const sent: CorrectionCommand[] = []
function draw() {
  render(<CorrectionEditor {...{state, settings, tab, result}} send={m => {
    if (m.type !== 'correct_record') throw Error('Unexpected message')
    sent.push(m); return accept
  }} />, root)
}
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0))
function check(ok: unknown, message: string): asserts ok { if (!ok) throw Error(message) }
async function click(label: string) {
  const el = Array.from(root.querySelectorAll('button')).find(b => b.textContent === label)
  check(el && !el.disabled, `Missing action: ${label}`); el.click(); await tick()
}
function input(label: string) {
  const el = Array.from(root.querySelectorAll('label')).find(l => l.querySelector('span')?.textContent === label)?.control
  check(el instanceof HTMLInputElement, `Missing input: ${label}`); return el
}
async function optIn(label: string) {
  const box = Array.from(root.querySelectorAll('label')).find(l => l.textContent === label)?.control
  check(box instanceof HTMLInputElement && box.type === 'checkbox' && !box.checked, `Expected unchecked option: ${label}`)
  box.click(); await tick()
}
function noSecrets() {
  const values = Array.from(root.querySelectorAll('input,textarea,select'), el => (el as HTMLInputElement).value).join(' ')
  check(!/private-|Spoiler name/.test(root.outerHTML + values), 'Hidden data in DOM')
}
async function test() {
  state.secrets = [{id: 'private-id', topic: 'private-topic', holder: 'private-holder', detail: 'private-detail', knows: ['Spoiler name, Jr.'], unaware: [], revealed: false}]
  const base = correctionRows(state, 'secrets')[0].before
  draw(); await click('Edit records'); noSecrets()
  await click('Reveal and edit')
  check(input('Topic').value === 'private-topic', 'Reveal did not open the row')
  check(Array.from(root.querySelectorAll('textarea')).some(el => el.value === 'Spoiler name, Jr.'), 'List was split or shown as JSON')
  input('Topic').value = 'Revised topic'; input('Topic').dispatchEvent(new Event('input', {bubbles: true})); await tick()
  state = {...state, secrets: state.secrets.map(s => ({...s, topic: 'Broadcast topic'}))}; draw()
  check(input('Topic').value === 'Revised topic', 'Broadcast overwrote the draft')
  check(root.scrollWidth <= root.clientWidth, 'Narrow form overflows')
  accept = false; await click('Save'); check(root.querySelector('[role=alert]'), 'Missing transport error')
  accept = true; await click('Save'); const command = sent[sent.length - 1]
  check(command.before === base && command.id === 'private-id' && command.fields.topic === 'Revised topic' && command.chatId === chatId, 'Wrong edit command')
  check(!('permanent' in command), 'Edit opted into a permanent rule by default')
  result = {type: 'correction_result', chatId: 'other', requestId: command.requestId, error: null}; draw(); await tick()
  check(input('Topic').disabled, 'Accepted a result from another chat')
  result = {...result, chatId, requestId: 'old'}; draw(); await tick(); check(input('Topic').disabled, 'Accepted an old result')
  result = {...result, requestId: command.requestId, error: 'Record changed.'}; draw(); await tick()
  check(root.querySelector('[role=alert]')?.textContent === result.error && !input('Topic').disabled, 'Missing backend error')
  await click('Cancel'); noSecrets(); await click('Reveal and edit'); await click('Delete'); await click('Keep record')
  check(sent.length === 2, 'Delete did not wait for confirmation'); await click('Delete')
  await optIn('Keep removed until unlocked'); await click('Confirm delete')
  const del = sent[2]; check(del.operation === 'delete' && del.permanent === true && Object.keys(del.fields).length === 0, 'Wrong delete command')
  result = {...result, requestId: del.requestId, error: null}; draw(); await tick(); noSecrets()
  check(root.textContent?.includes('Correction saved.'), 'Missing success message')
  await click('Reveal and edit'); settings = {...settings, spoilerGuard: false}; draw(); await tick(); noSecrets()
  tab = 'Scene'; draw(); await click('Edit records'); await click('Edit')
  await optIn('Lock this record until unlocked'); await click('Save')
  check(sent[3].operation === 'edit' && sent[3].permanent === true && sent[3].id === correctionRows(state, 'scene')[0].id, 'Wrong scene lock command')
  result = {...result, requestId: sent[3].requestId, error: null}; draw(); await tick()
  for (const section of ['scene', 'weather'] as const) {
    const picker = root.querySelector('select')!
    picker.value = section; picker.dispatchEvent(new Event('change', {bubbles: true})); await tick()
    await click('Edit'); await click(`Clear ${section}`); await click('Confirm clear')
    const clear = sent.at(-1)!
    check(clear.section === section && clear.id === section && clear.operation === 'delete' && clear.before === correctionRows(state, section)[0].before && clear.permanent === true && Object.keys(clear.fields).length === 0, `Wrong ${section} clear command`)
    result = {...result, requestId: clear.requestId, error: null}; draw(); await tick()
  }
  tab = 'Ledger'; draw(); await click('Edit records'); await click('Add record'); input('Flag name').value = 'example'
  input('Flag name').dispatchEvent(new Event('input', {bubbles: true})); await tick(); await click('Save')
  check(!root.textContent?.includes('until unlocked'), 'Flag has an unsupported lock option')
  const add = sent.at(-1)!; check(!('permanent' in add) && add.section === 'flags' && add.operation === 'add' && add.before === null && /^[0-9a-f-]{36}$/.test(add.id), 'Wrong add command')
  state = emptyState('another-chat'); draw(); await tick(); check(!root.querySelector('form'), 'Draft crossed chat boundary')
  tab = 'Secrets'; settings = {...settings, spoilerGuard: true}
  state = {...state, corrections: [{section: 'secrets', id: 'private-id', mode: 'removed', label: 'private-label', aliases: ['private-alias']}]}
  const before = correctionUnlockBefore(state, 'secrets', 'private-id')
  draw(); await click('Edit records'); noSecrets()
  await click('Unlock'); noSecrets(); await click('Cancel'); check(!sent.some(m => m.operation === 'unlock'), 'Cancel sent unlock')
  await click('Unlock')
  state = {...state, corrections: state.corrections!.map(rule => ({...rule, label: 'private-new-label'}))}; draw(); noSecrets()
  await click('Confirm unlock')
  const unlock = sent.at(-1)!
  check(unlock.operation === 'unlock' && unlock.chatId === state.chatId && unlock.section === 'secrets' && unlock.id === 'private-id' && unlock.before === before && Object.keys(unlock.fields).length === 0, 'Wrong unlock command')
  result = {type: 'correction_result', requestId: unlock.requestId, chatId: state.chatId, error: 'Rule changed.'}; draw(); await tick()
  check(root.querySelector('[role=alert]')?.textContent === result.error, 'Missing unlock failure'); noSecrets()
  await click('Cancel'); await click('Unlock'); await click('Confirm unlock')
  state = {...state, corrections: []}; result = {...result, requestId: sent.at(-1)!.requestId, error: null}; draw(); await tick()
  check(root.textContent?.includes('Rule unlocked.') && !root.textContent?.includes('Permanent rules'), 'Unlock did not clear the rule'); noSecrets()
  tab = 'Overview'; draw(); check(!root.childElementCount, 'Editor on unsupported tab')
}
test().then(() => {report.textContent = 'PASS'}).catch(err => {report.textContent = String(err)})
