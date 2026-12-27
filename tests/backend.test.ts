// Bun supplies its test runner at runtime. The extension build does not use Bun types.
// @ts-ignore: bun:test is built into the test runtime.
import { expect, test } from 'bun:test'
import { DEFAULT_SETTINGS, emptyState, MACROS } from '../src/shared'
import { extractJson, mergeState, settingsPatch } from '../src/backend/state'
import { macroValues, TRACKER_SENTINEL } from '../src/backend/format'
import { harvest } from '../src/backend/harvest'
import { queryState, sameHistory } from '../src/backend/scan'
import type { GenerationRequestDTO, SpindleAPI } from 'lumiverse-spindle-types'

const fixture = `<scene><datetime>18 December</datetime><weather>Partly cloudy</weather><location>Station · evening</location></scene>
  <dashboard><outfits><outfit look='formal' char="Ada">Blue &amp; gold coat</outfit></outfits>
  <relationships><rel name="Ada → Bo" stage="allies" trust="120" bond="46.8" arousal="-5" tension="medium" mood="calm">Shared a map</rel></relationships>
  <secrets><secret holder="Ada" topic="Map" knows="Ada, Mina" unaware="Bo">A hidden route</secret></secrets></dashboard>
  <cyoa-major><mchoice>Offer the map</mchoice></cyoa-major>
  <hiddenplots><plot title="Lost Road" unlock="Find the key" progress="35">The road is guarded</plot></hiddenplots>
  <json>{"flags":{"met_guard":true},"major_choices":["Keep the key"],"revealed_plots":["Old Road"]}</json>`
const asAssistant = (content: string) => ({ role:'assistant', content })

test('harvest parses v4 tags and ignores user tags and unselected suggestions', () => {
  const s = harvest(emptyState('chat'),[{role:'user',content:fixture.replace('Station','Wrong place')},asAssistant(fixture)],DEFAULT_SETTINGS)
  expect(s.scene).toEqual({datetime:'18 December',weather:'Partly cloudy',weatherKind:'partly',location:'Station · evening',timeOfDay:'evening'})
  expect(s.outfits[0]).toEqual({id:'ada',character:'Ada',description:'Blue & gold coat',look:'formal'})
  expect(s.relationships[0]).toMatchObject({id:'ada-bo',bond:47,trust:100,arousal:0,history:[47],tension:'medium'})
  expect(s.secrets[0]).toMatchObject({knows:['Ada','Mina'],unaware:['Bo']})
  expect(s.plots[0]).toMatchObject({id:'lost-road',progress:35,unlock:'Find the key'})
  expect(s.ledger.revealedPlots).toEqual(['old-road'])
  expect(s.ledger.majorChoices.map(c => c.choice)).toEqual(['Keep the key'])
  expect(s.cyoa.staged).toEqual([])
})

test('validator preserves IDs, append-only history and absent sections', () => {
  const s = harvest(emptyState('chat'),[asAssistant(fixture)],DEFAULT_SETTINGS)
  const next = mergeState(s, {version:99,chatId:'wrong',alien:true,outfits:[],relationships:[{id:'new-id',from:'Ada',to:'Bo',bond:'53',history:[1],unknown:1}],ledger:{flags:{made_contact:true},majorChoices:[{id:'keep-the-key',choice:'Rewrite'}],revealedPlots:['Lost Road']}})
  expect(next.version).toBe(1)
  expect(next.chatId).toBe('chat')
  expect(next).not.toHaveProperty('alien')
  expect(next.outfits).toEqual(s.outfits)
  expect(next.relationships).toHaveLength(1)
  expect(next.relationships[0]).toMatchObject({id:'ada-bo',bond:53,history:[47,53],trust:100})
  expect(next.relationships[0]).not.toHaveProperty('unknown')
  expect(next.ledger.flags).toEqual({met_guard:true,made_contact:true})
  expect(next.ledger.majorChoices).toEqual(s.ledger.majorChoices)
  expect(next.plots[0].revealed).toBe(true)
  expect(mergeState(next,{outfits:[]},DEFAULT_SETTINGS,'patch').outfits).toEqual([])
  expect(mergeState(next,{outfits:[{}]},DEFAULT_SETTINGS,'patch').outfits).toEqual(next.outfits)
})

