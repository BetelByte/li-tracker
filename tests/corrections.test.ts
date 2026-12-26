// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import {DEFAULT_SETTINGS as settings,emptyState,type TrackerState} from '../src/shared'
import {correctionExpected,type CorrectionCommand,type CorrectionSection} from '../src/corrections'
import {correctEntry} from '../src/backend/correct-entry'
import {mergeState,loadState,settingsPatch} from '../src/backend/state'
import {drawerState} from '../src/backend/sections'
import {macroValues} from '../src/backend/format'
import {harvest} from '../src/backend/harvest'

const raw = {npcs:[{id:'p1',name:'Phantom',role:'visitor'},{id:'n2',name:'Mara',role:'pilot'}],
  personaStats:[{id:'s1',label:'Invented trait',value:'some'},{id:'s2',label:'Focus',value:3,max:5}],
  stats:[{id:'s1',label:'Invented trait',value:'real character stat'}]}
const seed = () => mergeState(emptyState('chat-a'),raw)
function cmd(s:TrackerState,section:CorrectionSection,id:string,op:CorrectionCommand['op'],changes?:CorrectionCommand['changes']):CorrectionCommand {
  return {type:'correct_entry',chatId:s.chatId,expected:correctionExpected(s,section,id),section,id,op,changes}
}
const restore = (s:TrackerState) => loadState(s.chatId,JSON.parse(JSON.stringify(s)))

test('removing a phantom NPC and persona stat persists across reload and harvest; unlock permits rediscovery',()=>{
  const old=seed(), c=correctEntry(old,cmd(old,'npcs','p1','remove'),settings)
  const s=restore(correctEntry(c,cmd(c,'personaStats','s1','remove'),settings))
  expect(s.npcs).toEqual([old.npcs[1]]);expect(s.personaStats).toEqual([old.personaStats[1]])
  const repeat = {...raw,npcs:[{id:'different',name:'Phantom'},{id:'n2',name:'Mara',role:'captain'}],personaStats:[{label:'Invented trait',value:100}]}
  const after=harvest(s,[{role:'assistant',content:`<json>${JSON.stringify(repeat)}</json>`}],settings)
  expect(after.npcs).toEqual([{...old.npcs[1],role:'captain'}]);expect(after.personaStats).toEqual([old.personaStats[1]])
  expect(after.stats).toEqual(old.stats)
  const values=macroValues(after,settings)
  expect(values.li_persona).not.toContain('Invented trait');expect(values.li_npcs).not.toContain('Phantom')
  expect(values.li_state_json).not.toContain('Phantom');expect(values.li_state_json).not.toContain('corrections')
  expect(drawerState(after,settings).corrections).toHaveLength(2)
  const unlocked=correctEntry(after,cmd(after,'npcs','p1','unlock'),settings)
  expect(unlocked.npcs).toHaveLength(1)
  const found=mergeState(restore(unlocked),raw)
  expect(found.npcs.some(n=>n.name==='Phantom')).toBe(true);expect(found.personaStats).toHaveLength(1)
  expect(mergeState(emptyState('chat-b'),raw).npcs).toHaveLength(2)
})

test('rename locks both the corrected row and its former natural key, but not its neighbor',()=>{
  const old=seed(), edited=correctEntry(old,cmd(old,'npcs','p1','edit',{name:'Rin',role:'clerk'}),settings)
  const s=restore(correctEntry(edited,cmd(edited,'personaStats','s1','edit',{label:'Actual trait',value:2}),settings))
  const after=mergeState(s,{npcs:[{id:'q',name:'Phantom'},{name:'Rin',status:'wrong'},{id:'p1',name:'Wrong again'},{id:'n2',name:'Mara',status:'away'}],personaStats:[{id:'x',label:'Invented trait',value:'wrong'},{label:'Focus',value:4}]})
  expect(after.npcs).toEqual([{...old.npcs[0],name:'Rin',role:'clerk'},{...old.npcs[1],status:'away'}])
  expect(after.personaStats).toEqual([{...old.personaStats[0],label:'Actual trait',value:2},{...old.personaStats[1],value:4}])
  expect(()=>correctEntry(after,cmd(old,'npcs','p1','remove'),settings)).toThrow('entry changed')
  expect(()=>correctEntry(after,cmd(after,'npcs','p1','edit',{name:'Mara'}),settings)).toThrow('another entry')
  expect(()=>correctEntry(after,cmd(after,'npcs','p1','edit',{id:'hijack'}),settings)).toThrow('Invalid')
  const disabled=settingsPatch(settings,{trackers:{npcs:false,personaStats:false}})
  expect(()=>correctEntry(after,cmd(after,'personaStats','s1','unlock'),disabled)).toThrow('Enable')
  expect(JSON.stringify(drawerState(after,disabled))).not.toContain('Phantom')
  expect(drawerState(after,disabled).corrections).toEqual([])
})

test('scene and weather are independent; ledger reveal links do not restore a corrected plot',()=>{
  const old=mergeState(emptyState('c'),{scene:{datetime:'Morning',location:'Tower',weather:'rain',weatherKind:'rain'},plots:[{title:'Red key',revealed:true},{title:'Tunnel',revealed:true}]})
  const hidden=correctEntry(old,cmd(old,'plots','red-key','edit',{revealed:false}),settings)
  const clear=correctEntry(hidden,cmd(hidden,'scene','scene','remove'),settings)
  const next=mergeState(restore(clear),{plots:[{title:'Red key',revealed:true}],ledger:{revealedPlots:['Red key']},scene:{location:'Wrong',weather:'Fog'}})
  expect(next.scene).toMatchObject({datetime:'',location:'',timeOfDay:'unknown',weather:'Fog'})
  expect(next.ledger.revealedPlots).toEqual(['tunnel']);expect(next.plots[0].revealed).toBe(false)
  const noLedger=settingsPatch(settings,{trackers:{ledger:false}})
  const removed=correctEntry(old,cmd(old,'plots','red-key','remove'),noLedger)
  expect(removed.ledger).toEqual(old.ledger) // Never mutate a disabled section.
  expect(drawerState(removed,settings).ledger.revealedPlots).toEqual(['tunnel'])
  expect(macroValues(removed,settings).li_state_json).not.toContain('red-key')
})
