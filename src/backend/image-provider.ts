import type { ImageDTO, ImageGenConnectionDTO, ImageGenResultDTO, SpindleAPI } from 'lumiverse-spindle-types'
import type { ImageGenSettings } from '../shared'
import type { ImageAssetChoice, ImageProfileBinding } from '../illustrations'

// Lumiverse v1.3.0 runs Bun >=1.5.0. worker-runtime-sandbox leaves CryptoHasher and Buffer available.
declare const Bun: { CryptoHasher: { hash(algorithm:'sha256', input:string, encoding:'hex'):string } }
declare const Buffer: { from(bytes:Uint8Array): { toString(encoding:'base64'):string } }

const validId = (v:unknown):v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v)
const edits = new Set(['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5', 'chatgpt-image-latest'])
// Lumiverse v1.3.0 src/image-gen/providers: static model IDs and default generation bases.
// custom_openai accepts a configured model ID; sdapi accepts a server-local checkpoint name.
// Neither requires a live model listing. Workflow providers remain manual only.
const providers:Record<string,readonly [string,string]> = {
  bfl: ['https://api.bfl.ai/v1', 'flux-2-pro-preview flux-2-pro flux-2-flex flux-2-max flux-2-klein-9b-preview flux-2-klein-9b flux-2-klein-4b flux-3-image flux-3-image-klein flux-kontext-pro flux-kontext-max flux-pro-1.1 flux-pro-1.1-ultra flux-dev'],
  civitai_chat: ['https://orchestration.civitai.com', 'google/gemini-2.5-flash-image openai/gpt-image-1 black-forest-labs/flux.2-pro black-forest-labs/flux.2-dev'],
  civitai: ['https://orchestration.civitai.com', 'anima urn:air:sdxl:checkpoint:civitai:101055@128078'],
  custom_openai: ['https://api.example.com/v1', ''],
  deepinfra: ['https://api.deepinfra.com/v1/openai', 'black-forest-labs/FLUX-1-schnell black-forest-labs/FLUX-1-dev'],
  fal: ['https://queue.fal.run', 'fal-ai/flux/schnell fal-ai/flux/dev fal-ai/flux-pro/v1.1 fal-ai/flux-pro/v1.1-ultra fal-ai/stable-diffusion-v35-large'],
  fireworks: ['https://api.fireworks.ai/inference/v1', 'stable-diffusion-xl-1024-v1-0 playground-v2-1024px-aesthetic'],
  google_gemini: ['https://generativelanguage.googleapis.com/v1beta', 'gemini-3.1-flash-image gemini-3-pro-image-preview gemini-2.5-flash-image'],
  huggingface: ['https://router.huggingface.co', 'black-forest-labs/FLUX.1-schnell black-forest-labs/FLUX.1-dev stabilityai/stable-diffusion-xl-base-1.0 stabilityai/stable-diffusion-3.5-large'],
  ideogram: ['https://api.ideogram.ai', 'ideogram-4-5 ideogram-4 ideogram-3 ideogram-2a'],
  leonardo: ['https://cloud.leonardo.ai/api/rest/v1', 'de7d3faf-762f-48e0-b3b7-9d0ac3a3fcf3 6bef9f1b-29cb-40c7-b9df-32b51c1f67d3'],
  nanogpt: ['https://nano-gpt.com/v1', 'hidream hidream_fast hidream_dev hidream_full flux-pro flux_pro_ultra flux-kontext flux_schnell dall-e-3 gpt_image_1 imagen4_preview midjourney recraft sdxl sd35_large reve-v1'],
  novelai: ['https://image.novelai.net', 'nai-diffusion-5-full nai-diffusion-5-curated nai-diffusion-4-5-full nai-diffusion-4-5-curated nai-diffusion-4-full nai-diffusion-4-curated-preview nai-diffusion-3 nai-diffusion-furry-3'],
  openai: ['https://api.openai.com/v1', 'gpt-image-1.5 gpt-image-1 gpt-image-1-mini chatgpt-image-latest dall-e-3 dall-e-2'],
  openrouter: ['https://openrouter.ai/api/v1', 'google/gemini-2.5-flash-image black-forest-labs/flux-1.1-pro openai/gpt-image-1'],
  pollinations: ['https://gen.pollinations.ai/v1', 'zimage flux gptimage gptimage-large kontext nanobanana seedream seedream5 qwen-image nova-canvas'],
  recraft: ['https://external.api.recraft.ai/v1', 'recraftv4_1 recraftv4 recraftv4_pro recraftv3 recraftv2'],
  replicate: ['https://api.replicate.com/v1', 'black-forest-labs/flux-schnell black-forest-labs/flux-dev black-forest-labs/flux-1.1-pro stability-ai/stable-diffusion-3.5-large'],
  runware: ['https://api.runware.ai/v1', 'runware:100@1 runware:101@1 civitai:112902@126688'],
  sdapi: ['http://localhost:7860', ''],
  stability: ['https://api.stability.ai', 'core ultra sd3'],
  together: ['https://api.together.xyz/v1', 'black-forest-labs/FLUX.2-dev black-forest-labs/FLUX.1.1-pro black-forest-labs/FLUX.1-kontext-pro black-forest-labs/FLUX.2-pro'],
  venice_compat: ['https://api.venice.ai/api/v1', 'venice-sd35 flux-2-pro'],
  venice: ['https://api.venice.ai/api/v1', 'venice-sd35 flux-2-pro'],
  xai: ['https://api.x.ai/v1', 'grok-imagine-image-2.0 grok-imagine-image'],
}
const mimeTypes = new Set(['image/png','image/jpeg','image/webp'])
const recentLimit = 24
const maxReferenceBytes = 8 * 1024 * 1024
const plain = (v:unknown):v is Record<string,unknown> => !!v && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const unsafe = ():never => { throw new Error('Unsupported or unsafe image profile defaults. Use a clean text-only image profile.') }

