// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import {assessPulse, assessPulseFeatures, pulseFeatures, PULSE_WINDOW_ROWS, type PulseFeature} from '../src/backend/pulse'

// All exchanges are invented. There is no chat, storage, or model fixture.
const pair = (prompt: string, reply: string) => [{role: 'assistant', content: prompt}, {role: 'user', content: reply}]
const baseline = [
  ...pair('Morning comes to the harbor.', 'I unfold the blank chart and mark the first buoy.'),
  ...pair('The chart slides across the table.', 'I draw the sand bar in green pencil.'),
  ...pair('The tide starts to turn.', 'I put the chart away and listen for the bell.'),
]
const phrase = 'The copper vane clicks twice above the empty dock'
const loop = [...pair(`${phrase}.`, 'Okay.'), ...pair(`${phrase} again.`, 'I see.'), ...pair(`${phrase} softly.`, 'Go on.')]
const sample = [...baseline, ...loop]
const steady = {band: 'steady', suggestion: null}

test('a warm feature window gives the same result as a cold read at each send', () => {
  const window: PulseFeature[] = []
  const rows = [...sample, ...sample, ...sample]
  for (const [i, row] of rows.entries()) {
    window.push(pulseFeatures(row))
    if (window.length > PULSE_WINDOW_ROWS) window.shift()
    expect(assessPulseFeatures(window)).toEqual(assessPulse(rows.slice(0, i+1)))
  }
})

test('features retain no text, word copies, or input role names', () => {
  const content = Array.from({length: 250}, (_, i) => `canary${i}`).join(' ')
  expect(pulseFeatures({role: 'user', content})).toEqual({role: 'user', length: 250, neutral: false, asksForMore: false, requestedPace: false})
  const f = pulseFeatures({role: 'assistant', content})
  if (f.role !== 'assistant') throw Error('expected assistant features')
  expect(Object.keys(f).sort()).toEqual(['anchors', 'offersChoice', 'role'])
  expect(f.anchors).toHaveLength(32)
  expect(f.anchors.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)).toBe(true)
  expect(pulseFeatures({role: 'assistant', content: content.toUpperCase()})).toEqual(f)
  expect(pulseFeatures({role: 'canary', content})).toEqual({role: 'ignored'})
  expect(pulseFeatures({role: 'user', content: 'canary'.repeat(1000)})).toEqual({role: 'gap'})
})

test('a sustained loop with shorter neutral replies has a fixed explanation and one suggestion', () => {
  const result = assessPulse(sample)
  expect(result.band).toBe('repeating')
  expect(result.reason).toContain('shorter')
  expect(result.suggestion).toBe('Show one small consequence of an action already taken, leaving the player’s response open.')
  const renamed = sample.map(m => ({...m, content: m.content.replace('copper', 'synthetic-canary')}))
  expect(assessPulse(renamed)).toEqual(result)
  expect(Object.keys(result).sort()).toEqual(['band', 'reason', 'suggestion'])
})

test('short history, broken exchanges, or a missing committed user do not supply enough evidence', () => {
  for (const input of [[], loop, sample.slice(0, -1), [...sample, {role: 'user', content: 'Okay.'}],
    [...sample.slice(0, -1), {role: 'user', content: '  '}]]) {
    expect(assessPulse(input)).toMatchObject({band: 'learning', suggestion: null})
  }
})

test('short replies alone do not trigger; one long outlier does not set the baseline', () => {
  const brief = [...pair('First marker.', 'Blue.'), ...baseline.slice(2, 4), ...pair('Next marker.', 'Red.')]
  expect(assessPulse([...brief, ...loop])).toMatchObject(steady)
  const changedBeat = sample.with(-2, {role: 'assistant', content: 'A gull drops a bright buckle beside the tide chart.'})
  expect(assessPulse(changedBeat)).toMatchObject(steady)
})

test('short choices, actions, questions and engaged banter break the neutral run', () => {
  for (const reply of ['B', '2', 'Left.', '*nods*', 'I tug.', 'Okay?', 'Nice try!', 'Okay 😄', '¡Claro!', 'Again, captain!']) {
    expect(assessPulse(sample.with(-3, {role: 'user', content: reply}))).toMatchObject(steady)
  }
  for (const choice of [' Continue?', ' Wait or continue.', '\n1) Continue\n2) Return']) {
    expect(assessPulse(sample.with(-2, {role: 'assistant', content: phrase + choice}))).toMatchObject(steady)
  }
  const banter = ['Click.', 'Clack.', 'Click.'].flatMap(prompt => pair(prompt, 'Hm.'))
  expect(assessPulse([...baseline, ...banter])).toMatchObject(steady)
})

