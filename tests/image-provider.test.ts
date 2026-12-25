// @ts-ignore: Bun provides the test runner; production does not depend on Bun types.
import { expect, test } from 'bun:test'
import type { ImageGenConnectionDTO, ImageGenRequestDTO, SpindleAPI } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS } from '../src/shared'
import { bindingEligibility, dispatchImage, imageChoices, legacyManualParameters, manualImageParameters, profileBinding, referenceSupport, safeTextParameters } from '../src/backend/image-provider'

const profile = (overrides:Partial<ImageGenConnectionDTO> = {}):ImageGenConnectionDTO => ({
  id:'conn',name:'Studio',provider:'openai',model:'gpt-image-1',api_url:'',default_parameters:{},metadata:{},
  created_at:1,updated_at:2,is_default:false,has_api_key:false,...overrides,
})
const custom = () => profile({provider:'custom_openai',model:'local/model',api_url:'http://127.0.0.1:8000/v1',default_parameters:{size:'512x512',steps:12,seed:3}})
// Metadata and arbitrary sentinel bytes only. No URLs are resolved or files opened.
const asset = (id:string,mime_type='image/jpeg') => ({id,mime_type,original_filename:`${id}.jpg`,url:'never load'})
function fixture(c = profile()) {
  const calls:string[] = [], requests:ImageGenRequestDTO[] = []
  const state = {c, bytes:new Uint8Array([0xff,0xd8,0xff]), image:asset('chosen') as ReturnType<typeof asset>|null}
  const scope = (uid:string)=>expect(uid).toBe('u')
  const api = {
    permissions:{has:()=>true},
    chats:{get:async(id:string,uid:string)=>{ scope(uid);expect(id).toBe('chat');return {id,character_id:'char'} }},
    characters:{get:async(id:string,uid:string)=>{ scope(uid);expect(id).toBe('char');return {id,image_id:'portrait'} }},
    personas:{getActive:async(uid:string)=>{ scope(uid);return {image_id:'persona'} }},
    imageGen:{getConnection:async(id:string,uid:string)=>{ scope(uid);expect(id).toBe('conn');calls.push('profile');return state.c },
      generate:async(r:ImageGenRequestDTO)=>{ requests.push(r); calls.push('generate');return {imageId:'saved',model:c.model,provider:c.provider} }},
    images:{list:async(o:{userId:string;limit:number})=>{scope(o.userId);expect(o.limit).toBeLessThanOrEqual(50);calls.push('list');return {data:[asset('portrait'),asset('recent'),asset('clip','video/mp4'),asset('svg','image/svg+xml')]}},
      get:async(id:string,uid:string)=>{scope(uid);calls.push('image:'+id);return id === 'chosen' ? state.image : asset(id)},
      readBinary:async(id:string,uid:string)=>{scope(uid);calls.push('bytes:'+id);return state.bytes}},
  } as unknown as SpindleAPI
  return {api,calls,requests,state}
}

test('safe bindings expose origin only; same-second path and default changes invalidate approval',()=>{
  const c = custom(), b = profileBinding(c)
  expect(b).toEqual({id:'conn',label:'Studio',provider:c.provider,model:c.model,origin:'http://127.0.0.1:8000',revision:expect.stringMatching(/^[\da-f]{64}$/)})
  expect(profileBinding({...c,default_parameters:{steps:12,seed:3,size:'512x512'}})).toEqual(b)
  for (const delta of [{api_url:`${c.api_url}/other`},{updated_at:3},{default_parameters:{steps:10}},{model:'another'}]) {
    expect(profileBinding({...c,...delta}).revision).not.toBe(b.revision)
  }
  expect(profileBinding(profile()).origin).toBe('https://api.openai.com')
  for (const url of ['','ftp://example.invalid','https://u@example.invalid','https://x.invalid/v1?q=1','https://x.invalid/#a','http://remote.invalid','https://api.example.com/v1']) {
    expect(()=>profileBinding({...c,api_url:url})).toThrow()
  }
})

