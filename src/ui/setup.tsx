import { render } from 'preact'
import type { SpindleFrontendContext, SpindleFloatWidgetHandle } from 'lumiverse-spindle-types'
import css from '../styles.css' with { type: 'text' }
import dockCss from './chat-dock.css' with { type: 'text' }
import { mountChatDock } from './chat-dock'
import { DEFAULT_SETTINGS, type BackendMessage, type FrontendMessage, type Settings } from '../shared'
import { Drawer, showJournalOverview, type Model } from './drawer'
import { pulseEnabled } from './scene-pulse'
import { WeatherWidget } from './weather'
import { mountMessages } from './messages'
import { mountLauncher } from './launcher'
import { visualScopeReduced } from '../illustrations'
import { visibleStudio } from './gallery'
import { PromptDrafts } from './prompt-drafts'
import { ScanFeed, canRetry, canStop } from './scan-status'
import { ScanPreview, type PreviewControl } from './scan-preview'
import { mountInlineImages } from './inline-images'
import { mark, readLocal, writeLocal } from './primitives'

export function setup(ctx: SpindleFrontendContext) {
  const tab = ctx.ui.registerDrawerTab({id:'li-tracker',title:'Li-Tracker',shortName:'Li-Track',description:'Story state, relationships, choices and images',keywords:['story','bonds','secrets','cyoa','weather','tracker'],iconSvg:mark})
  tab.root.classList.add('lit-tab-root')
  const removeStyle = ctx.dom.addStyle(css+'\n'+dockCss)
  const dock = mountChatDock(ctx)
  const scans = new ScanFeed()
  let ackTimer: ReturnType<typeof setTimeout> | undefined
  let checkingScan = false
  let activeChat = ctx.getActiveChat().chatId
  const model: Model = {chatId:activeChat,state:null,settings:DEFAULT_SETTINGS,permissions:{},saving:''}
  let disposed = false, queued = false
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let savedTimer: ReturnType<typeof setTimeout> | undefined
  let draft: Partial<Settings> | undefined
  let sent: Partial<Settings> | undefined
  let widget: SpindleFloatWidgetHandle | undefined
  // Keep manual drafts in memory, scoped to this session and chat.
  const prompts = new PromptDrafts()
  let chatsRevoked = false
  const previewPermissions = ['chats','generation','chat_mutation']
  const previewRevoked = new Set<string>()
  let imageJob: {id:string; chat: string; type: string; draftRevision:number} | undefined
  const listeners: Array<() => void> = []
  let pulseVisit = 0
  let confirmedPulseMode:Settings['scenePulseMode'] = 'off'
  function pulseAvailable() {
    const drawer = ctx.ui.events?.getDrawerState?.()
    // A pulse request can overtake a settings write. Wait for the backend to confirm the mode first.
    const savingMode = [draft,sent].some(p=>p?.enabled !== undefined || p?.scenePulseMode !== undefined)
    return !savingMode && model.settings.scenePulseMode === confirmedPulseMode && (!drawer || (drawer.open && drawer.tabId === tab.tabId)) && !!model.chatId &&
      model.chatId === ctx.getActiveChat().chatId && !!model.hasUser && !chatsRevoked && !!model.permissions.chats &&
      !previewRevoked.has('chat_mutation') && !!model.permissions.chat_mutation && pulseEnabled(model.settings)
  }
  const send = (msg: FrontendMessage) => {
    if (disposed) return false
    if (msg.type === 'get_scene_pulse' || msg.type === 'snooze_scene_pulse' || msg.type === 'request_scene_nudge') {
      if (!pulseAvailable() || msg.chatId !== model.chatId || (msg.type !== 'get_scene_pulse' && confirmedPulseMode !== 'nudge')) return false
    }
    if (msg.type === 'get_state' && msg.chatId !== undefined) {
      const drawer = ctx.ui.events?.getDrawerState?.()
      if (msg.chatId!==model.chatId || msg.chatId!==ctx.getActiveChat().chatId || chatsRevoked || !model.hasUser || (drawer && (!drawer.open || drawer.tabId!==tab.tabId))) return false
    }
    if (msg.type === 'get_state' && model.scanPending) checkingScan = true
    if (msg.type === 'correct_record') {
      if (msg.chatId !== model.chatId || msg.chatId !== ctx.getActiveChat().chatId) return false
      flushSave()
    }
    try { ctx.sendToBackend(msg); return true } catch { model.error = 'Could not contact the tracker backend.'; queueRender(); return false }
  }
  const preview = new ScanPreview(send)
  function previewAllowed() {
    const drawer=ctx.ui.events?.getDrawerState?.()
    return !disposed && !!ctx.frontendSessionId && !document.hidden && (!drawer || (drawer.open && drawer.tabId===tab.tabId)) &&
      !!model.hasUser && !!model.chatId && model.chatId===ctx.getActiveChat().chatId && !previewRevoked.size &&
      previewPermissions.every(p=>model.permissions[p]) && !model.waitingForFirstMessage &&
      model.settings.enabled && model.settings.scanMode!=='harvest' && Object.values(model.settings.trackers).some(Boolean)
  }
  const controlPreview:PreviewControl = (intent,scan,watchId) => {
    if (scan.chatId!==model.scan?.chatId || scan.jobId!==model.scan.jobId || scan.runtimeId!==model.scan.runtimeId || preview.view?.watchId!==watchId) return
    if (intent==='close') preview.close()
    else {
      if (!previewAllowed() || model.scanPending || !model.scan.running || (intent==='reconnect' && !preview.view)) return
      if (intent==='reconnect') preview.close()
      preview.open(model.scan)
    }
    queueRender()
  }
  const inlineImages = mountInlineImages(ctx, () => ({chatId:model.chatId,images:model.hasUser ? model.studio?.gallery : undefined}))
  const messages = mountMessages(ctx, () => ({chatId: model.chatId, settings:model.settings, staged:model.state?.cyoa.staged ?? [],canSend:!!model.hasUser && model.permissions.generation !== false && !!ctx.composer && (ctx.host?.capabilities['composer-v1'] ?? 0) >= 1}), send, dock?.choices, inlineImages.attach)
  const launcher = mountLauncher(ctx, tab, queueRender, dock?.compass, () => showJournalOverview(tab.root))
  let refreshSurfaces=false
  function queueRender() { refreshSurfaces=true; queueDrawer() }
  function queueDrawer() {
    if (queued || disposed) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (disposed) return
      const allowed=previewAllowed()
      if (!allowed) preview.close()
      render(<Drawer pulseAvailable={pulseAvailable()} pulseVisit={pulseVisit} preview={preview.view} previewAllowed={allowed} controlPreview={controlPreview} launcher={launcher} ctx={ctx} model={model} save={save} send={send} action={action} setPrompt={(p,origin) => {if (model.chatId) prompts.set(model.chatId,p,origin);model.prompt=p;queueRender()}} runImage={runImage} />,tab.root)
      if (refreshSurfaces) { refreshSurfaces=false; renderWeather(); messages.refresh() }
    })
  }
  function setSettings(next: Settings) {
    // Drafts can contain copied scene fields or an enhancement based on them.
    if (visualScopeReduced(model.settings,next)) {
      prompts.reduceScope(); model.prompt=prompts.get(model.chatId)
      if (imageJob?.type === 'enhance_prompt') { imageJob=undefined; model.pending=undefined }
    }
    if (!next.enabled || next.scanMode!==model.settings.scanMode || next.spoilerGuard!==model.settings.spoilerGuard || Object.keys(model.settings.trackers).some(key=>model.settings.trackers[key as keyof Settings['trackers']]!==next.trackers[key as keyof Settings['trackers']])) preview.close()
    if (!pulseEnabled(next) || model.settings.scenePulseMode !== next.scenePulseMode) model.scenePulse=undefined
    model.settings=next
  }
  function save(patch: Partial<Settings>) {
    // The preview comes from the same cached snapshot as the macro. Hide it until
    // the backend applies a change that can remove projected facts.
    if (patch.enabled !== undefined || patch.trackers || patch.cyoa) model.writerBrief=undefined
    setSettings({...model.settings,...patch}); draft = {...draft,...patch}; model.saving = 'Saving…'
    if (patch.weatherWidget !== undefined) writeLocal('weather-open',patch.weatherWidget)
    queueRender(); clearTimeout(saveTimer); clearTimeout(savedTimer)
    saveTimer = setTimeout(flushSave,350)
  }
  function flushSave() {
    clearTimeout(saveTimer)
    if (!draft) return
    const patch = draft; draft = undefined; sent = {...sent,...patch}
    if (!send({type:'save_settings',settings:patch})) {sent=undefined; model.saving='Not saved'; queueRender()}
  }
  function clearScanCommand() {
    clearTimeout(ackTimer); checkingScan = false; model.scanPending = undefined; model.scanNote = undefined
  }
  function updateScan(status: Model['scan'] | null, snapshot: boolean) {
    if (status && (status.chatId !== model.chatId || status.chatId !== ctx.getActiveChat().chatId)) return
    const old = model.scan, result = scans.update(status,snapshot)
    if (result === 'refresh') send({type:'get_state'})
    if (result !== 'accepted') return
    model.scan = scans.current
    preview.status(model.scan)
    if (old?.runtimeId !== status?.runtimeId || old?.jobId !== status?.jobId || old?.running !== status?.running || status?.phase === 'saving') clearScanCommand()
    else if (snapshot && checkingScan) {
      clearScanCommand(); model.scanNote = 'No change confirmed. Check the current status before trying again.'
    }
  }
  async function action(msg: FrontendMessage) {
    const chat = model.chatId
    if (!chat || chat !== ctx.getActiveChat().chatId) return
    if (msg.type === 'stop_scan' || (msg.type === 'rescan' && msg.retryJobId)) {
      const stop = msg.type === 'stop_scan', job = stop ? msg.jobId : msg.retryJobId
      if (model.scanPending || msg.chatId !== chat || model.scan?.jobId !== job || !(stop ? canStop(model.scan) : canRetry(model.scan))) return
      clearScanCommand(); model.scanPending = stop ? 'stop' : 'retry'; model.error = undefined
      // Latch before sending. Double taps and synchronous backend responses are safe.
      if (stop) preview.close()
      else flushSave()
      if (!send(msg)) clearScanCommand()
      else if (model.scanPending) ackTimer = setTimeout(()=>{
        model.scanNote = 'Waiting for confirmation.'; send({type:'get_state',chatId:chat}); queueRender()
        if (model.scanPending) ackTimer=setTimeout(()=>{
          clearScanCommand(); model.scanNote='No confirmation from the tracker. Check status before trying again.'; queueRender()
        },5000)
      },5000) // Never infer that Stop succeeded or repeat a provider request.
      queueRender(); return
    }
    if (model.scanPending || (msg.type === 'rescan' && model.scan?.running)) return
    if (msg.type === 'reset_state') {
      try {
        const prompt = 'Remove this chat’s tracked state? This does not delete chat messages.'
        const ok = ctx.ui.showConfirm ? (await ctx.ui.showConfirm({title:'Reset tracker state?',message:prompt,variant:'danger',confirmLabel:'Reset state'})).confirmed : window.confirm(prompt)
        if (!ok) return
      } catch { return }
    }
    if (chat !== ctx.getActiveChat().chatId || disposed) return
    if (msg.type==='reset_state' || msg.type==='rescan') preview.close()
    model.error = undefined; flushSave(); send(msg.type==='rescan' ? {...msg,chatId:chat} : msg); queueRender()
  }
  function runImage(type: 'enhance_prompt'|'generate_image', prompt: string) {
    if (imageJob || !model.chatId || model.chatId !== ctx.getActiveChat().chatId) return
    imageJob = {id:Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join(''),chat:model.chatId,type,draftRevision:prompts.revision}; model.pending=type; model.imageError=undefined
    flushSave()
    const studio=model.studio
    if (!send({type,prompt,requestId:imageJob.id,chatId:imageJob.chat,profileId:studio?.profile?.id,revision:studio?.profile?.revision,imageId:studio?.reference?.id})) { imageJob=undefined; model.pending=undefined }
    queueRender()
  }
  function destroyWidget() {
    if (!widget) return
    render(null,widget.root); widget.destroy(); widget = undefined
  }
  function renderWeather() {
    const open = readLocal('weather-open',model.settings.weatherWidget)
    if (!open || !model.settings.weatherWidget || !model.hasUser || !model.permissions.ui_panels || !model.chatId) {destroyWidget(); return}
    if (!widget) {
      try {widget=ctx.ui.createFloatWidget({width:236,height:100,initialPosition:{x:16,y:110},snapToEdge:true,tooltip:'Li-Tracker weather',chromeless:true})} catch {return}
    }
    render(<WeatherWidget scene={model.state?.scene} close={() => save({weatherWidget:false})} />,widget.root)
  }
  function changeChat(chat: string | null) {
    if (chat === activeChat) return
    preview.close(); scans.changeChat(); clearScanCommand(); model.hasUser=undefined
    model.scenePulse=undefined
    activeChat = chat; launcher.refresh(); model.chatId=chat; model.state=null; model.writerBrief=undefined; model.waitingForFirstMessage=undefined; model.studio=undefined; model.studioError=undefined; model.prompt=chat ? prompts.get(chat) : undefined; inlineImages.refresh()
    model.error=undefined; model.scan=undefined; model.imageError=undefined; model.correctionResult=undefined
    queueRender()
  }
  function onBackend(payload: unknown) {
    const msg = payload as BackendMessage
    if (!msg || typeof msg.type !== 'string') return
    if (disposed) return
    if (msg.type === 'scene_pulse') {
      if (!pulseAvailable() || msg.chatId !== model.chatId) return
      model.scenePulse=msg; queueDrawer(); return
    }
    if (msg.type === 'scan_preview') {
      if (!previewAllowed()) { if (preview.view) {preview.close(); queueRender()}; return }
      if (preview.receive(msg,model.scan)) queueDrawer()
      return
    }
    if (msg.type === 'state') {
      const chat = ctx.getActiveChat().chatId
      changeChat(chat)
      if (msg.hasUser && msg.chatId !== chat) return
      if (!msg.hasUser || !previewPermissions.every(p=>msg.permissions[p]) || msg.waitingForFirstMessage) preview.close()
      confirmedPulseMode = msg.settings.enabled ? msg.settings.scenePulseMode : 'off'
      if (!msg.permissions.chat_mutation) model.scenePulse=undefined
      if (!msg.hasUser || chatsRevoked || !msg.permissions.chats) { model.scenePulse=undefined; scans.changeChat(); clearScanCommand(); model.scan=undefined }
      else if (chat) updateScan(msg.scanStatus,true)
      if (!msg.hasUser) {prompts.clear(); model.prompt=undefined; imageJob=undefined; model.pending=undefined}
      model.state=msg.state; model.writerBrief=msg.hasUser && !chatsRevoked && msg.permissions.chats ? msg.writerBrief : undefined; model.waitingForFirstMessage=msg.waitingForFirstMessage; model.studio=visibleStudio(chat,msg,chatsRevoked,id=>readLocal(`gallery:${id}`,[])); model.permissions=msg.permissions; model.hasUser=msg.hasUser
      model.studioError=chat && chat === msg.chatId && msg.hasUser && !chatsRevoked && msg.permissions.chats ? msg.studioError : undefined
      if (sent && Object.keys(sent).every(key => {
        const k=key as keyof Settings, actual=msg.settings[k], expected=sent?.[k]
        return typeof expected === 'object' && expected !== null ? Object.entries(expected).every(([p,v]) => (actual as unknown as Record<string,unknown>)?.[p] === v) : actual === expected
      })) {
        sent=undefined
        if (!draft) { model.saving='Saved'; savedTimer=setTimeout(() => {model.saving='';queueRender()},1800) }
      }
      if (sent?.trackers || draft?.trackers || sent?.cyoa || draft?.cyoa || sent?.enabled !== undefined || draft?.enabled !== undefined) model.writerBrief=undefined
      setSettings({...msg.settings,...sent,...draft}); inlineImages.refresh()
    } else if (msg.type === 'options') model.options=msg.options
    else if (msg.type === 'scan_status') { if (model.hasUser && !chatsRevoked && model.permissions.chats) updateScan(msg.status,false) }
    else if (msg.type === 'enhanced_prompt' || msg.type === 'image_result') {
      const job = imageJob
      if (!job || msg.requestId !== job.id || (msg.type === 'enhanced_prompt') !== (job.type === 'enhance_prompt')) return
      imageJob=undefined; model.pending=undefined
      if (msg.type === 'enhanced_prompt') {if (job.chat === model.chatId) {prompts.enhanced(job.chat,job.draftRevision,msg.prompt); model.prompt=prompts.get(job.chat)}}
      else if (msg.error || !msg.imageId) {if (job.chat === model.chatId) model.imageError=msg.error || 'No saved image was returned.'}
      else if (job.chat === ctx.getActiveChat().chatId) send({type:'get_state'})
    } else if (msg.type === 'correction_result') {
      if (msg.chatId !== ctx.getActiveChat().chatId || msg.chatId !== model.chatId) return
      model.correctionResult=msg
    } else if (msg.type === 'error') {
      if (imageJob) { if (imageJob.chat === model.chatId) model.imageError=msg.message; imageJob=undefined; model.pending=undefined }
      else {model.error=msg.message; if (sent) {sent=undefined; model.saving='Not saved'}}
    }
    queueRender()
  }
  const request = () => {send({type:'get_state'});send({type:'list_options'})}
  function onPermission(payload:unknown) {
    const p = payload as {extensionId?:string;permission?:string;granted?:boolean;allGranted?:string[]} | null
    if (p?.extensionId && p.extensionId !== 'li_tracker') return
    if (Array.isArray(p?.allGranted)) chatsRevoked=!p.allGranted.includes('chats')
    else if (p?.permission === 'chats') chatsRevoked=p.granted !== true
    for (const name of previewPermissions) {
      const granted = Array.isArray(p?.allGranted) ? p.allGranted.includes(name) : p?.permission===name ? p.granted===true : undefined
      if (granted===false) previewRevoked.add(name)
      if (granted===true) previewRevoked.delete(name)
    }
    if (previewRevoked.has('chat_mutation')) model.scenePulse=undefined
    if (previewRevoked.size) preview.close()
    if (chatsRevoked) { model.scenePulse=undefined; model.writerBrief=undefined; scans.changeChat(); clearScanCommand(); model.scan=undefined }
    model.studio=undefined; model.studioError=undefined; inlineImages.refresh(); queueRender(); request()
  }
  const onChat = () => {changeChat(ctx.getActiveChat().chatId);send({type:'get_state'})}
  listeners.push(ctx.onBackendMessage(onBackend),ctx.events.on('CHAT_SWITCHED',onChat),ctx.events.on('CHAT_CHANGED',onChat),ctx.events.on('PERMISSION_CHANGED',onPermission),ctx.events.on('SPINDLE_PERMISSION_CHANGED',onPermission),tab.onActivate(()=>{pulseVisit++; queueDrawer(); request()}))
  const hidePreview = () => { if (preview.view) {preview.close(); queueRender()} }
  const onVisibility = () => { if (document.hidden) hidePreview() }
  const onLogout = () => {
    preview.close(); clearScanCommand(); scans.changeChat(); model.scan=undefined; model.hasUser=false; model.scenePulse=undefined; queueRender()
  }
  listeners.push(ctx.events.on('USER_LOGGED_OUT',onLogout))
  if (ctx.ui.events?.onDrawerChange) listeners.push(ctx.ui.events.onDrawerChange(s=>{
    if (!s.open || s.tabId!==tab.tabId) hidePreview()
    queueRender()
  }))
  document.addEventListener('visibilitychange',onVisibility); window.addEventListener('pagehide',hidePreview)
  const clock = setInterval(queueRender,60000)
  queueRender(); request()
  return () => {
    document.removeEventListener('visibilitychange',onVisibility); window.removeEventListener('pagehide',hidePreview)
    preview.close(); disposed=true; clearScanCommand(); clearTimeout(saveTimer); clearTimeout(savedTimer); clearInterval(clock)
    listeners.forEach(fn => fn()); inlineImages.destroy(); messages.destroy(); launcher.destroy(); dock?.destroy(); destroyWidget(); render(null,tab.root); tab.destroy(); removeStyle()
  }
}
