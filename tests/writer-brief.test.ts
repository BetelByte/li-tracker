// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import {DEFAULT_SETTINGS, MACROS, emptyState} from '../src/shared'
import {loadState, mergeState, settingsPatch} from '../src/backend/state'
import {publicPlotCue, writerBrief, BRIEF_SENTINEL} from '../src/backend/brief'
import {macroValues, TRACKER_SENTINEL} from '../src/backend/format'

const settings = settingsPatch(DEFAULT_SETTINGS,{promptOutput:'brief',cyoa:{enabled:true,major:true}})
const choice = 'I publicly promise to pay the ferry fare.'
function ferry() {
  const state = mergeState(emptyState('ferry'),{
    scene:{location:'East Ferry',datetime:'Thursday, 8 am',timeOfDay:'morning',weather:'Low fog'},
    npcs:[{name:'Ina',status:'Currently at East Ferry',description:'She suspects Felix.'},{name:'Felix',status:'departed',firstSeen:'East Ferry'},{name:'Else',status:'at West Ferry'}],
    secrets:[{holder:'Felix',topic:'False manifest',detail:'The cargo is missing',knows:['Felix'],unaware:['Ina']}],
    motives:[{who:'Felix',wants:'Switch the crates',why:'Cancel the crossing'}],
    plots:[{title:'Double Booking',detail:'Two loads',unlock:'Open the log',revealed:false}],
    relationships:[{from:'Ina',to:'Felix',note:'False manifest changes hands'}],
    ledger:{flags:{false_manifest:true,offstage:'Secret cellar'},majorChoices:[{id:'choice-1',at:10,messageId:'card-1',choice}]},
  })
  state.cyoa={lastMajor:choice,staged:[{title:'Look for ladders',cost:2}]}
  return state
}

test('ferry: presence needs current place evidence; an explicit public choice is not an outcome',()=>{
  const s=ferry(), before=structuredClone(s), brief=writerBrief(s,settings)
  expect(brief).toBe([BRIEF_SENTINEL,'Place: East Ferry','Time: Thursday, 8 am · morning','Weather: Low fog','At this place: Ina',publicPlotCue(s,settings)].join('\n'))
  expect(writerBrief(s,{...settings,spoilerGuard:false})).toBe(brief)
  expect(s).toEqual(before)
  expect(brief.length).toBeLessThan(macroValues(s,settingsPatch(settings,{promptOutput:"full"})).li_tracker.length)
  // More journal rows must not gradually turn the brief into an NPC/plot directory.
  for(let i=0;i<80;i++) s.npcs.push({...s.npcs[1],id:`extra-${i}`,name:`Elsewhere ${i}`})
  expect(writerBrief(s,settings)).toBe(brief)
})

test('unscoped fields cannot export known private labels, even if source trackers are paused',()=>{
  const s=ferry(); s.scene.location='East Ferry / FALSE_manifest';s.scene.datetime='Double-Booking';s.scene.weather='They will switch the crates';s.scene.timeOfDay='unknown'
  s.cyoa.lastMajor = s.ledger.majorChoices[0].choice = 'I publicly promise to open the log.'
  expect(writerBrief(s,settingsPatch(settings,{trackers:{secrets:false,plots:false,motives:false}}))).toBe('')
  s.scene.location='East Ferry';s.secrets[0].id='hidden-label';s.npcs[0].name='Hidden Label';s.secrets[0].revealed=true // revealed need not mean everyone knows
  expect(writerBrief(s,settings)).toBe(`${BRIEF_SENTINEL}\nPlace: East Ferry`)
})