const enums: Record<string, readonly string[]> = {
  quality:['auto','low','medium','high','standard','hd'], style:['vivid','natural'], background:['auto','opaque','transparent'],
  moderation:['auto','low'], outputFormat:['png','jpeg','webp'], inputFidelity:['low','high'],
  aspectRatio:['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9'], imageSize:['1K','2K','4K'],
  sampler:['k_euler_ancestral','k_euler','k_dpmpp_2m','k_dpmpp_2s_ancestral','k_dpmpp_sde','ddim_v3'], mode:['txt2img'],
}
const openaiKnobs = new Set(['size','quality','style','background','moderation','outputFormat','inputFidelity'])
// Lumiverse 1.3 openai.ts forwards non-auto size and quality without checking
// the model family. Use its documented presets on known OpenAI model families.
function openAiPresets(model:string) {
  if (/^(gpt-image|chatgpt-image)/i.test(model)) return { quality:['auto','low','medium','high'], size:['auto','1024x1024','1024x1536','1536x1024'] }
  if (model === 'dall-e-3') return { quality:['auto','standard','hd'], size:['auto','1024x1024','1792x1024','1024x1792'] }
  if (model === 'dall-e-2') return { quality:['auto','standard'], size:['auto','256x256','512x512','1024x1024'] }
  return null
}
const customKnobs = new Set(['size','steps','seed'])
const numeric = new Set(['steps','seed','width','height','strength','guidance','guidanceScale','numInferenceSteps','cfg','cfgScale','CFGScale','contrast'])
// Some remote generators have multi-image defaults if the count is omitted.
const countParameter:Record<string,string> = {civitai:'quantity', leonardo:'numImages', replicate:'numOutputs', runware:'numberResults', sdapi:'batch_size', xai:'numImages'}
const single = new Set(['n',...Object.values(countParameter)])

// WorkerHostImageGenApi.resolveGeneration shallow-merges the saved defaults and passes metadata separately.
// Dropping unexpected fields here would NOT drop them on the host. Validate first, then explicitly shadow
// known source and raw inputs in the RPC. Never copy a text prompt, URL, workflow, blob, or provider payload.
export function safeTextParameters(c:ImageGenConnectionDTO):Record<string,unknown> {
  if (!Object.hasOwn(providers,c.provider)) throw new Error('This image provider has no verified text-only request path.')
  if (!plain(c.default_parameters) || !plain(c.metadata)) return unsafe()
  for (const [k,v] of Object.entries(c.metadata)) {
    if (c.provider !== 'novelai' || k !== 'novelai' || !plain(v) || !Object.entries(v).every(([key,value])=>key === 'nonStreaming' && typeof value === 'boolean')) return unsafe()
  }
  for (const [key,v] of Object.entries(c.default_parameters)) {
    if (['referenceImages','resolvedReferenceImages','resolvedSourceImages'].includes(key) && Array.isArray(v) && !v.length) continue
    if (['includeCharacterAvatar','includePersonaAvatar'].includes(key) && v === false) continue
    if (['rawRequestOverride','negativePrompt','negative_prompt','init_images'].includes(key) && v === '') continue
    if (single.has(key) && v === 1) continue
    if (c.provider === 'openai' && !openaiKnobs.has(key) || c.provider === 'custom_openai' && !customKnobs.has(key)) return unsafe()
    if (c.provider === 'openai' && (key === 'quality' || key === 'size')) {
      if (typeof v !== 'string' || !openAiPresets(c.model)?.[key].includes(v)) throw new Error(`Use a supported ${key} for this OpenAI model.`)
      continue
    }
    if (c.provider === 'custom_openai' && key === 'seed' && !Number.isSafeInteger(v)) return unsafe()
    if (Object.hasOwn(enums,key) && typeof v === 'string' && enums[key].includes(v)) continue
    if ((key === 'size' || key === 'resolution') && typeof v === 'string' && (v === 'auto' || /^\d{2,4}x\d{2,4}$/.test(v))) continue
    if (numeric.has(key) && typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER && (key !== 'steps' || Number.isInteger(v) && v >= 1 && v <= 100)) continue
    if (['smea','smeaDyn','transparent'].includes(key) && typeof v === 'boolean') continue
    return unsafe()
  }
  return { ...c.default_parameters, ...legacyManualParameters(c) }
}

