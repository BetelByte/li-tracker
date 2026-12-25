// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import type {GenerationRequestDTO, SpindleAPI} from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, emptyState, type TrackerToggles} from '../src/shared'
import {mergeState, loadState, settingsPatch} from '../src/backend/state'
import {macroValues} from '../src/backend/format'
import {harvest} from '../src/backend/harvest'
import {queryState} from '../src/backend/scan'
import {drawerState} from '../src/backend/sections'
import {scenePrompt} from '../src/illustrations'

const off = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.trackers).map(k=>[k,false])) as unknown as TrackerToggles
const only = (p: Partial<TrackerToggles>) => settingsPatch(DEFAULT_SETTINGS,{trackers:{...off,...p},cyoa:{enabled:true}})
function record(marker:string) {
  return {scene:{location:`place-${marker}`,weather:`weather-${marker}`},outfits:[{character:'hero',description:`coat-${marker}`}],
    relationships:[{from:'A',to:'B',note:`bond-${marker}`}],secrets:[{topic:'map',holder:'A',detail:`secret-${marker}`}],
    stats:[{label:'power',value:`strength-${marker}`}],personaStats:[{label:'speed',value:`speed-${marker}`}],
    npcs:[{name:'visitor',role:`role-${marker}`}],motives:[{who:'A',wants:'map',why:`why-${marker}`}],
    plots:[{title:'map road',detail:`route-${marker}`}],ledger:{flags:{flag:marker},majorChoices:[{choice:`choice-${marker}`}],revealedPlots:[`revealed-${marker}`]}}
}
const old=mergeState(emptyState('chat'),record('old'))
old.cyoa={lastMajor:'choice-old',staged:[{title:'pick',cost:2}]}
const turns=[{id:'msg',role:'assistant' as const,content:'The player opens the door.'}]

for (const [p,expected] of [[{weather:true,stats:true},['scene','stats']], [{scene:true,personaStats:true},['scene','personaStats']]] as const) {
  test(`sidecar and harvest use only ${expected.join(', ')} (${Object.keys(p).join('/')})`,async()=>{
    const settings=only(p), raw=record('new'), request:GenerationRequestDTO[]=[]
    const api={permissions:{has:()=>true},connections:{list:async()=>[{id:'test',model:'test'}]},generate:{quiet:async(value:GenerationRequestDTO)=>{request.push(value);return {content:JSON.stringify(raw)}}}} as unknown as SpindleAPI
    const result=await queryState(api,settings,'user',old,turns,{},false,()=>{})
    const messages=request[0].messages!, body=JSON.parse(String(messages[1].content))
    const schema=JSON.parse(String(messages[0].content).split('Shape: ')[1])
    expect(Object.keys(schema.properties).sort()).toEqual([...expected].sort())
    expect(schema.properties.scene.required).toEqual(settings.trackers.weather ? ['weather','weatherKind'] : ['datetime','location','timeOfDay'])
    expect(body.previousState).not.toContain('coat-old');expect(body.previousState).not.toContain('secret-old')
    expect(JSON.parse(body.previousState).scene).toEqual(settings.trackers.weather ? {weather:'weather-old',weatherKind:'clear'} : {datetime:'',location:'place-old',timeOfDay:'unknown'})
    const tagged={...turns[0],content:`<scene><location>place-new</location><weather>weather-new</weather></scene><json>${JSON.stringify(raw)}</json>`}
    for (const state of [result.state,harvest(old,[tagged],settings),mergeState(old,raw,settings,'patch')]) {
      expect(state.scene.weather).toBe(settings.trackers.weather?'weather-new':'weather-old');expect(state.scene.location).toBe(settings.trackers.scene?'place-new':'place-old')
      expect(state.stats[0].value).toBe(settings.trackers.stats?'strength-new':'strength-old');expect(state.personaStats[0].value).toBe(settings.trackers.personaStats?'speed-new':'speed-old')
      for(const k of ['outfits','relationships','secrets','npcs','motives','plots','ledger'] as const) expect(state[k]).toEqual(old[k])
      const v=macroValues(state,settings), json=JSON.parse(v.li_state_json)
      for (const k of ['outfits','relationships','secrets','npcs','motives','plots','ledger'] as const) {expect(json).not.toHaveProperty(k);expect(v[`li_${k}`]).toBe('')}
      expect(json.cyoa).not.toHaveProperty('lastMajor');expect(json.cyoa.staged).toEqual(old.cyoa.staged)
      expect(Object.keys(json.scene)).toEqual(schema.properties.scene.required)
      expect(v.li_state_json).not.toContain('-old');expect(v.li_tracker).not.toContain('-old');expect(JSON.stringify(drawerState(state,settings))).not.toContain('-old')
      expect(scenePrompt(state,settings)).toBe(settings.trackers.weather?'Weather: weather-new':'Setting: place-new')
      expect(macroValues(loadState('chat',state),DEFAULT_SETTINGS).li_outfits).toContain('coat-old')
    }
  })
}

test('ledger and plots do not synchronize while either section is paused, including after reload',()=>{
  const patch={ledger:{revealedPlots:['map road']},plots:[{title:'map road',revealed:true}]}
  for(const settings of [only({ledger:true}),only({plots:true})]) {
    const next=mergeState(old,patch,settings),restored=loadState('chat',next)
    expect(restored.ledger.revealedPlots).toEqual(old.ledger.revealedPlots)
    expect(restored.plots[0].revealed).toBe(settings.trackers.plots)
    expect(macroValues(restored,settings).li_state_json).not.toContain('revealed-old')
    expect(macroValues(restored,settings).li_ledger).not.toContain('revealed-old')
  }
})

test('all trackers off: no host work, no canon block or raw state; CYOA remains available',async()=>{
  const settings=only({}), result=await queryState({} as SpindleAPI,settings,'user',old,turns,{},false,()=>{throw new Error('unexpected scan')})
  expect(result).toEqual({state:old,model:''})
  expect(macroValues(old,settings)).toMatchObject({li_tracker:'',li_state_json:'',li_scene:'',li_weather:''})
  expect(macroValues(old,settings).li_cyoa).toContain('CYOA choices');expect(scenePrompt(old,settings)).toBe('')
})