test('missing or ambiguous evidence emits no filler, extrapolation or inferred public thread',()=>{
  expect(writerBrief(emptyState('new'),settings)).toBe('')
  const s=ferry(); s.scene={...emptyState('new').scene,datetime:'N/A',location:'Unknown',weather:'Not stated'}
  s.cyoa.lastMajor=null
  expect(writerBrief(s,settings)).toBe('')
  s.cyoa.lastMajor=s.ledger.majorChoices[0].choice='I plan to join the smugglers.'
  expect(writerBrief(s,settings)).toBe('')
  s.cyoa.lastMajor=s.ledger.majorChoices[0].choice='I publicly promise to help. Privately I hope to delay the ferry.'
  expect(writerBrief(s,settings)).toBe('')
  s.cyoa.lastMajor=s.ledger.majorChoices[0].choice=choice;delete s.ledger.majorChoices[0].messageId
  expect(writerBrief(s,settings)).toBe('')
  s.scene.location='East Ferry';s.npcs[0].status='not at East Ferry';s.npcs[1].status='at East Ferry?';s.npcs[2].status='formerly at East Ferry'
  expect(writerBrief(s,settings)).toBe(`${BRIEF_SENTINEL}\nPlace: East Ferry`)
})

test('one public source only: pin the exact revealed title; never export the private row',()=>{
  const s=ferry(), plot=s.plots[0], pin=s.writerFocus={id:plot.id,title:plot.title}
  const cue=()=>publicPlotCue(s,settings)
  expect(cue()).toContain(choice); expect(cue()).not.toContain(plot.title)
  plot.revealed=true
  expect(cue()).toContain('player-approved revealed title');expect(cue()).toContain(pin.title);expect(cue()).not.toContain(choice)
  for(const field of [plot.detail,plot.unlock,s.secrets[0].topic,s.motives[0].wants]) expect(cue()).not.toContain(field)
  expect(publicPlotCue(s,{...settings,plotCue:false})).toBe('')
  expect(publicPlotCue(s,settingsPatch(settings,{trackers:{plots:false}}))).toBe('')
  expect(loadState(s.chatId,s).writerFocus).toEqual(pin)
  expect(loadState('other',s).writerFocus).toBeUndefined()
  expect(mergeState(emptyState('new'),s).writerFocus).toBeUndefined()
  s.secrets[0].topic=plot.title; expect(cue()).not.toContain(pin.title)
  plot.title='Renamed public thread';expect(cue()).not.toContain(plot.title);expect(loadState(s.chatId,s).writerFocus).toBeUndefined()
  s.writerFocus=undefined;expect(cue()).not.toContain(plot.title) // a reveal alone is not public approval
  expect(publicPlotCue(s,{...settings,cyoa:{...settings.cyoa,enabled:false}})).toBe('')
})

test('switches, explicit brief macro and legacy defaults',()=>{
  const s=ferry(), full=macroValues(s,DEFAULT_SETTINGS), v=macroValues(s,settings)
  expect(settingsPatch(DEFAULT_SETTINGS,{promptOutput:'bogus'}).promptOutput).toBe('full')
  expect(full.li_tracker).toContain(TRACKER_SENTINEL);expect(full.li_tracker).toContain('False manifest');expect(full.li_brief).toContain('East Ferry')
  expect(v.li_tracker).toBe(v.li_brief);expect(v.li_cyoa).toContain('CYOA choices')
  for (const name of Object.values(MACROS)) if (!['li_tracker','li_brief','li_plot_cue','li_cyoa','li_ready','li_on'].includes(name)) expect(v[name]).toBe('')
  const off=settingsPatch(settings,{trackers:{scene:false,ledger:false}})
  expect(writerBrief(s,off)).toBe(`${BRIEF_SENTINEL}\nWeather: Low fog`)
  for (const s2 of [settingsPatch(settings,{cyoa:{enabled:false}}),settingsPatch(settings,{cyoa:{major:false}})]) expect(writerBrief(s,s2)).not.toContain('public choice')
  expect(writerBrief(s,settingsPatch(settings,{trackers:{npcs:false}}))).not.toContain('Ina')
  expect(writerBrief(s,settingsPatch(settings,{trackers:{weather:false}}))).not.toContain('Low fog')
  expect(macroValues(s,{...settings,enabled:false}).li_brief).toBe('');expect(macroValues(null,settings).li_tracker).toBe('')
})