/** Request-local overrides only: the host retains unrelated manual settings. A native Comfy/Swarm
 * workflow can intentionally load files in its own nodes. Do not edit that graph or permit it for opt-in runs. */
export function legacyManualParameters(c:ImageGenConnectionDTO):Record<string,unknown> {
  if (!Object.hasOwn(providers,c.provider) && c.provider !== 'comfyui' && c.provider !== 'swarmui') throw new Error('Unknown image provider; cannot suppress inherited references.')
  return {
    rawRequestOverride:'', referenceImages:[], resolvedSourceImages:[], resolvedReferenceImages:[],
    includeCharacterAvatar:false, includePersonaAvatar:false,
    ...(c.provider === 'sdapi' ? {init_images:'',mode:'txt2img'} : {}),
    ...(c.provider === 'novelai' ? {characterTags:[]} : {}),
  }
}

/** Assemble request-local settings for manual generation without a selected reference. */
export function manualImageParameters(c:ImageGenConnectionDTO, image:ImageGenSettings):Record<string,unknown> {
  const parameters = { ...legacyManualParameters(c), size:image.size, quality:image.quality, style:image.style, n:image.count }
  if (c.provider === 'openai') {
    parameters.n = 1 // OpenAIImageProvider.buildCommonBody always requests one output.
    const presets = openAiPresets(image.model || c.model || 'gpt-image-1')
    // Explicit 'auto' shadows incompatible saved defaults in the host's shallow merge.
    // The adapter then omits this field from the wire request.
    if (presets && !presets.quality.includes(parameters.quality)) parameters.quality = 'auto'
    if (presets && !presets.size.includes(parameters.size)) parameters.size = 'auto'
  }
  return parameters
}

function route(c:ImageGenConnectionDTO):URL {
  const base = providers[c.provider][0]
  // NanoGPT ignores api_url and uses a fixed endpoint. Do not misrepresent a proxy as its destination.
  if (c.provider === 'nanogpt' && c.api_url && c.api_url.replace(/\/+$/,'') !== base) throw new Error('NanoGPT cannot use the configured endpoint.')
  const raw = c.api_url === '' ? base : c.api_url
  let u:URL
  try { u = new URL(raw) } catch { throw new Error('Configure an explicit image profile endpoint.') }
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\s\\?#@]/.test(raw) || u.username || u.password || u.hostname === 'api.example.com' ||
    (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw new Error('Use HTTPS or a loopback endpoint with no credentials, query, or fragment.')
  return u
}

export function profileBinding(c:ImageGenConnectionDTO):ImageProfileBinding {
  const {provider,model,id,name:label} = c
  if (!validId(id) || typeof label !== 'string' || !label.trim() || label.length > 200 || /[\x00-\x1f\x7f]/.test(label)) throw new Error('Invalid image profile ID or label.')
  if (!Object.hasOwn(providers,provider)) throw new Error('This provider has no verified opt-in image path. Use manual generation.')
  if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9./:@_-]{0,191}$/.test(model) || model.includes('..') || model.includes('//') ||
      !(provider === 'custom_openai' || provider === 'sdapi' || providers[provider][1].split(' ').includes(model))) throw new Error('Select a documented image model in the image profile.')
  const origin = route(c).origin
  safeTextParameters(c)
  // updated_at has only second precision. Include the exact path and validated defaults but never expose them.
  const defaults = Object.keys(c.default_parameters).sort().map(k=>[k,c.default_parameters[k]])
  const revision = Bun.CryptoHasher.hash('sha256',JSON.stringify([id,label,provider,model,c.api_url,c.updated_at,c.created_at,c.has_api_key,defaults,c.metadata]),'hex')
  return {id,label,provider,model,origin,revision}
}

export function bindingEligibility(c:ImageGenConnectionDTO):{binding:ImageProfileBinding|null;reason:string|null} {
  try { return {binding:profileBinding(c),reason:null} }
  catch (e) { return {binding:null,reason:e instanceof Error ? e.message : 'Unsupported image profile.'} }
}