test('custom_openai is text only, with profile defaults and no automatic asset reads',async()=>{
  const c=custom(), {api,calls,requests}=fixture(c), b=profileBinding(c)
  expect(referenceSupport(b)).toBeNull()
  const result=await dispatchImage(api,'u','chat',b,'one scene',null,()=>{calls.push('guard')})
  expect(result.imageId).toBe('saved')
  expect(calls).toEqual(['profile','guard','generate'])
  expect(requests[0]).toEqual({userId:'u',owner_chat_id:'chat',connection_id:'conn',model:'local/model',includeDataUrl:false,prompt:'one scene',parameters:safeTextParameters(c)})
  expect(requests[0].parameters).toMatchObject({steps:12,seed:3,size:'512x512',resolvedSourceImages:[],referenceImages:[]})
  await expect(dispatchImage(api,'u','chat',b,'one scene','chosen',()=>{})).rejects.toThrow()
  expect(requests).toHaveLength(1)
  expect(calls).not.toContain('bytes:chosen')
})

test('OpenAI edit sends one scoped reference, no filename, chat context, or result bytes',async()=>{
  const c=profile({default_parameters:{quality:'high',inputFidelity:'high'}}), {api,calls,requests}=fixture(c)
  expect(referenceSupport(profileBinding(c))).toBeTruthy()
  await dispatchImage(api,'u','chat',profileBinding(c),'one scene','chosen',()=>{calls.push('guard')})
  expect(calls).toEqual(['profile','image:chosen','bytes:chosen','profile','guard','generate'])
  expect(requests).toEqual([{userId:'u',owner_chat_id:'chat',connection_id:'conn',model:c.model,prompt:'one scene',includeDataUrl:false,
    parameters:{...safeTextParameters(c),resolvedSourceImages:[{mimeType:'image/jpeg',data:'/9j/'}]}}])
})

test('list contains only scoped accessible portraits and recent raster choices without reading any bytes',async()=>{
  const {api,calls}=fixture()
  expect(await imageChoices(api,'u','chat')).toEqual([{id:'portrait',label:'Character portrait'},{id:'persona',label:'Active persona portrait'},{id:'recent',label:'Recent image: recent.jpg'}])
  expect(calls.sort()).toEqual(['image:persona','image:portrait','list'])
  await expect(imageChoices(api,'','chat')).rejects.toThrow()
})

test('only documented opt-in models and verified reference paths are available',()=>{
  for (const model of ['dall-e-3','dall-e-2']) expect(referenceSupport(profileBinding(profile({model})))).toBeNull()
  for (const c of [profile({model:'gpt-image-1-unknown'}),profile({model:''}),profile({provider:'comfyui'}),profile({provider:'google_gemini'})]) expect(()=>profileBinding(c)).toThrow()
  // Manual text generation is independent of the opt-in model list.
  expect(safeTextParameters(profile({provider:'google_gemini',default_parameters:{imageSize:'1K',aspectRatio:'16:9'}}))).toMatchObject({imageSize:'1K',aspectRatio:'16:9'})
})

test('Gemini receives only the explicitly selected inlineData source, not a local ID or URL',async()=>{
  const c=profile({provider:'google_gemini',model:'gemini-2.5-flash-image',default_parameters:{aspectRatio:'3:2'}}), f=fixture(c)
  const p=profileBinding(c)
  expect(p.origin).toBe('https://generativelanguage.googleapis.com');expect(referenceSupport(p)).toContain('inlineData')
  await dispatchImage(f.api,'u','chat',p,'x','chosen',()=>{})
  expect(f.requests[0].parameters).toEqual({...safeTextParameters(c),resolvedSourceImages:[{mimeType:'image/jpeg',data:'/9j/'}]})
  expect(bindingEligibility({...c,model:'gemini-private-image'}).binding).toBeNull()
})

