// @ts-ignore Bun supplies its test runner.
import {expect, test} from 'bun:test'
import {contentRevision,scenePrompt,type GalleryItem} from '../src/illustrations'
import {DEFAULT_SETTINGS,emptyState} from '../src/shared'

function fixture() {
  const state=emptyState('chat'),settings=structuredClone(DEFAULT_SETTINGS)
  state.scene.location='Station'; state.scene.weather='Fog'
  state.outfits=['Lee','Leena'].map(character=>({id:character,character,look:'',description:'black coat'}))
  return {state,settings}
}

test('current visible actor and action ground the prompt; nested tracker and thought blocks are not evidence',()=>{
  const {state,settings}=fixture()
  const turn='<think>Leena smiles.</think> *Lee lifts the lantern.* <dashboard><json>Leena walks.</json></dashboard>'
  expect(scenePrompt(state,settings,turn)).toBe('Illustrate a single moment (Station · Fog): Lee lifts the lantern. Clothing for Lee: black coat.')
  settings.trackers.outfits=false;settings.trackers.weather=false
  expect(scenePrompt(state,settings,turn)).toBe('Illustrate a single moment (Station): Lee lifts the lantern.')
  settings.enabled=false
  expect(scenePrompt(state,settings,turn)).toBe('')
})

test('opaque references, malformed blocks, private narration and raw metadata are not copied',()=>{
  const {state,settings}=fixture()
  state.scene.weather='https://cdn.invalid/image.png';state.scene.location='{{private}}';state.scene.datetime='data:image/png;base64,xyz'
  for(const turn of ['<think>Lee smiles.', 'Metadata:\nLee waves.', 'Lee smiles secretly.', 'Lee opens https://cdn.invalid/token', '```json\nLee nods.\n```'])
    expect(scenePrompt(state,settings,turn)).toBe('')
})

test('past-tense details and the full actor name belong to one moment',()=>{
  const {state,settings}=fixture()
  state.outfits[0].character='Mara Lee'
  expect(scenePrompt(state,settings,'Mara Lee lifted a brass lantern above her head. She knew the code.')).toBe('Illustrate a single moment (Station · Fog): Mara Lee lifted a brass lantern above her head. Clothing for Mara Lee: black coat.')
  expect(scenePrompt(state,settings,'Mara Lee stepped onto the platform beside a')).toContain('stepped onto the platform.')
  expect(scenePrompt(state,settings,'Mara lifts a')).toBe('Illustrate a single moment (Station · Fog).')
})

test('current top-level scene facts precede saved facts and work before a scan',()=>{
  const {state,settings}=fixture()
  const turn='<scene><datetime>Dawn</datetime><location>Pier</location><weather>Rain</weather></scene> Mara stood beside the railing.'
  const expected='Illustrate a single moment (Pier · Dawn · Rain): Mara stood beside the railing.'
  expect(scenePrompt(state,settings,turn)).toBe(expected)
  expect(scenePrompt(emptyState('new'),settings,turn)).toBe(expected)
  expect(scenePrompt(state,settings,'<private>'+turn+'</private>')).toBe('Illustrate a single moment (Station · Fog).')
  expect(scenePrompt(state,settings,'<scene><extra><weather>Snow</weather></extra><location><secret>Vault</secret></location></scene>')).toBe('Illustrate a single moment (Station · Fog).')
  settings.trackers.weather=false
  expect(scenePrompt(state,settings,turn)).not.toContain('Rain')
})

test('credentials and endpoints are not visual facts',()=>{
  const {state,settings}=fixture()
  state.scene.location='sk-proj-abc123'; state.scene.weather='10.1.1.2:8188'
  expect(scenePrompt(state,settings,'<scene><location>http://lan/api/gen</location><weather>API key abc123</weather></scene>')).toBe('')
  expect(scenePrompt(state,settings,'Mara opened /api/image.')).toBe('')
})

test('portable FNV-1a-128 matches UTF-8 vectors without host crypto; old rows need no migration',async()=>{
  for(const [text,hex] of [['','6c62272e07bb014262b821756295c58d'],['abc','a68d622cec8b5822836dbc7977af7f3b'],['é','088093bf9eab1be95aa0733054c70821'],['☕🌧\n','60df3f55f66598bbf80276172ae41000']])
    expect(await contentRevision(text)).toBe(`fnv128:${hex}`)
  expect(await contentRevision('é\n')).not.toBe(await contentRevision('é'))
  const old:GalleryItem={id:'old',url:'local',prompt:'Station'}
  expect(old.source).toBeUndefined()
})
