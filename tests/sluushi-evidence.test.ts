// @ts-ignore Bun supplies its test runner.
import { expect, test } from 'bun:test'
import { SLUUSHI_LIMITS as L } from '../src/companion'
import { answerText, projectRow } from '../src/backend/sluushi-evidence'

const row = (index_in_chat:number, content:string, is_user=false) => ({
  id:`msg-${index_in_chat}`, chat_id:'home', index_in_chat, is_user, role:is_user?'user':'assistant',
  name:is_user?'Laïla':'The guide', hidden:false, extra:{}, content,
})
const evidence = (content:string) => {const t=projectRow('home',row(4,content))?.turn;return t?[t.text]:[]}

test('project the selected saved text and name; never read swipe, card or metadata payloads',()=>{
  const m = {...row(2,'*She opens the gate.*'), swipe_id:1,
    swipes:Object.defineProperty([null,'*She opens the gate.*'],0,{get(){throw Error('alternate swipe access')}}),
    get metadata():never { throw Error('extension data access') },
    extra:{get reasoning():never { throw Error('private field access') }, attachments:[{original_filename:'hidden'}]}}
  expect([m,row(7,'“I saw the key,” I say.',true)].map(r=>projectRow('home',r)?.turn)).toEqual([
    {turn:3,role:'assistant',speaker:'The guide',text:'*She opens the gate.*'},
    {turn:8,role:'user',speaker:'Laïla',text:'“I saw the key,” I say.'},
  ])
  expect(evidence('She did not know his motive. “Why?”')).toEqual(['She did not know his motive. “Why?”'])
})

test('reject hidden, foreign, ambiguous, non-story and unsaved rows without a fallback',()=>{
  for (const patch of [{id:''},{is_user:'false'},{role:'user'},{chat_id:'elsewhere'},{index_in_chat:NaN},
    {index_in_chat:-1},{content:'',swipes:['a private draft']},{hidden:true},{extra:{hidden:true}},
    {extra:null},{extra:['hidden']},{extra:{is_system:true}},{extra:{greeting:true}},
    {extra:{role:'tool'}},{extra:{spindle_role:'system'}},{extra:{_loom_inject:true}},
    {content:'(attached)',extra:{attachments:[{}]}}]) {
    expect(projectRow('home',{...row(1,'omit'),...patch})?.turn).toBeFalsy()
  }
  const a = row(1,'earlier version')
  expect(projectRow('home',{...a,swipes:['not public',a.content],swipe_id:0})?.turn).toBeFalsy()
  expect(projectRow('home',{...a,name:'{{secret}}'})?.turn?.speaker).toBe('assistant')
})

test('omit nested hidden blocks, rendered cards, comments and preset voice directions',()=>{
  const body = `*She stops.* <hiddenthoughts>fear <hiddenthoughts>inner</hiddenthoughts> plan</hiddenthoughts>
<scene><location>card only</location></scene><dashboard><secret holder="A > B">the map</secret></dashboard><json>{"motives":[{"who":"Kim","wants":"the map"}],"stats":[]}</json>
<cyoa-major><mchoice>Take the key.</mchoice></cyoa-major><showthoughts>motive</showthoughts>
<div class="spindle-message-tag-pending"><span>ext name</span></div><foreign-tag id='secret'/>
<!-- no output -->[happy]“I see a door.”`
  expect(evidence(body)).toEqual(['*She stops.*\n\n“I see a door.”'])
  for (const wrapper of ['<think>TEXT</think>','<details hidden><summary>Open</summary>TEXT</details>',
    '<my:packet>TEXT</my:packet>','[[internal_states]][[secret]]TEXT[[/secret]][[/internal_states]]',
    '[state:world]TEXT[/state]','<lumia_ooc name="cast">TEXT</lumia_ooc>']) {
    expect(evidence(wrapper)).toEqual([])
    expect(answerText('Yes. '+wrapper+' No.')).toBe('Yes. No.')
  }
})

test('do not export fragments of malformed, private or executable material',()=>{
  for (const content of ['excerpt</think> done','<think>unfinished','<thin','<box x="broken> rest',
    '<x><y>bad</x></y>','[[one]]bad[/one]','<dashboard/>{{li_motives}}','<!-- unfinished',
    '<!-- GFX_START -->hidden<!-- GFX_END -->','&lt;think&gt;hidden','[go](javascript:secret)',
    '![](attachment)','```json\n{"motives":"plan"}\n```','||spoiler||','[think]unfinished',
    'Name: N; true motive: hidden','LI-TRACKER STATE — canon',
    'Private scene direction (do not quote): hidden','<|channel|>analysis private','Analysis:\nprivate\nFinal: hi',
    'visible\u202eevil','\n\n{ "motive": "private" }']) {
    expect([evidence(content),answerText(content)]).toEqual([[],''])
  }
})

test('keep ordinary dialogue, actions, comparisons, paragraphs and answer citations',()=>{
  const text = `“I think we can go,” she said. *A pause.*\n\nAt 12:15, 2 < 3 and 7 > 4.`
  expect(evidence(text)).toEqual([text])
  expect(answerText(`<reasoning>not for display</reasoning>${text} [turn 3].`)).toBe(`${text} [turn 3].`)
  expect(answerText('[turn 2](private)')).toBe('')
})

test('keep knowledge lists in answers, but never treat saved tracker fields as evidence',()=>{
  const list = 'Knows: Kim saw the lantern [turn 1].\nUnaware: The window does not show what Jo saw.\nWhy: Jo arrived later [turn 2].'
  expect(answerText(list)).toBe(list)
  expect(evidence(list)).toEqual([])
  expect(answerText('Data: 3 observations.')).toBe('Data: 3 observations.')
  expect(evidence('She sat.\n**Motives:**\n- Her reason')).toEqual([])
  expect(answerText('Internal thoughts:\nnot for display\nKnows: Kim saw it.')).toBe('')
})

test('validate whole turns; never clip away a late user fact or silently erase an oversized turn',()=>{
  expect(evidence('x'.repeat(1201)+'</think>')).toEqual([])
  expect(answerText('x'.repeat(L.reply+1)+'</think>')).toBe('')
  expect(answerText('<think>private</think>'+'x'.repeat(L.reply+9))).toHaveLength(L.reply)
  const long='x'.repeat(1410)+' I left the lantern.'
  expect(projectRow('home',row(0,long,true))?.turn?.text).toBe(long)
  expect(projectRow('home',row(0,'x'.repeat(L.evidenceChars+1),true))?.oversized).toBe(true)
  expect(evidence('{{user}} greeted {{char}}.')).toEqual(['the RP user greeted the RP character.'])
  expect(evidence('{{user}} greeted {{private_macro}}.')).toEqual([])
})
