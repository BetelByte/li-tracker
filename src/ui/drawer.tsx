import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Overview } from './overview'
import type { PulseMessage } from './scene-pulse'
import { CorrectionEditor } from './correction-editor'
import type { CorrectionResult } from '../shared'
import { JournalTabs, journalTabs, type Tab } from './journal-tabs'
import { ScanStrip } from './scan-strip'
import type { PreviewControl, PreviewView } from './scan-preview'
import { canRetry, type ScanIntent } from './scan-status'
import { emptyState, type FrontendMessage, type OptionsPayload, type ScanStatus, type Settings, type TrackerState } from '../shared'
import { Images, scenePrompt } from './images'
import type { PromptOrigin } from './prompt-drafts'
import { Gallery } from './gallery'
import type { IllustrationView } from '../illustrations'
import { ago, Empty, Toggle } from './primitives'
import { Banner, SettingsView, type Save } from './settings'
import { SceneView, Bonds, Secrets, Stats, Npcs, Plots, Motives, Ledger, Cyoa } from './story'

export interface Model {
  chatId: string | null; state: TrackerState | null; settings: Settings; permissions: Record<string,boolean>; hasUser?: boolean; waitingForFirstMessage?:boolean
  scenePulse?: PulseMessage; scanPending?: ScanIntent; scanNote?: string
  correctionResult?: CorrectionResult; writerBrief?: string; studio?: IllustrationView; studioError?:string; options?: OptionsPayload; scan?: ScanStatus; error?: string; saving: string; prompt?: string; pending?: string; imageError?: string
}
// Call after host activation. If the root is not mounted yet, Overview is its initial view.
export function showJournalOverview(root: HTMLElement) {
  root.querySelector<HTMLButtonElement>('#lit-tab-Overview')?.click()
}
const Compass = () => <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="m13.5 6.5-2 5-5 2 2-5z" stroke-linejoin="round"/></svg>
export function Drawer({ pulseAvailable, pulseVisit, preview, previewAllowed, controlPreview, launcher, ctx, model:m, save, send, action, setPrompt, runImage }: {pulseAvailable:boolean; pulseVisit:number; preview?:PreviewView; previewAllowed?:boolean; controlPreview?:PreviewControl; launcher:{enabled:boolean;setEnabled:(enabled:boolean)=>void;resetPosition?:()=>void}; ctx:SpindleFrontendContext; model:Model; save:Save; send:(m:FrontendMessage)=>boolean; action:(m:FrontendMessage)=>void; setPrompt:(s:string,origin?:PromptOrigin)=>void; runImage:(type:'enhance_prompt'|'generate_image',prompt:string)=>void}) {
  const tabs = journalTabs(m.settings)
  const [selected, pick] = useState<Tab>('Overview')
  const [overviewVisit, newVisit] = useState(0)
  const tab = tabs.includes(selected) ? selected : 'Overview'
  const strip = useRef<HTMLDivElement>(null), body = useRef<HTMLElement>(null)
  const swipe = useRef<{id:number; x:number; y:number}|null>(null)
  const choose = (name:Tab) => {
    pick(name)
    strip.current?.querySelector<HTMLButtonElement>('#lit-tab-'+name)?.focus({preventScroll:true})
    if (name==='Overview') {
      newVisit(v=>v+1) // Close any revealed spoiler when opening the journal again.
      if (strip.current) strip.current.scrollLeft=0
    }
    if (body.current) body.current.scrollTop=0
  }
  useLayoutEffect(()=>{if (selected!==tab) choose(tab)},[selected,tab])
  const state = m.state ?? emptyState(m.chatId ?? '')
  const ready = m.hasUser === true
  const missing = Object.entries(m.permissions).filter(([,ok]) => !ok).map(([name]) => name)
  const waiting = m.hasUser === undefined
  const scan = m.scan
  const expanded = scan && (scan.running || preview?.complete || canRetry(scan) || scan.outcome === 'superseded')
  const err = m.error || scan?.lastError || ((!scan?.outcome && !scan?.running) ? state.scan.error : null)
  const tone = err ? 'err' : state.updatedAt && m.settings.enabled ? 'ok' : 'idle'
  const status = m.waitingForFirstMessage ? 'Waiting for your first message' : err ? 'Error' : waiting ? 'Connecting' : !m.settings.enabled ? 'Paused' : state.updatedAt ? `Updated ${ago(state.updatedAt)}` : 'Idle'
  const scanReady = !!m.chatId && ready && !m.waitingForFirstMessage && m.settings.enabled && Object.values(m.settings.trackers).some(Boolean) && !!m.permissions.chats
  const views = {
    Overview: () => <Overview key={overviewVisit} state={state} settings={m.settings} open={choose} pulse={pulseAvailable && m.chatId && m.settings.scenePulseMode !== 'off' ? {chatId:m.chatId,mode:m.settings.scenePulseMode,message:m.scenePulse,send,visit:pulseVisit} : undefined}/>,
    Scene: () => <SceneView state={state} settings={m.settings} />, Bonds: () => <Bonds state={state} />, Secrets: () => <Secrets state={state} settings={m.settings} />,
    Stats: () => <Stats state={state} settings={m.settings} />, NPCs: () => <Npcs state={state} />, Plots: () => <Plots state={state} settings={m.settings} />,
    Motives: () => <Motives state={state} />, Ledger: () => <Ledger state={state} settings={m.settings} />, CYOA: () => <Cyoa state={state} settings={m.settings} send={send} />,
    Images: () => <Images send={send} studio={m.studio} state={state} settings={m.settings} options={m.options} save={save} prompt={m.prompt ?? scenePrompt(state,m.settings)} setPrompt={setPrompt} pending={m.pending} error={m.imageError} run={runImage} canEnhance={m.permissions.generation !== false} />,
    Gallery: () => <Gallery images={m.studio?.gallery} error={m.studioError} />,
    Settings: () => <><div class="lit-card"><Toggle label="Floating journal button" hint="Show in chats on this device. You can also use Extras → Open Li-Tracker journal." value={launcher.enabled} set={launcher.setEnabled} />{launcher.resetPosition && <button type="button" class="lit-btn sm" onClick={launcher.resetPosition}>Reset compass position</button>}</div><SettingsView ctx={ctx} s={m.settings} brief={m.writerBrief ?? ''} options={m.options} save={save} action={action} canScan={scanReady && !scan?.running && !m.scanPending} canReset={!!m.chatId && ready && !scan?.running && !m.scanPending} saving={m.saving} /></>,
  }
  return <div class="lit-scope lit-panel"><header class="lit-header"><div class="lit-title-row"><span class="lit-logo"><Compass /></span><div class="lit-grow"><h1 class="lit-title">Li-Tracker</h1><p class="lit-subtitle">Story field journal</p></div>{!expanded && <span role="status" class={`lit-pill ${tone}`}><i class="lit-dot" />{status}</span>}<Toggle compact disabled={!ready} label="Enable Li-Tracker" value={m.settings.enabled} set={enabled => save({enabled})} /></div>
    {expanded && scan && <ScanStrip scan={scan} preview={preview} previewAllowed={previewAllowed} controlPreview={controlPreview} pending={m.scanPending} note={m.scanNote} ready={scanReady} refresh={()=>send({type:'get_state',chatId:scan.chatId})}
      act={(intent,s)=>{if (s.jobId) action(intent==='stop' ? {type:'stop_scan',chatId:s.chatId,jobId:s.jobId} : {type:'rescan',chatId:s.chatId,retryJobId:s.jobId})}} />}
    <JournalTabs names={tabs} tab={tab} choose={choose} strip={strip}/></header>
    <main ref={body} class="lit-body" id="lit-drawer-page" role="tabpanel" aria-labelledby={'lit-tab-'+tab} tabIndex={0} key={tab}
      onPointerDown={e=>{
        // Leave text selection, form controls and native vertical scrolling alone.
        if (e.pointerType === 'mouse' || !e.isPrimary || (e.target as Element).closest('button,input,textarea,select,summary,a,form,[contenteditable]')) {swipe.current=null; return}
        swipe.current={id:e.pointerId,x:e.clientX,y:e.clientY}
      }} onPointerCancel={()=>{swipe.current=null}} onPointerUp={e=>{
        const start=swipe.current; swipe.current=null
        if (!start || start.id!==e.pointerId) return
        const dx=e.clientX-start.x, dy=e.clientY-start.y
        if (Math.abs(dx)<64 || Math.abs(dx)<2*Math.abs(dy)) return
        const dest=tabs[tabs.indexOf(tab)+(dx<0?1:-1)]
        if (dest) choose(dest)
      }}><div class="lit-body-inner">
      {waiting ? <div class="lit-col" aria-label="Loading tracker" aria-busy="true"><div class="lit-skel" style={{minHeight:220}} /><div class="lit-skel" /></div> : !ready ? <Banner>Waiting for your session… Open a chat to connect.</Banner> : null}
      {err && <Banner tone="danger">{err}</Banner>}
      {ready && !!missing.length && <Banner tone="warn"><b>Some features need permission.</b><div class="lit-perm-list">{missing.map(name => <code class="lit-perm" key={name}>{name}</code>)}</div><button type="button" class="lit-btn sm" onClick={() => ctx.events.emit('open-settings',{view:'extensions'})}>Open Extensions panel</button></Banner>}
      {ready && (tab === 'Settings' || m.chatId ? <div class="lit-col" key={m.chatId ?? 'no-chat'}>
        {m.permissions.chats && m.state?.chatId === m.chatId && m.state && <CorrectionEditor tab={tab} state={m.state} settings={m.settings} send={send} result={m.correctionResult} />}
        {views[tab]()}
      </div> : <Empty title="No chat open" hint="Open a chat to see its story journal." />)}
    </div></main></div>
}