test('clean documented text profiles can bind without enabling a reference or querying models',async()=>{
  for (const [provider,model] of [['nanogpt','flux-pro'],['novelai','nai-diffusion-4-5-full'],['replicate','black-forest-labs/flux-dev'],['runware','runware:100@1'],['stability','sd3'],['sdapi','local-model'],['xai','grok-imagine-image']]) {
    const c=profile({provider,model}), f=fixture(c), p=profileBinding(c)
    expect(bindingEligibility(c)).toEqual({binding:p,reason:null});expect(referenceSupport(p)).toBeNull()
    await dispatchImage(f.api,'u','chat',p,'x',null,()=>{})
    expect(f.requests).toHaveLength(1)
    if (provider === 'replicate') expect(f.requests[0].parameters?.numOutputs).toBe(1)
  }
  const bad=bindingEligibility(profile({provider:'swarmui'}));expect(bad.binding).toBeNull();expect(bad.reason).toContain('manual')
  expect(bindingEligibility(profile({provider:'nanogpt',model:'flux-pro',api_url:'https://proxy.invalid/v1'})).binding).toBeNull()
  const c=profile({provider:'novelai',model:'nai-diffusion-4-5-full'})
  expect(profileBinding({...c,metadata:{novelai:{nonStreaming:true}}}).revision).not.toBe(profileBinding(c).revision)
})

test('manual OpenAI settings use the effective model and shadow incompatible saved defaults without mutation',()=>{
  const image=Object.freeze({...DEFAULT_SETTINGS.imageGen, quality:'standard', size:'512x512', count:4})
  const c=profile({default_parameters:Object.freeze({quality:'hd',size:'512x512',referenceImages:['unused']})})
  const params=manualImageParameters(c,image)
  expect({...c.default_parameters,...params}).toMatchObject({quality:'auto',size:'auto',n:1,referenceImages:[],rawRequestOverride:''})
  expect(manualImageParameters(c,{...image,model:'dall-e-2'})).toMatchObject({quality:'standard',size:'512x512',n:1})
  expect(manualImageParameters(profile({model:'dall-e-3'}),{...image,model:'gpt-image-1.5',quality:'high'})).toMatchObject({quality:'high',size:'auto'})
  expect(manualImageParameters(profile({model:''}),image).quality).toBe('auto')
  expect(manualImageParameters(custom(),image)).toMatchObject({quality:'standard',size:'512x512',n:4})
})

test('opt-in OpenAI accepts model-specific presets and refuses incompatible profile defaults',()=>{
  for (const [model,quality,size] of [['gpt-image-1-mini','medium','1536x1024'],['chatgpt-image-latest','auto','auto'],['dall-e-2','standard','256x256'],['dall-e-3','hd','1792x1024']]) {
    expect(safeTextParameters(profile({model,default_parameters:{quality,size}}))).toMatchObject({quality,size})
  }
  for (const [model,default_parameters] of [['gpt-image-1',{quality:'standard'}],['gpt-image-1.5',{size:'1792x1024'}],['dall-e-3',{quality:'medium'}],['dall-e-2',{quality:'hd'}],['dall-e-2',{size:'768x768'}]] as const) {
    expect(bindingEligibility(profile({model,default_parameters})).binding).toBeNull()
  }
  expect(bindingEligibility({...custom(),default_parameters:{seed:0.5}}).binding).toBeNull()
})

test('legacy manual overrides remove known references and raw payloads but do not modify native workflow nodes',()=>{
  const workflow={node:{inputs:{image:'explicit workflow input'}}}
  for (const provider of ['comfyui','swarmui','custom_openai','sdapi','novelai']) {
    const c=profile({provider,default_parameters:{workflow,steps:33,referenceImages:[{}],resolvedSourceImages:[{}],resolvedReferenceImages:[{}],includeCharacterAvatar:true,includePersonaAvatar:true,rawRequestOverride:'{"image":"opaque"}',init_images:'opaque',mode:'img2img'}})
    const merged={...c.default_parameters,...legacyManualParameters(c)}
    expect(merged).toMatchObject({steps:33,rawRequestOverride:'',referenceImages:[],resolvedSourceImages:[],resolvedReferenceImages:[],includeCharacterAvatar:false,includePersonaAvatar:false})
    expect(merged.workflow).toBe(workflow)
    if (provider === 'sdapi') expect(merged).toMatchObject({init_images:'',mode:'txt2img'})
  }
})

