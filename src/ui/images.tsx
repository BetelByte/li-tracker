import type { PromptOrigin } from './prompt-drafts'
import { scenePrompt, type IllustrationView } from '../illustrations'
import type { FrontendMessage, OptionsPayload, Settings, TrackerState } from '../shared'
import { boundConnection, Destination, IllustrationControls } from './illustration-controls'
import { Text } from './primitives'
import { Banner, ImageControls, type Save } from './settings'

export { scenePrompt }

interface ImagesProps {
  state: TrackerState; settings: Settings; options?: OptionsPayload; save: Save
  prompt: string; setPrompt: (s: string, origin?:PromptOrigin) => void; pending?: string; error?: string
  run: (type: 'enhance_prompt'|'generate_image', prompt: string) => void; canEnhance: boolean
  send: (m: FrontendMessage) => boolean; studio?: IllustrationView
}

export function Images({ state, settings, options, save, prompt, setPrompt, pending, error, run, canEnhance, send, studio }: ImagesProps) {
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
        <button type="button" class="lit-btn ghost" onClick={() => setPrompt(scenePrompt(state,settings),'derived')}>Use current scene</button>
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
        onClick={() => run('generate_image',prompt)}>Generate</button>
      {pending && <div class="lit-hint" role="status">{pending === 'generate_image' ? 'Generating image…' : 'Enhancing prompt…'}</div>}
    </article>
    {studio && <IllustrationControls key={state.chatId} scenePreview={scenePrompt(state,settings)} chatId={state.chatId} studio={studio} options={options} send={send} />}
    <article class="lit-card"><h2 class="lit-card-title">Manual image settings</h2>
      <ImageControls value={settings.imageGen} options={options} set={imageGen => save({imageGen})} />
    </article>
  </>
}
