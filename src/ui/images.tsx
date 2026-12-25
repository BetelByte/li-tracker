import { useState } from 'preact/hooks'
import type { OptionsPayload, Settings, TrackerState } from '../shared'
import { Empty, Text } from './primitives'
import { Banner, ImageControls, type Save } from './settings'

export interface GalleryImage { id: string; url: string; prompt: string }
export function scenePrompt(state: TrackerState) {
  const {scene, outfits, relationships} = state
  const names = [...new Set([...outfits.map(o => o.character), ...relationships.flatMap(r => [r.from, r.to])])].filter(Boolean)
  return [scene.location && `Setting: ${scene.location}`, scene.datetime && `Time: ${scene.datetime}`, scene.weather && `Weather: ${scene.weather}`, names.length && `Characters: ${names.join(', ')}`, ...outfits.map(o => `${o.character} wears ${o.description}`), relationships[0]?.mood && `Mood: ${relationships[0].mood}`].filter(Boolean).join('. ')
}
export function Images({ state, settings, options, save, prompt, setPrompt, gallery, pending, error, run, canEnhance }: {state: TrackerState; settings: Settings; options?: OptionsPayload; save: Save; prompt: string; setPrompt: (s: string) => void; gallery: GalleryImage[]; pending?: string; error?: string; run: (type: 'enhance_prompt'|'generate_image', prompt: string) => void; canEnhance: boolean}) {
  const [selected, select] = useState<string>()
  const [broken, setBroken] = useState<string>()
  const latest = gallery.find(item => item.id === selected) ?? gallery[0]
  return <><article class="lit-card lit-col"><div><div class="lit-overline">Visual journal</div><h2 class="lit-card-title">Illustrate this scene</h2></div>{options?.imageGenAvailable === false && <Banner tone="warn">Image generation is unavailable. Check the image generation permission and your image connection.</Banner>}{error && <Banner tone="danger">{error}</Banner>}<Text area label="Image prompt" value={prompt} set={setPrompt} /><div class="lit-row wrap"><button type="button" class="lit-btn ghost" onClick={() => setPrompt(scenePrompt(state))}>Use current scene</button><button type="button" class="lit-btn" disabled={!!pending || !prompt.trim() || !canEnhance} onClick={() => run('enhance_prompt',prompt)}>Enhance</button><button type="button" class="lit-btn primary" disabled={!!pending || !prompt.trim() || !options?.imageGenAvailable} onClick={() => {select(undefined); run('generate_image',prompt)}}>Generate</button></div>{pending && <div class="lit-hint" role="status">{pending === 'generate_image' ? 'Generating image…' : 'Enhancing prompt…'}</div>}</article>
  {latest && <article class="lit-card lit-col"><h2 class="lit-card-title">{selected ? 'Selected image' : 'Latest image'}</h2>{broken === latest.url ? <Banner tone="warn">This image could not be loaded.</Banner> : <div class="lit-img-preview"><img src={latest.url} alt={latest.prompt || 'Generated scene illustration'} onError={() => setBroken(latest.url)} /></div>}</article>}
  <article class="lit-card"><h2 class="lit-card-title">Image settings</h2><ImageControls value={settings.imageGen} options={options} set={imageGen => save({imageGen})} /></article>{gallery.length ? <article class="lit-card lit-col"><h2 class="lit-card-title">Recent images</h2><div class="lit-gallery">{gallery.map((item,i) => <button type="button" key={item.id} aria-label={`Show recent image ${i+1}`} aria-pressed={latest?.id === item.id} onClick={() => select(item.id)}><img src={item.url} alt="" loading="lazy" /></button>)}</div></article> : <Empty title="No images yet" hint="Your recent images for this chat will appear here." />}</>
}