test('unsafe merged defaults and privacy-sensitive fields fail closed on strict generation paths',()=>{
  for (const default_parameters of [
    {referenceImages:[{}]}, {resolvedSourceImages:[{}]}, {resolvedReferenceImages:[{}]}, {includeCharacterAvatar:true}, {includePersonaAvatar:true},
    {rawRequestOverride:'{"n":2}'}, {rawRequestOverride:{}}, {init_images:'opaque'}, {workflow_id:'wf'}, {user:'opaque'}, {webhook:'no'},
    {quality:'private free text'}, {negative_prompt:'private free text'}, {n:2}, {count:2}, {size:{width:512}}, JSON.parse('{"__proto__":{"anything":true}}'),
  ]) {
    const c=profile({default_parameters})
    expect(()=>profileBinding(c)).toThrow();expect(()=>safeTextParameters(c)).toThrow()
  }
  expect(()=>profileBinding(profile({metadata:{workflow:{}}}))).toThrow()
  expect(()=>safeTextParameters(profile({provider:'comfyui'}))).toThrow()
})

test('refuses inaccessible, mismatched, non-raster, oversized or empty references without generation',async()=>{
  for (const row of [null,asset('other'),asset('chosen','video/mp4'),asset('chosen','image/svg+xml')]) {
    const {api,calls,state}=fixture();state.image=row
    await expect(dispatchImage(api,'u','chat',profileBinding(state.c),'x','chosen',()=>{})).rejects.toThrow()
    expect(calls).toEqual(['profile','image:chosen'])
  }
  for (const length of [0,8*1024*1024+1]) {
    const {api,requests,state}=fixture();state.bytes=new Uint8Array(length)
    await expect(dispatchImage(api,'u','chat',profileBinding(state.c),'x','chosen',()=>{})).rejects.toThrow()
    expect(requests).toHaveLength(0)
  }
})

test('checks original byte signatures against metadata before sending a reference',async()=>{
  const png = [137,80,78,71,13,10,26,10], webp = [82,73,70,70,0,0,0,0,87,69,66,80]
  for (const [mime,bytes,accepted] of [
    ['image/png',png,true], ['image/webp',webp,true], ['image/jpeg',png,false],
    ['image/png',png.slice(0,7),false], ['image/webp',webp.slice(0,8),false], ['image/jpeg',[60,115,118,103],false],
  ] as const) {
    const f=fixture();f.state.image=asset('chosen',mime);f.state.bytes=new Uint8Array(bytes)
    const run=dispatchImage(f.api,'u','chat',profileBinding(f.state.c),'x','chosen',()=>{})
    if (accepted) expect((await run).imageId).toBe('saved')
    else await expect(run).rejects.toThrow('format')
    expect(f.requests).toHaveLength(accepted ? 1 : 0)
  }
})

test('a revoked images permission prevents reference metadata and binary reads',async()=>{
  const f=fixture();f.api.permissions.has=p=>p !== 'images'
  await expect(dispatchImage(f.api,'u','chat',profileBinding(f.state.c),'x','chosen',()=>{})).rejects.toThrow('permission')
  expect(f.calls).toEqual(['profile'])
})

test('rechecks the scoped profile after asset reads; final synchronous guard can veto either path',async()=>{
  const {api,state,requests}=fixture(), pinned=profileBinding(state.c)
  api.images.readBinary=async()=>{state.c={...state.c,default_parameters:{size:'1024x1024'}};return state.bytes}
  await expect(dispatchImage(api,'u','chat',pinned,'x','chosen',()=>{})).rejects.toThrow('changed')
  expect(requests).toHaveLength(0)
  for (const imageId of [null,'chosen']) {
    const f=fixture();await expect(dispatchImage(f.api,'u','chat',profileBinding(f.state.c),'x',imageId,()=>{throw new Error('paused')})).rejects.toThrow('paused')
    expect(f.requests).toHaveLength(0)
  }
})