test('a repeated open question counts with follow-up prompts, not with answers or consent', () => {
  const ask = 'What happens at the old signal tower?'
  const replies = ['What next?', 'And then?', 'What happens next?']
  const prompts = ['A rope snaps.', 'The chimes fall silent.', 'A lamp swings in the doorway.']
  const rows = [...baseline, ...prompts.flatMap((p, i) => pair(`${p} ${ask}`, replies[i]))]
  expect(assessPulse(rows)).toMatchObject({band: 'repeating', reason: expect.stringContaining('same open question')})
  for (const answer of ['Okay.', 'Yes.', 'No.', 'Go on.', 'I agree.', 'At dawn.', 'Where?']) {
    expect(assessPulse(rows.with(-3, {role: 'user', content: answer}))).toMatchObject(steady)
  }
  for (const question of ['Who watches from the tower?', 'Shall we climb the tower?', 'Which stair is dry?', 'What is safer, the roof or the stair?']) {
    expect(assessPulse(rows.with(-2, {role: 'assistant', content: question}))).toMatchObject(steady)
  }
  for (const askConsent of ['May I open the hatch?', 'Would you like to continue?', 'Can you signal the crew']) {
    expect(assessPulse([...baseline, ...['Okay.', 'Mhm.', 'Go on.'].flatMap(r => pair(phrase + '. ' + askConsent, r))])).toMatchObject(steady)
  }
})

test('non-story blocks cannot supply overlap, questions or baseline length', () => {
  const visible = 'Clouds roll in.'
  const noise = 'The same long private note remains written on each page. What happens at the old signal tower?'
  const blocks = [`<think>${noise}</think>`, `<REASONING>${noise}</REASONING>`, `<analysis>${noise}</analysis>`,
    `<dashboard><outfits><outfit char="A">${noise}</outfit></outfits></dashboard>`, `<scene><location>${noise}</location></scene>`,
    `<hiddenplots>${noise}</hiddenplots>`, `<json>{"note":"${noise}"}</json>`]
  for (const block of blocks) {
    expect(pulseFeatures({role: 'assistant', content: block + visible + block})).toEqual(pulseFeatures({role: 'assistant', content: visible}))
    expect(pulseFeatures({role: 'user', content: block + ' Okay.'})).toEqual(pulseFeatures({role: 'user', content: 'Okay.'}))
    expect(pulseFeatures({role: 'assistant', content: block})).toEqual({role: 'gap'})
  }
  for (const tag of ['cyoa', 'cyoa-major', 'cyoa-multi']) {
    const f = pulseFeatures({role: 'assistant', content: `<${tag}><choice>${noise}</choice></${tag}>` + visible})
    expect(f).toEqual({...pulseFeatures({role: 'assistant', content: visible}), offersChoice: true})
  }
  for (const broken of ['<think>Unclosed', 'Content</reasoning>', '<scene><weather>Rain</scene>', '<unknown>possibly hidden</unknown>']) {
    expect(pulseFeatures({role: 'assistant', content: visible + broken})).toEqual({role: 'gap'})
  }
})

test('an earlier limit or pace request still protects the recent loop', () => {
  for (const request of ['Please slow down a little.', 'No rush here.', 'Stay with this moment.', 'Stay here.', 'Just sit together quietly.', 'Let us enjoy some quiet intimacy.', 'Please do not introduce another boat.', 'Stop.']) {
    expect(assessPulse(sample.with(5, {role: 'user', content: request}))).toMatchObject(steady)
  }
})

test('the detector does not read beyond its row window or use incomplete text as evidence', () => {
  const ignored = {get role(): string { throw Error('read beyond window') }, content: ''}
  const padding = Array.from({length: 24}, () => ({role: 'tool', content: phrase}))
  expect(padding).toHaveLength(PULSE_WINDOW_ROWS)
  expect(assessPulse([ignored, ...padding, ...sample])).toEqual(assessPulse(sample))
  expect(assessPulse([ignored, ...padding, ...loop])).toMatchObject({band: 'learning', suggestion: null})
  expect(assessPulse(sample.with(-1, {role: 'user', content: 'Okay.' + ' '.repeat(5000) + ' Stop.'}))).toMatchObject({band: 'learning', suggestion: null})
})
