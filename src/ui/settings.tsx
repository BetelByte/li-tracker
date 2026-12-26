import type { ComponentChildren } from 'preact'
import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { FrontendMessage, ImageGenSettings, OptionsPayload, Settings, TrackerToggles } from '../shared'
import { SCAN_TIMEOUT_SECONDS } from '../shared'
import { NumberField, Range, Section, Seg, Select, Text, Toggle } from './primitives'

export type Save = (patch: Partial<Settings>) => void
const labels: Record<keyof TrackerToggles, string> = {scene:'Scene', weather:'Weather', outfits:'Outfits', relationships:'Relationships', secrets:'Secrets', stats:'Character stats', personaStats:'Persona stats', npcs:'NPCs', plots:'Plots', motives:'Motives', ledger:'Ledger'}
const choices = (list: string[]): Array<[string,string]> => list.map(n => [n,n])
export function ImageControls({ value: s, options, set }: {value: ImageGenSettings; options?: OptionsPayload; set: (v: ImageGenSettings) => void}) {
  const patch = (part: Partial<ImageGenSettings>) => set({...s,...part})
  const connections = options?.imageConnections ?? []
  const models = s.connectionId ? connections.find(c => c.id === s.connectionId)?.models ?? [] : [...new Set(connections.flatMap(c => c.models))]
  return <><div class="lit-img-controls"><Select label="Image connection" value={s.connectionId ?? ''} set={v => patch({connectionId:v || null,model:''})} options={ [['','Default connection'], ...connections.map(c => [c.id,c.label] as [string,string])] } /><Select label="Image model suggestion" value={s.model} set={model => patch({model})} options={ [['','Connection default'],...choices([...new Set([...models,...(s.model ? [s.model] : [])])])] } /><Text label="Image model override ID" value={s.model} set={model => patch({model})} /><Select label="Size" value={s.size} set={size => patch({size})} options={choices(['1024x1024','1024x1536','1536x1024','1024x1792','1792x1024','512x512'])} /><Select label="Quality" value={s.quality} set={quality => patch({quality})} options={choices(['','standard','hd','auto','low','medium','high'])} /><Select label="Style" value={s.style} set={style => patch({style})} options={ [['','Provider default'],...choices(['vivid','natural'])] } /><NumberField label="Requested count" min={1} max={4} value={s.count} set={count => patch({count})} /></div>
    <div class="lit-hint">Lumiverse 1.3’s OpenAI adapter always requests 1 image, regardless of the count here. For GPT Image quality, choose auto, low, medium, or high. For known OpenAI models, incompatible quality and size selections use the model default for that request.</div>
    <Toggle label="Enhance prompt on generate" value={s.enhancePrompt} set={enhancePrompt => patch({enhancePrompt})} /></>
}
function Model({ctx, s, save}: {ctx: SpindleFrontendContext; s: Settings; save: Save}) {
  const root = useRef<HTMLDivElement>(null)
  const handle = useRef<ReturnType<typeof ctx.components.mountModelCombobox> | undefined>(undefined)
  const currentSave = useRef(save)
  currentSave.current = save
  useLayoutEffect(() => {
    if (!root.current || !ctx.components?.mountModelCombobox) return
    try { handle.current = ctx.components.mountModelCombobox(root.current, { value: s.model, connection:{kind:'llm', id: s.connectionId ?? undefined}, onChange: model => currentSave.current({model}) }); return () => {handle.current?.destroy(); handle.current = undefined} } catch { /* Text override stays available. */ }
  }, [ctx, s.connectionId])
  useLayoutEffect(() => {if (handle.current?.getValue() !== s.model) handle.current?.update({value:s.model})}, [s.model])
  return <><div class="lit-field" ref={root} /><Text label="Model override ID" hint="Leave blank to use the model from the connection." value={s.model} set={model => save({model})} />
    <div class="lit-hint">
      <h4>Sluushi’s tracker model picks</h4>
      <p>The tracker sends its own extraction prompt, not the RP preset’s jailbreak. Sluushi favors fast scans and models less likely to refuse to summarize mature fictional scenes.</p>
      <ul>
        <li><strong>GLM 5.3 Flash — Recommended</strong></li>
        <li>DeepSeek V4.1 Flash</li>
        <li>Any abliterated model (a category, not a model ID)</li>
      </ul>
      <p>These picks are optional. Choose a scan connection and model manually. Your RP model stays unchanged.</p>
    </div></>
}
export function SettingsView({ ctx, s, brief, options, save, action, canScan, canReset, saving }: {ctx: SpindleFrontendContext; s: Settings; brief: string; options?: OptionsPayload; save: Save; action: (message: FrontendMessage) => void; canScan: boolean; canReset: boolean; saving: string}) {
  const cyoa = (p: Partial<Settings['cyoa']>) => save({cyoa:{...s.cyoa,...p}})
  return <><div class="lit-row between"><h2 class="lit-section-title lit-grow">Preferences</h2><span class={`lit-save-pill ${saving === 'Saved' ? 'saved' : 'saving'}`} role="status">{saving}</span></div>
    <Section title="Scanning" glyph="⌖"><Toggle label="Enable tracking" value={s.enabled} set={enabled => save({enabled})} /><Select label="Scan connection" value={s.connectionId ?? ''} set={v => save({connectionId:v || null,model:''})} options={ [['','Active connection'], ...(options?.connections ?? []).map(c => [c.id,c.label] as [string,string])] } /><Model ctx={ctx} s={s} save={save} />
      <NumberField label="Model response timeout (seconds)" min={SCAN_TIMEOUT_SECONDS.min} max={SCAN_TIMEOUT_SECONDS.max} value={s.scanTimeoutSeconds} set={scanTimeoutSeconds => save({scanTimeoutSeconds})} />
      <p class="lit-hint">{SCAN_TIMEOUT_SECONDS.min}–{SCAN_TIMEOUT_SECONDS.max} seconds; default {SCAN_TIMEOUT_SECONDS.default}. Each tracker request has this much time to finish. Streamed tokens do not restart the timer. The whole scan has twice this limit. Changes apply to the next scan or retry, not RP replies or images. The host or provider can stop a request sooner.</p>
      <Seg label="Scan mode" value={s.scanMode} set={scanMode => save({scanMode})} options={[['sidecar','Sidecar'],['harvest','Harvest'],['both','Both']]} /><Range label="Recent messages" min={1} max={100} value={s.scanDepth} set={scanDepth => save({scanDepth})} /><NumberField label="Scan every N replies" min={1} max={100} value={s.scanEvery} set={scanEvery => save({scanEvery})} /><Toggle label="Scan on edit" value={s.scanOnEdit} set={scanOnEdit => save({scanOnEdit})} /><NumberField label="Full rescan every N scans (0 = never)" min={0} max={1000} value={s.fullRescanEvery} set={fullRescanEvery => save({fullRescanEvery})} /><NumberField label="Context token budget" min={256} max={200000} value={s.tokenBudget} set={tokenBudget => save({tokenBudget})} /><Toggle label="Debug logging" value={s.debug} set={debug => save({debug})} /></Section>
    <Section title="Trackers" glyph="▦"><div class="lit-toggle-grid">{(Object.keys(labels) as Array<keyof TrackerToggles>).map(k => <button type="button" key={k} class="lit-toggle-tile" data-on={s.trackers[k]} aria-pressed={s.trackers[k]} onClick={() => save({trackers:{...s.trackers,[k]:!s.trackers[k]}})}><span class="lit-dot" />{labels[k]}</button>)}</div></Section>
    <Section title="Scene Pulse" glyph="≈"><Seg label="Scene Pulse mode" value={s.scenePulseMode} set={scenePulseMode => save({scenePulseMode})} options={ [['off','Off'],['observe','Observe'],['nudge','Nudge']] } />
      <p class="lit-hint">Off stops the check. Observe only shows the pattern in Overview. Nudge also adds one short writer direction when recent turns repeat. Keep this pace pauses nudges in this chat. Nudge next reply requests one without sending a message. Delivery requires auto-injection and interceptor access.</p></Section>
    <Section title="Secrets" glyph="◈"><Toggle label="Spoiler guard" hint="Hide unrevealed secrets and plots until you choose to reveal them." value={s.spoilerGuard} set={spoilerGuard => save({spoilerGuard})} /></Section>
    <Section title="CYOA" glyph="⑂"><Toggle label="Enable choice cards" value={s.cyoa.enabled} set={enabled => cyoa({enabled})} /><Seg label="Choice style" value={s.cyoa.style} set={style => cyoa({style})} options={[['single','Single'],['multi','Multi-pick']]} /><Range label="Single-card choice count" min={2} max={4} value={s.cyoa.count} set={count => cyoa({count})} /><Seg label="Flavor" value={s.cyoa.flavor} set={flavor => cyoa({flavor})} options={[['generic','Generic'],['rpg','RPG'],['dating','Dating'],['vn','VN']]} /><Toggle label="Crossroads cards" value={s.cyoa.major} set={major => cyoa({major})} /></Section>
    <Section title="Injection" glyph="↳">
      <Seg label="Reply context" value={s.promptOutput} set={promptOutput => save({promptOutput})} options={[['full','Full journal'],['brief','Writer Brief']]} />
      <p class="lit-hint">Full journal can send private facts. Writer Brief sends only selected facts from this chat. The journal and scans do not change.</p>
      <details class="lit-field"><summary>Preview Writer Brief</summary><p class="lit-brief-preview">{brief || 'No eligible facts in this chat.'}</p></details>
      <p class="lit-hint"><code>{'{{li_tracker}}'}</code> uses the selected format. <code>{'{{li_brief}}'}</code> always uses the brief. Place only one. For brief-only auto-injection, select Writer Brief. In Brief mode, detail and JSON macros return no text. With auto-injection off, a preset with no block macro (including v5 compact) gets no tracker facts. CYOA remains separate.</p>
      <Toggle label="Auto-inject tracker state" value={s.autoInject} set={autoInject => save({autoInject})} /><NumberField label="Injection depth (0 = before history)" min={0} max={100} value={s.injectDepth} set={injectDepth => save({injectDepth})} /></Section>
    <Section title="Weather widget" glyph="☂"><Toggle label="Show floating weather" hint="Requires the ui_panels permission." value={s.weatherWidget} set={weatherWidget => save({weatherWidget})} /></Section>
    <Section title="Image generation" glyph="▧"><ImageControls value={s.imageGen} options={options} set={imageGen => save({imageGen})} /></Section>
    <Section title="Danger zone" glyph="△" danger><div class="lit-row wrap"><button type="button" class="lit-btn" disabled={!canScan} onClick={() => action({type:'rescan',full:false})}>Rescan recent messages</button><button type="button" class="lit-btn warn" disabled={!canScan} onClick={() => action({type:'rescan',full:true})}>Full rescan</button><button type="button" class="lit-btn danger" disabled={!canReset} onClick={() => action({type:'reset_state'})}>Reset state</button></div></Section>
  </>
}
export function Banner({ children, tone = 'info' }: {children: ComponentChildren; tone?: string}) {
  return <div class={`lit-banner ${tone}`} role={tone === 'danger' ? 'alert' : undefined}><span aria-hidden="true">{tone === 'info' ? 'ⓘ' : '△'}</span><div class="lit-grow">{children}</div></div>
}
