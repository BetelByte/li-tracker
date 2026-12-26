import { useState } from 'preact/hooks'
import { AUTO_CAP, type ImageProfileBinding, type IllustrationView } from '../illustrations'
import type { FrontendMessage, ImageConnectionOption, OptionsPayload } from '../shared'
import { Select } from './primitives'
import { Banner } from './settings'

type Control = Extract<FrontendMessage, {type: 'illustration_control'}>
type Command = Omit<Control, 'type' | 'chatId'>

function hasBinding(connection: ImageConnectionOption): connection is ImageConnectionOption & {binding: ImageProfileBinding} {
  return connection.binding != null
}

function ReferenceSupport({connection}: {connection: ImageConnectionOption}) {
  return <div class="lit-hint">{connection.referenceSupport != null
    ? `Image Studio sends the selected asset as ${connection.referenceSupport}. The endpoint and model must accept this input.`
    : connection.binding?.provider === 'custom_openai'
      ? 'The Lumiverse 1.3.0 Custom OpenAI-compatible adapter uses /images/generations. Image Studio cannot attach a reference through this adapter.'
      : 'Image Studio sends only text prompts to this profile. It does not attach a reference.'}</div>
}

export function boundConnection(options: OptionsPayload | undefined, profile: ImageProfileBinding | null) {
  return profile && options?.imageConnections.find(({binding}) =>
    binding?.id === profile.id && binding.revision === profile.revision)
}

export function Destination({profile}: {profile: ImageProfileBinding}) {
  return <div class="lit-hint" style={{overflowWrap:'anywhere'}}>
    Profile: <strong>{profile.label}</strong> · Provider: {profile.provider} · Model: {profile.model} · Origin: {profile.origin}
  </div>
}

function bindingKey(profile: ImageProfileBinding) {
  return JSON.stringify([profile.id, profile.revision])
}

function ReferenceControls({studio, selectReference, loadChoices, supported}: {
  studio: IllustrationView; selectReference: (id: string) => void; loadChoices: () => void; supported: boolean
}) {
  const [assetId, setAssetId] = useState('')
  const choices = studio.choices ?? []
  const candidate = choices.find(asset => asset.id === assetId)
  return <div class="lit-col">
    <div><strong>Reference image</strong><div class="lit-hint">{studio.reference
      ? `Confirmed asset: ${studio.reference.label} (${studio.reference.id})`
      : 'None. Image Studio will not attach a reference.'}</div></div>
    {studio.reference && <button type="button" class="lit-btn" onClick={() => selectReference('')}>Clear reference</button>}
    {supported ? <>
      <button type="button" class="lit-btn" onClick={loadChoices}>{studio.choices ? 'Refresh asset list' : 'List available assets'}</button>
      {choices.length > 0 ? <><Select label="Asset to send" value={candidate?.id ?? ''} set={setAssetId}
        options={[[ '', 'Choose an asset' ], ...choices.map(({id, label}): [string,string] => [id, `${label} (${id})`])]} />
        <div class="lit-hint">Confirm to use this asset for manual and automatic images. Destination:</div>
        {studio.profile && <Destination profile={studio.profile} />}
        <button type="button" class="lit-btn" disabled={!candidate || candidate.id === studio.reference?.id}
          onClick={() => { if (candidate) selectReference(candidate.id) }}>Confirm reference</button></>
        : studio.choices && <div class="lit-hint">No assets available.</div>}
    </> : <div class="lit-hint">To attach an asset, bind an available profile that supports reference images.</div>}
  </div>
}

