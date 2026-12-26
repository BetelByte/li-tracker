// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import type {SpindleAPI} from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS as settings} from '../src/shared'
import {applyCorrection,correctionRows,correctionUnlockBefore} from '../src/corrections'
import {loadGuard,keepCorrections,unchangedEvidence,correctionStamp} from '../src/backend/correction-guard'
import {readTurns} from '../src/backend/scan'
import {loadState,mergeState} from '../src/backend/state'
import {macroValues} from '../src/backend/format'

const chat='journal'
const rows=[
  {id:'g',role:'assistant',is_user:false,extra:{greeting:true},name:'Guide',content:'Welcome',index_in_chat:0},
  {id:'sys',role:'system',is_user:false,extra:{spindle_role:'system'},name:'',content:'System',index_in_chat:1},
  {id:'u',role:'user',is_user:true,extra:{persona_id:'fox'},name:'Fenn',content:'Start',index_in_chat:2},
  {id:'a',role:'assistant',is_user:false,extra:{},name:'Guide',content:'Here',index_in_chat:3},
].map(m=>({...m,chat_id:chat,swipe_id:0}))

for (const producer of ['0b60398','28b7636']) test(`imports ${producer} evidence stamps without releasing a deletion on unchanged history`,async()=>{
  const history=structuredClone(rows), api={permissions:{has:()=>true},chat:{getMessages:async()=>history}} as unknown as SpindleAPI
  // Independent projection from each old producer. Neither used the current speaker/role filter.
  const digest=async (rows:typeof history)=>{
    const old=producer==='0b60398' ? rows : rows.filter(m=>m.role!=='system')
    const json=JSON.stringify(old.map(m=>[m.id,m.role,m.content,m.swipe_id,m.index_in_chat,...(producer==='28b7636' && m.role==='user'?['fox']:[])]))
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json))),v=>v.toString(16).padStart(2,'0')).join('')
  }
  const raw={chatId:chat, _journalCorrections:{stamp:{full:await digest(history),tail:await digest(history.slice(-3)),depth:3},targets:[{section:'npcs',id:'ghost',identity:'invented'}]},
    scene:{location:'Real pier'},corrections:[{section:'scene',id:'scene',label:'scene',mode:'locked',aliases:[]}]}
  const guard=loadGuard(raw,chat)!, current=loadState(chat,raw)
  expect(loadGuard(raw,'other')).toBeUndefined()
  for (const full of [true,false]) {
    const turns=await readTurns(api,chat,4,full)
    expect(await unchangedEvidence(api,chat,guard,turns,full,4)).toBe(true)
    const updated=keepCorrections(current,mergeState(current,{scene:{location:'Wrong'},npcs:[{id:'renamed',name:'Invented'}]}),guard,settings)
    expect(updated.npcs).toEqual([]);expect(updated.scene.location).toBe('Real pier');expect(updated.corrections).toEqual(current.corrections)
  }
  const stamp=await correctionStamp(api,chat,4);expect(stamp?.version).toBe(2)
  history[3].content='Later evidence'
  expect(await unchangedEvidence(api,chat,guard,[],true,4)).toBe(false)
})

test('imported persistent rules survive new scans, rename, and reload; unlock uses the single record command',()=>{
  const raw={chatId:chat,npcs:[{id:'n1',name:'Lee'}],corrections:[
    {section:'npcs',id:'n1',mode:'locked',label:'Lee',aliases:['leon','lee']},
    {section:'personaStats',id:'gone',mode:'removed',label:'Old rank',aliases:['old-rank']}]}
  let s=loadState(chat,raw)
  const edit={type:'correct_record' as const,operation:'edit' as const,chatId:chat,requestId:'one',section:'npcs' as const,id:'n1',fields:{name:'Ren'},before:correctionRows(s,'npcs')[0].before}
  s=loadState(chat,applyCorrection(s,settings,edit))
  const facts={npcs:[{id:'other',name:'Lee'},{id:'clerk',name:'Sela'}],personaStats:[{id:'new',label:'Old rank',value:7}]}
  s=mergeState(s,facts);expect(s.npcs.map(r=>r.name)).toEqual(['Ren','Sela']);expect(s.personaStats).toEqual([])
  expect(macroValues(s,settings).li_state_json).not.toMatch(/old-rank|corrections/)
  s=applyCorrection(s,settings,{...edit,operation:'unlock',section:'personaStats',id:'gone',before:correctionUnlockBefore(s,'personaStats','gone'),fields:{}})
  expect(s.personaStats).toEqual([]);s=mergeState(loadState(chat,s),facts);expect(s.personaStats[0].value).toBe(7)
  expect(s.npcs.map(r=>r.name)).toEqual(['Ren','Sela'])
})

test('explicit permanent removal protects a plot and reveal links without changing a disabled ledger',()=>{
  const s=loadState(chat,{plots:[{id:'p',title:'Key',revealed:true}],ledger:{revealedPlots:['p']}})
  const cmd={type:'correct_record' as const,operation:'delete' as const,permanent:true as const,chatId:chat,requestId:'plot',section:'plots' as const,id:'p',fields:{},before:correctionRows(s,'plots')[0].before}
  const next=applyCorrection(s,settings,cmd);expect(next.ledger.revealedPlots).toEqual([])
  const off={...settings,trackers:{...settings.trackers,ledger:false}}, paused=applyCorrection(s,off,cmd)
  expect(paused.ledger).toEqual(s.ledger)
  const scan=mergeState(loadState(chat,paused),{plots:[{id:'changed',title:'Key',revealed:true}],ledger:{revealedPlots:['Key']}})
  expect(scan.plots).toEqual([]);expect(scan.ledger.revealedPlots).toEqual([])
})
