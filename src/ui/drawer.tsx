import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { useState } from 'preact/hooks'
import { emptyState, type FrontendMessage, type OptionsPayload, type ScanStatus, type Settings, type TrackerState } from '../shared'
import { Images, scenePrompt, type GalleryImage } from './images'
import type { IllustrationView } from '../illustrations'
import { ago, Empty, Toggle } from './primitives'
import { Banner, SettingsView, type Save } from './settings'
import { SceneView, Bonds, Secrets, Stats, Npcs, Plots, Motives, Ledger, Cyoa } from './story'

export interface Model {
  chatId: string | null; state: TrackerState | null; settings: Settings; permissions: Record<string,boolean>; hasUser?: boolean
  studio?: IllustrationView; options?: OptionsPayload; scan?: ScanStatus; error?: string; saving: string; gallery: GalleryImage[]; prompt?: string; pending?: string; imageError?: string
}
const tabs = ['Scene','Bonds','Secrets','Stats','NPCs','Plots','Motives','Ledger','CYOA','Images','Settings'] as const
const phases = {idle:'Starting',reading:'Reading',harvesting:'Harvesting',querying:'Querying',merging:'Merging',saving:'Saving'}
const Compass = () => <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="m13.5 6.5-2 5-5 2 2-5z" stroke-linejoin="round"/></svg>
export function Drawer({ launcher, ctx, model:m, save, send, action, setPrompt, runImage }: {launcher:{enabled:boolean;setEnabled:(enabled:boolean)=>void}; ctx:SpindleFrontendContext; model:Model; save:Save; send:(m:FrontendMessage)=>boolean; action:(m:FrontendMessage)=>void; setPrompt:(s:string)=>void; runImage:(type:'enhance_prompt'|'generate_image',prompt:string)=>void}) {
  const [tab, pick] = useState<typeof tabs[number]>('Scene')
  const state = m.state ?? emptyState(m.chatId ?? '')
  const ready = m.hasUser === true
  const missing = Object.entries(m.permissions).filter(([,ok]) => !ok).map(([name]) => name)
  const waiting = m.hasUser === undefined
  const err = m.error || m.scan?.lastError || state.scan.error
  const tone = m.scan?.running ? 'busy pulse' : err ? 'err' : state.updatedAt && m.settings.enabled ? 'ok' : 'idle'
  const status = m.scan?.running ? `Scanning · ${phases[m.scan.phase]}` : err ? 'Error' : waiting ? 'Connecting' : !m.settings.enabled ? 'Paused' : state.updatedAt ? `Updated ${ago(state.updatedAt)}` : 'Idle'
  const views = {
    Scene: () => <SceneView state={state} />, Bonds: () => <Bonds state={state} send={send} />, Secrets: () => <Secrets state={state} settings={m.settings} />,
    Stats: () => <Stats state={state} />, NPCs: () => <Npcs state={state} />, Plots: () => <Plots state={state} settings={m.settings} />,
    Motives: () => <Motives state={state} />, Ledger: () => <Ledger state={state} />, CYOA: () => <Cyoa state={state} settings={m.settings} send={send} />,
    Images: () => <Images send={send} studio={m.studio} state={state} settings={m.settings} options={m.options} save={save} prompt={m.prompt ?? scenePrompt(state,m.settings)} setPrompt={setPrompt} gallery={m.gallery} pending={m.pending} error={m.imageError} run={runImage} canEnhance={m.permissions.generation !== false} />,
    Settings: () => <><div class="lit-card"><Toggle label="Floating journal button" hint="Show in mobile chats on this device. You can also use Extras → Open Li-Tracker journal." value={launcher.enabled} set={launcher.setEnabled} /></div><SettingsView ctx={ctx} s={m.settings} options={m.options} save={save} action={action} canScan={!!m.chatId && ready && !m.scan?.running} canReset={!!m.chatId && ready && !m.scan?.running} saving={m.saving} /></>,
  }
  return <div class="lit-scope lit-panel"><header class="lit-header"><div class="lit-title-row"><span class="lit-logo"><Compass /></span><div class="lit-grow"><h1 class="lit-title">Li-Tracker</h1><p class="lit-subtitle">Story field journal</p></div><span role="status" class={`lit-pill ${tone}`}><i class="lit-dot" />{status}</span><Toggle compact disabled={!ready} label="Enable Li-Tracker" value={m.settings.enabled} set={enabled => save({enabled})} /></div>
    <label class="lit-section-picker"><span>Journal section</span><select aria-label="Journal section" class="lit-select" value={tab} onChange={e => pick(e.currentTarget.value as typeof tab)}>{tabs.map(name => <option key={name}>{name}</option>)}</select></label>
    <nav class="lit-tabs" role="tablist" aria-label="Story journal">{tabs.map((name,i) => <button key={name} type="button" role="tab" id={`lit-tab-${name}`} aria-selected={tab === name} aria-controls="lit-drawer-page" tabIndex={tab === name ? 0 : -1} class="lit-tab" onClick={e => {pick(name); e.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'})}} onKeyDown={e => {
      const next = e.key === 'ArrowRight' ? (i+1)%tabs.length : e.key === 'ArrowLeft' ? (i+tabs.length-1)%tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length-1 : -1
      if (next < 0) return
      e.preventDefault(); const target = e.currentTarget.parentElement?.children[next] as HTMLElement | undefined; pick(tabs[next]); target?.focus(); target?.scrollIntoView({block:'nearest',inline:'nearest'})
    }}>{name}</button>)}</nav></header>
    <main class="lit-body" id="lit-drawer-page" role="tabpanel" aria-label={`${tab} journal section`} tabIndex={0} key={tab}><div class="lit-body-inner">
      {waiting ? <div class="lit-col" aria-label="Loading tracker" aria-busy="true"><div class="lit-skel" style={{minHeight:220}} /><div class="lit-skel" /></div> : !ready ? <Banner>Waiting for your session… Open a chat to connect.</Banner> : null}
      {err && <Banner tone="danger">{err}</Banner>}
      {ready && !!missing.length && <Banner tone="warn"><b>Some features need permission.</b><div class="lit-perm-list">{missing.map(name => <code class="lit-perm" key={name}>{name}</code>)}</div><button type="button" class="lit-btn sm" onClick={() => ctx.events.emit('open-settings',{view:'extensions'})}>Open Extensions panel</button></Banner>}
      {ready && (tab === 'Settings' || m.chatId ? <div class="lit-col" key={m.chatId ?? 'no-chat'}>{views[tab]()}</div> : <Empty title="No chat open" hint="Open a chat to see its story journal." />)}
    </div></main></div>
}