export function IllustrationControls({chatId, scenePreview, studio, options, send}: {
  chatId: string; scenePreview:string; studio: IllustrationView; options?: OptionsPayload; send: (m: FrontendMessage) => boolean
}) {
  const [profileKey, setProfileKey] = useState('')
  const [failed, setFailed] = useState(false)
  const [intervalDraft, setIntervalDraft] = useState<string>()
  const connections = options?.imageConnections ?? []
  const available = connections.filter(hasBinding)
  const unavailable = connections.filter(c => !hasBinding(c))
  const proposed = available.find(c => bindingKey(c.binding) === profileKey)
  const candidate = proposed?.binding
  const bound = boundConnection(options, studio.profile)
  const supported = bound?.referenceSupport != null
  const interval = intervalDraft ?? String(studio.every)
  const every = Number(interval)
  const command = (fields: Command) => {
    const ok = !!chatId && send({type: 'illustration_control', chatId, ...fields})
    setFailed(!ok)
    return ok
  }
  const target = studio.profile ? {connectionId: studio.profile.id, revision: studio.profile.revision} : {}
  return <article class="lit-card lit-col">
    <div><div class="lit-overline">This chat</div><h2 class="lit-card-title">Automatic scene images</h2></div>
    <div role="status"><strong>{studio.enabled ? 'Enabled' : 'Paused'}</strong> · {studio.used} of {AUTO_CAP} attempts used
      {studio.readiness && <div class="lit-hint">Readiness: {studio.readiness}</div>}
      {studio.last && <div class="lit-hint">Last outcome: {studio.last}</div>}
    </div>
    <div class="lit-col"><strong>Bound destination</strong>
      {studio.profile ? <Destination profile={studio.profile} /> : <div class="lit-hint">No profile bound.</div>}
      {bound && <ReferenceSupport connection={bound} />}
      {studio.profile && options && !bound && <Banner tone="warn">This profile changed or is unavailable. Bind a current profile before sending images.</Banner>}
      <Select label="Profile to bind" value={candidate ? profileKey : ''} set={setProfileKey}
        options={[[ '', 'Choose an image profile' ], ...available.map(({binding}): [string,string] => [bindingKey(binding), binding.label])]} />
      {candidate && proposed && <><Destination profile={candidate} /><ReferenceSupport connection={proposed} /></>}
      {unavailable.length > 0 && <div class="lit-hint"><strong>Unavailable for binding</strong><ul>
        {unavailable.map(c => <li key={c.id}>{c.label}: {c.bindingError || 'No verified destination available.'}</li>)}
      </ul></div>}
      <div class="lit-hint">Binding a new profile pauses automatic images and clears the confirmed reference. Changing the reference or interval also pauses automatic images.</div>
      <button type="button" class="lit-btn" disabled={!candidate || (!!studio.profile && profileKey === bindingKey(studio.profile))}
        onClick={() => { if (candidate) command({action:'bind', connectionId:candidate.id, revision:candidate.revision}) }}>Bind profile</button>
    </div>
    <ReferenceControls key={studio.profile ? bindingKey(studio.profile) : 'unbound'} studio={studio} supported={supported}
      loadChoices={() => command({action:'choices', ...target})} selectReference={imageId => command({action:'reference', ...target, imageId})} />
    <div class="lit-col"><label class="lit-field"><span class="lit-label">Normal replies per request (1–50)</span>
      <input class="lit-input" type="number" min="1" max="50" step="1" value={interval} onInput={e => setIntervalDraft(e.currentTarget.value)} /></label>
      <button type="button" class="lit-btn" disabled={!Number.isSafeInteger(every) || every < 1 || every > 50 || every === studio.every}
        onClick={() => {if (command({action:'interval', every})) setIntervalDraft(undefined)}}>Set interval</button>
    </div>
    <Banner>{studio.profile && <><strong>Automatic request destination</strong><Destination profile={studio.profile} />
      <div>{studio.reference ? `Reference: ${studio.reference.label} (${studio.reference.id})` : 'Reference: none'}</div></>}
      Your provider may charge for each request. At most 1 image request per {studio.every} normal {studio.every === 1 ? 'reply' : 'replies'}. Only a successful, finalized first swipe counts; tracker scans are not required. The cooldown is 5 minutes, with a cap of {AUTO_CAP} attempts. Automatic images do not generate extra text. Pausing cannot cancel a request already in flight.</Banner>
    <details><summary>Preview the allowed scene fields</summary><p class="lit-hint">{scenePreview || 'No scene fields to include.'}</p><small>The automatic prompt combines visible action from the current turn with the allowed scene fields.</small></details>
    <div class="lit-row wrap">{studio.enabled
      ? <button type="button" class="lit-btn" onClick={() => command({action:'pause'})}>Pause automatic images</button>
      : <button type="button" class="lit-btn primary" disabled={!bound || !options?.imageGenAvailable || studio.used >= AUTO_CAP || every !== studio.every || (!!studio.reference && !supported)}
          onClick={() => command({action:'enable', ...target, imageId:studio.reference?.id ?? '', every:studio.every})}>Enable automatic images</button>}
      <button type="button" class="lit-btn" disabled={!studio.used} onClick={() => command({action:'reset'})}>Reset attempts and pause</button>
    </div>
    {failed && <Banner tone="danger">Could not send this change. Check the connection and try again.</Banner>}
  </article>
}