export function referenceSupport(p:ImageProfileBinding):string|null {
  if (p.provider === 'google_gemini' && providers.google_gemini[1].split(' ').includes(p.model)) return 'Gemini inline image (inlineData)'
  return p.provider === 'openai' && edits.has(p.model) ? 'OpenAI image edit' : null
}

// ImageDTO.mime_type is stored metadata. Check the original's signature before attaching it;
// this is a format check, not a full image decode.
function matchesRasterSignature(bytes:Uint8Array, mime:string):boolean {
  const at = (offset:number, signature:readonly number[]) => signature.every((v,i)=>bytes[offset+i] === v)
  if (mime === 'image/jpeg') return at(0,[0xff,0xd8,0xff])
  if (mime === 'image/png') return at(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])
  return mime === 'image/webp' && at(0,[0x52,0x49,0x46,0x46]) && at(8,[0x57,0x45,0x42,0x50])
}

function localImage(v:ImageDTO|null, id:string) { return v?.id === id && validId(id) && mimeTypes.has(v.mime_type) }

export async function imageChoices(api:SpindleAPI, uid:string, chatId:string):Promise<ImageAssetChoice[]> {
  if (!validId(uid) || !validId(chatId)) throw new Error('A scoped user and chat are required.')
  if (!api.permissions.has('images')) throw new Error('Grant images permission to select a reference.')
  const choices = new Map<string,string>()
  const chat = api.permissions.has('chats') ? await api.chats.get(chatId,uid) : null
  if (chat?.id !== chatId) throw new Error('Cannot verify the reference chat.')
  const [char,persona,recent] = await Promise.all([
    validId(chat.character_id) && api.permissions.has('characters') ? api.characters.get(chat.character_id,uid) : null,
    api.permissions.has('personas') ? api.personas.getActive(uid) : null,
    api.images.list({userId:uid,limit:recentLimit,offset:0}),
  ])
  for (const [id,label] of [[char?.id === chat.character_id ? char?.image_id : null,'Character portrait'],[persona?.image_id,'Active persona portrait']] as const) {
    if (validId(id) && !choices.has(id) && localImage(await api.images.get(id,uid),id)) choices.set(id,label)
  }
  for (const row of recent.data.slice(0,recentLimit)) {
    if (localImage(row,row.id) && !choices.has(row.id)) choices.set(row.id,`Recent image: ${row.original_filename.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,100)}`)
  }
  return Array.from(choices,([id,label])=>({id,label}))
}

export async function dispatchImage(api:SpindleAPI, uid:string, chatId:string, profile:ImageProfileBinding, prompt:string, imageId:string|null, guard:()=>void):Promise<ImageGenResultDTO> {
  if (!validId(uid) || !validId(chatId) || !validId(profile.id) || !prompt.trim()) throw new Error('A scoped chat, profile and nonempty prompt are required.')
  const checkProfile = async () => {
    const c = await api.imageGen.getConnection(profile.id,uid)
    if (!c) throw new Error('Image profile is unavailable.')
    const current = profileBinding(c)
    if ((Object.keys(current) as (keyof ImageProfileBinding)[]).some(k=>current[k] !== profile[k])) throw new Error('Image profile changed. Review and bind it again.')
    return c
  }
  let c = await checkProfile()
  let source: {data:string;mimeType:string}|undefined
  if (imageId !== null) {
    if (!validId(imageId) || !referenceSupport(profile)) throw new Error('This selection has no supported image edit path.')
    if (!api.permissions.has('images')) throw new Error('Grant images permission to send a reference.')
    const image = await api.images.get(imageId,uid)
    if (!image || !localImage(image,imageId)) throw new Error('Selected local PNG, JPEG or WebP is unavailable.')
    const bytes = await api.images.readBinary(imageId,uid)
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxReferenceBytes) throw new Error('Reference must contain 1 byte to 8 MiB.')
    if (!matchesRasterSignature(bytes,image.mime_type)) throw new Error('Reference bytes do not match the selected image format.')
    source = {data:Buffer.from(bytes).toString('base64'),mimeType:image.mime_type}
    c = await checkProfile()
  }
  const parameters = safeTextParameters(c)
  if (Object.hasOwn(countParameter,c.provider)) parameters[countParameter[c.provider]] = 1
  if (source) parameters.resolvedSourceImages = [source]
  // No await or other host read between the backend's final consent check and the sole generation RPC.
  guard()
  return api.imageGen.generate({userId:uid,owner_chat_id:chatId,connection_id:c.id,model:c.model,prompt,parameters,includeDataUrl:false})
}
