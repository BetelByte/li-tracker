import { useState } from 'preact/hooks'
import { scenePrompt, type IllustrationView } from '../illustrations'
import type { FrontendMessage, OptionsPayload, Settings, TrackerState } from '../shared'
import { boundConnection, Destination, IllustrationControls } from './illustration-controls'
import { Empty, Text } from './primitives'
import { Banner, ImageControls, type Save } from './settings'

export { scenePrompt }
export type GalleryImage = IllustrationView['gallery'][number]

interface ImagesProps {
  state: TrackerState; settings: Settings; options?: OptionsPayload; save: Save
  prompt: string; setPrompt: (s: string) => void; gallery: GalleryImage[]; pending?: string; error?: string
  run: (type: 'enhance_prompt'|'generate_image', prompt: string) => void; canEnhance: boolean
  send: (m: FrontendMessage) => boolean; studio?: IllustrationView
}

export function Images({ state, settings, options, save, prompt, setPrompt, gallery, pending, error, run, canEnhance, send, studio }: ImagesProps) {
  const [selected, select] = useState<string>()
  const [broken, setBroken] = useState<string>()
  const stored = studio?.gallery ?? []
  // These two newest-first lists have no shared timestamp. Keep the manual preview first.
  const manualIds = new Set(gallery.map(item => item.id))
  const images = [...gallery, ...stored.filter(item => !manualIds.has(item.id))]
  const latest = images.find(item => item.id === selected) ?? images[0]
  const reference = studio?.reference
  const bound = boundConnection(options, studio?.profile ?? null)
  const canGenerate = !!studio && !!options?.imageGenAvailable && (!reference || bound?.referenceSupport != null)
  return <>
    <article class="lit-card lit-col">
      <div><div class="lit-overline">Visual journal</div><h2 class="lit-card-title">Illustrate this scene</h2></div>
      {options?.imageGenAvailable === false && <Banner tone="warn">Image generation is unavailable. Check the image generation permission and your image connection.</Banner>}
      {error && <Banner tone="danger">{error}</Banner>}
      <Text area label="Image prompt" value={prompt} set={setPrompt} />
      <div class="lit-row wrap">
        <button type="button" class="lit-btn ghost" onClick={() => setPrompt(scenePrompt(state,settings))}>Use current scene</button>
        <button type="button" class="lit-btn" disabled={!!pending || !prompt.trim() || !canEnhance} onClick={() => run('enhance_prompt',prompt)}>Enhance</button>
      </div>
      <div class="lit-hint">Manual prompt enhancement is optional and receives text only, never the reference image.</div>
      {!studio ? <div role="status" class="lit-hint">Waiting for this chat’s reference status before generating.</div>
        : reference ? <Banner>
          Generate sends the confirmed asset <strong>{reference.label}</strong> ({reference.id}) to the bound destination:
          {studio.profile && <Destination profile={studio.profile} />}
          {bound?.referenceSupport == null && <div>Generation is blocked until the profile supports this reference or you clear it.</div>}
          <div>Generate uses the bound profile defaults. Manual model, size, quality, style and count settings do not override them. Changing the manual image connection cannot redirect this asset.</div>
        </Banner> : <div class="lit-hint">Generate uses your manual image settings. Li-Tracker attaches no reference. A custom workflow can still use its own inputs.</div>}
      <button type="button" class="lit-btn primary" disabled={!!pending || !prompt.trim() || !canGenerate}
        onClick={() => {select(undefined); run('generate_image',prompt)}}>Generate</button>
      {pending && <div class="lit-hint" role="status">{pending === 'generate_image' ? 'Generating image…' : 'Enhancing prompt…'}</div>}
    </article>
    {latest && <article class="lit-card lit-col">
      <h2 class="lit-card-title">{selected === latest.id ? 'Selected image' : gallery.length ? 'Latest manual image' : 'Latest automatic image'}</h2>
      {broken === latest.url ? <Banner tone="warn">This image could not be loaded.</Banner> : <div class="lit-img-preview">
        <img src={latest.url} alt={latest.prompt || 'Generated scene illustration'} onError={() => setBroken(latest.url)} /></div>}
    </article>}
    {studio && <IllustrationControls key={state.chatId} scenePreview={scenePrompt(state,settings)} chatId={state.chatId} studio={studio} options={options} send={send} />}
    <article class="lit-card"><h2 class="lit-card-title">Manual image settings</h2>
      <ImageControls value={settings.imageGen} options={options} set={imageGen => save({imageGen})} />
    </article>
    {images.length ? <article class="lit-card lit-col"><h2 class="lit-card-title">Recent images</h2>
      <div class="lit-gallery">{images.map((item,i) => <button type="button" key={item.id} aria-label={`Show recent image ${i+1}`}
        aria-pressed={latest?.id === item.id} onClick={() => select(item.id)}><img src={item.url} alt="" loading="lazy" /></button>)}</div>
    </article> : <Empty title="No images yet" hint="Your recent images for this chat will appear here." />}
  </>
}