test('JSON extractor respects strings, invalid candidates and truncated objects', () => {
  expect(extractJson('```json\n{"scene":{"location":"a } \\" { b"}}\n```')).toEqual({scene:{location:'a } " { b'}})
  expect(extractJson('Note {invalid} then {"outfits":[]}')).toEqual({outfits:[]})
  expect(extractJson('text {"scene":{"location":"unfinished"}')).toBeNull()
})

test('formatter prints canon, knowledge limits, ledger, and selected CYOA tags', () => {
  const s = harvest(emptyState('chat'),[asAssistant(fixture)],DEFAULT_SETTINGS)
  const settings = settingsPatch(DEFAULT_SETTINGS,{trackers:{weather:false},cyoa:{enabled:true,count:2,flavor:'rpg'}})
  const v = macroValues(s,settings)
  expect(Object.keys(v)).toHaveLength(Object.values(MACROS).length)
  expect(v.li_tracker.startsWith(`${TRACKER_SENTINEL} — canon; stay consistent, never narrate this in the reply`)).toBe(true)
  expect(v.li_tracker).toContain('Ada → Bo: allies, 47/100/0')
  expect(v.li_tracker).toContain('known only to: Ada, Mina — the player does not know')
  expect(v.li_tracker).toContain('Last crossroads choice: Keep the key')
  expect(v.li_tracker).not.toContain('Partly cloudy')
  expect(v.li_cyoa.match(/<choice>/g)).toHaveLength(2)
  expect(v.li_cyoa).toContain('distinct risks')
  expect(v.li_cyoa).toContain('<cyoa-major>')
  expect(macroValues(s,settingsPatch(settings,{cyoa:{style:'multi',major:false}})).li_cyoa).toContain('<option cost="2">')
  expect(macroValues(s,settingsPatch(settings,{enabled:false}))).toMatchObject({li_on:'0',li_tracker:'',li_cyoa:'',li_state_json:''})
})

for (const model of ['', 'override-model']) {
  test(`tracking does not retry an invalid request on the ${model ? 'raw' : 'quiet'} route`, async () => {
    const calls: GenerationRequestDTO[] = []
    const failure = new Error('invalid_request: unsupported response_format')
    const reject = async (request: GenerationRequestDTO) => { calls.push(request); throw failure }
    const api = {
      permissions: { has: () => true },
      connections: { list: async () => [{ id:'test-profile', provider:'custom', model:'profile-model' }] },
      generate: { raw:reject, quiet:reject },
    } as unknown as SpindleAPI
    const result = queryState(api,{...DEFAULT_SETTINGS, connectionId:'test-profile', model},'user',emptyState('chat'),
      [{id:'turn',role:'assistant',content:'We reached the station.'}],{},false,() => {})
    // Provider diagnostics must not enter the scan status, log, or saved journal.
    await expect(result).rejects.toMatchObject({message:'The side LLM request failed.'})
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ connection_id:'test-profile', type:model ? 'raw' : 'quiet' })
    if (model) expect(calls[0]).toMatchObject({ provider:'custom', model })
    else expect(calls[0]).not.toHaveProperty('model')
    expect(calls[0].parameters).not.toHaveProperty('response_format')
    expect(calls[0].messages?.[0].content).toContain('Output one valid JSON object')
  })
}

test('selected history compares content and swipe identity, not counts', () => {
  const turns = [{id:'turn',role:'assistant' as const,content:'one',swipe_id:0,index_in_chat:0}]
  expect(sameHistory(turns,[{...turns[0]}])).toBe(true)
  expect(sameHistory(turns,[{...turns[0],content:'two'}])).toBe(false)
  expect(sameHistory(turns,[{...turns[0],swipe_id:1}])).toBe(false)
})
