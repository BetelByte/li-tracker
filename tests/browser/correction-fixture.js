// Real drawer, synthetic journal. Only the local send spy receives messages.
import { h, render } from 'preact'
import { Drawer } from '../../src/ui/drawer'
import { DEFAULT_SETTINGS, emptyState } from '../../src/shared'
import { correctionExpected } from '../../src/corrections'
import css from '../../src/styles.css' with { type: 'text' }

document.head.appendChild(document.createElement('style')).textContent = css
const root = document.querySelector('#root')
const chatId = 'offline-journal'
const state = Object.assign(emptyState(chatId), {
  npcs: [{id:'npc-17', name:'Ena', role:'Pilot', description:'Works at the tower.', status:'On duty', firstSeen:'Morning'}],
  personaStats: [{id:'stat-23', label:'Altitude', value:40, max:100}],
  secrets: [{id:'s-7', holder:'HolderToken', topic:'TopicToken', detail:'DetailToken', knows:['KnowsToken'], unaware:['UnawareToken'], revealed:false}],
  plots: [{id:'p-9', title:'TitleToken', detail:'PlotDetailToken', unlock:'UnlockToken', progress:31, revealed:false}],
})
const pristine = JSON.stringify(state)
const messages = []
const cases = {}
const assert = (ok, message) => { if (!ok) throw Error(message) }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const panel = () => root.querySelector('[role="tabpanel"]')
async function tab(name) {
  const el = root.querySelector('#lit-tab-' + name)
  assert(el, `Missing ${name} tab`)
  el.click(); await tick()
  assert(el.getAttribute('aria-selected') === 'true', `${name} tab did not open`)
}
function button(pattern) {
  const matches = [...panel().querySelectorAll('button')].filter(el => pattern.test(el.textContent.trim()))
  assert(matches.length === 1, `Expected one ${pattern} button. Found: ${[...panel().querySelectorAll('button')].map(el=>el.textContent.trim()).join(', ')}`)
  return matches[0]
}
function checkWidth() {
  assert(panel().scrollWidth <= panel().clientWidth + 1, 'Journal has horizontal overflow')
  for (const el of panel().querySelectorAll('button, input:not([type="hidden"]), select, textarea')) {
    const r = el.getBoundingClientRect()
    if (!r.width && !r.height) continue
    assert(r.left >= -1 && r.right <= innerWidth + 1, `Control outside viewport: ${el.textContent || el.tagName}`)
  }
}
async function click(pattern) {
  const el = button(pattern)
  el.scrollIntoView({block:'center', inline:'nearest'})
  const r = el.getBoundingClientRect()
  assert(!el.disabled && r.width && r.height && el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)), `Cannot reach ${pattern}`)
  el.click(); await tick(); checkWidth()
}
function noWrite() {
  assert(!messages.length, `Unexpected write: ${JSON.stringify(messages)}`)
  assert(JSON.stringify(state) === pristine, 'The control changed its input state')
}
function payload(section, op, id) {
  assert(messages.length === 1, `Expected 1 message, got ${messages.length}`)
  const m = messages[0]
  const expected = {type:'correct_entry', chatId, op, section, id, expected:correctionExpected(state, section, id)}
  for (const [k,v] of Object.entries(expected)) assert(m[k] === v, `Incorrect ${k} for ${op}: ${JSON.stringify(m)}`)
  return m
}
async function test(name, fn) {
  try {
    const unexpected = () => { throw Error('Unexpected host action') }
    messages.length = 0
    render(h(Drawer, {model:{state, settings:DEFAULT_SETTINGS, chatId, permissions:{}, hasUser:true, gallery:[], saving:''},
      launcher:{enabled:false,setEnabled:unexpected}, send:m=>{messages.push(structuredClone(m)); return true},
      ctx:{}, save:unexpected, action:unexpected, setPrompt:unexpected, runImage:unexpected}), root)
    await fn(); cases[name] = null
  } catch (e) { cases[name] = e.message }
  finally { render(null, root) }
}
async function editName(value) {
  const name = [...panel().querySelectorAll('input')].find(el => el.value === state.npcs[0].name)
  assert(name, 'NPC name field did not show the saved name')
  name.value = value
  name.dispatchEvent(new Event('input',{bubbles:true})); await tick()
}
async function run() {
  await test('NPC edit', async () => {
    await tab('NPCs'); await click(/^Edit\b/i); await editName('Discarded'); noWrite()
    await click(/^Cancel\b/i); noWrite()
    assert(!panel().querySelector('input,textarea') && !panel().textContent.includes('Discarded'), 'NPC draft remained after Cancel')
    await click(/^Edit\b/i); await editName('Ena West'); noWrite()
    await click(/^Save\b/i)
    const m = payload('npcs','edit',state.npcs[0].id)
    assert(m.changes?.name === 'Ena West', 'Save did not send the new NPC name')
  })
  await test('Stat removal', async () => {
    await tab('Stats'); await click(/^Remove\b/i); noWrite()
    await click(/^Cancel\b/i); noWrite()
    assert(panel().textContent.includes('Altitude'), 'Cancel removed the stat')
    await click(/^Remove\b/i); noWrite()
    await click(/^Confirm remove$/i); payload('personaStats','remove',state.personaStats[0].id)
  })
  await test('Persona stat type correction', async () => {
    await tab('Stats'); await click(/^Edit$/i)
    const kind = panel().querySelector('select')
    assert(kind?.value === 'number', 'Incorrect initial value type')
    kind.value = 'text'; kind.dispatchEvent(new Event('change', {bubbles:true})); await tick()
    const value = [...panel().querySelectorAll('input')].find(el=>el.value === '40')
    value.value = 'Unknown'; value.dispatchEvent(new Event('input',{bubbles:true})); await tick(); noWrite()
    await click(/^Save$/i)
    assert(payload('personaStats','edit',state.personaStats[0].id).changes.value === 'Unknown', 'Text value not saved')
  })
  for (const [section, entry] of [['Secrets', state.secrets[0]], ['Plots', state.plots[0]]]) {
    await test(`${section} spoiler`, async () => {
      await tab(section)
      function locked() {
        const values = [...panel().querySelectorAll('input,textarea,select')].map(el=>el.value).join(' ')
        assert(!/Token/.test(panel().innerHTML + values), 'Hidden text appears in the DOM')
        assert(!panel().querySelector('form,input,textarea') && panel().querySelectorAll('button').length === 1, 'Hidden correction controls appear in the DOM')
        noWrite()
      }
      locked(); await click(/reveal/i)
      assert(panel().textContent.includes(entry.detail), 'Reveal did not show the entry')
      await click(/^Edit$/i); noWrite()
      assert([...panel().querySelectorAll('textarea')].some(el => el.value === entry.detail), 'Missing revealed detail in the editor')
      await click(/\bHide\b/i); locked()
      await click(/reveal/i)
      assert(!panel().querySelector('form'), 'Reveal restored a discarded spoiler draft')
      noWrite()
    })
  }
  parent.postMessage({width:innerWidth, cases}, '*')
}
run()
