import type { InterceptorContextDTO, LlmMessageDTO, MacroDefinitionDTO, MacroInvocationContextDTO, SpindleAPI } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, MACROS, emptyState, type BackendMessage, type FrontendMessage, type ScanStatus, type Settings, type TrackerState } from './shared'
import { macroValues, TRACKER_SENTINEL } from './backend/format'
import { SluushiService } from './backend/sluushi'
import { approvedTitle, BRIEF_SENTINEL } from './backend/brief'
import { PulseWindow, type PulseRow } from './backend/pulse-window'
import { isPulsePace, pulseMarker, PULSE_WINDOW_ROWS } from './backend/pulse'
import { drawerState, scansEnabled } from './backend/sections'
import { harvest } from './backend/harvest'
import { committedReply, findCommittedReply, latestSavedUserBefore, savedUserTurn, storyRole, TurnGate } from './backend/turn-gate'
import { applyCorrection } from './corrections'
import { correctionStamp, guardKey, keepCorrections, loadGuard, markCorrection, unchangedEvidence, type CorrectionGuard } from './backend/correction-guard'
import { queryState, readTurns, sameHistory, savedPersonaContext, type Turn } from './backend/scan'
import { idleScan, storySignature, waitForScan } from './backend/scan-job'
import { ScanPreview } from './backend/scan-preview'
import { int, loadState, obj, settingsPatch, text } from './backend/state'
import { accountSettings, saveAccountSettings } from './backend/settings-migration'

declare const spindle: SpindleAPI
spindle.frontendCapabilities?.declare?.('message_tag_interceptor')
const permissions = ['generation','interceptor','chats','chat_mutation','characters','personas','regex_scripts','ui_panels'] as const
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e)
const report = (e: unknown) => spindle.log.warn(`[Li-Tracker] ${errorText(e)}`)
const send = (uid: string, message: BackendMessage, frontendSessionId?: string) => spindle.sendToFrontend(message,uid,frontendSessionId ? {frontendSessionId} : undefined)
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
// The 0.1.0 file is a read-only migration baseline. Future changes affect only the host account that made them.
let legacy:unknown=null
const startup = spindle.storage.getJson<unknown>('settings.json',{fallback:null}).then(raw=>{legacy=raw}).catch(report)

interface ScanJob { id:string; scanTimeoutSeconds:number; preview:ScanPreview; evidence?:{story:number; settings:number}; controller:AbortController; full:boolean; startedAt:number; timer?:ReturnType<typeof setTimeout>; deadline?:ReturnType<typeof setTimeout> }
interface Chat {
  uid: string
  id: string
  gate:TurnGate
  pulse?:PulseWindow
  cueStatus?:string
  pulseAction?:symbol
  pulseRead?:{window:PulseWindow; version:number; promise:Promise<void>}
  events:Promise<unknown>
  state?: TrackerState
  correctionGuard?: CorrectionGuard
  loading?: Promise<TrackerState>
  values?: ReturnType<typeof macroValues>
  writes: Promise<unknown>
  revision: number
  turns: Set<string>
  recentIds: Set<string>
  evidence: Map<string,string>
  scanStatus:ScanStatus
  job?:ScanJob
  lastInput?: { turns: Turn[]; authorKey: string; full: boolean; settingsRevision: number }
  scans: number
  forced: boolean
  full: boolean
  stagedVersion: number
  starts: Map<string,string|undefined>
  scanEpoch:number
  offered: Map<string,number>
}
interface Account { settings:Settings; ready:Promise<void>; settingsWrites:Promise<void>; revision:number; uid: string; active: string | null | undefined; selection: number; chats: Map<string,Chat> }
const accounts = new Map<string,Account>()
// Chat IDs are host-issued and globally unique. Macros are resolved only for the host's chat context.
const byChat = new Map<string,Chat>()
function account(uid: string) {
  if (!accounts.has(uid)) {
    const a:Account={uid,settings:DEFAULT_SETTINGS,ready:Promise.resolve(),settingsWrites:Promise.resolve(),revision:0,active:undefined,selection:0,chats:new Map()}
    a.ready=startup.then(()=>accountSettings(spindle,uid,legacy)).then(next=>{a.settings=next})
    accounts.set(uid,a)
  }
  return accounts.get(uid)!
}
const sluushi=new SluushiService(spindle,async uid=>{const a=account(uid);await a.ready;await a.settingsWrites;return a.settings})
function getChat(a: Account, id: string): Chat {
  let c = a.chats.get(id)
  if (!c) {
    c = { uid:a.uid,id,gate:new TurnGate(),events:Promise.resolve(),writes:Promise.resolve(),revision:0,turns:new Set(),recentIds:new Set(),evidence:new Map(),scanStatus:idleScan(id),scans:0,forced:false,full:false,stagedVersion:0,starts:new Map(),offered:new Map(),scanEpoch:0 }
    a.chats.set(id,c)
  }
  return c
}
const path = (c: Chat) => `chats/${c.id}.json`
function refreshMacros(c: Chat) {
  const values=macroValues(c.state ?? null,account(c.uid).settings,c.gate.armed)
  if (values.li_plot_cue!==c.values?.li_plot_cue) c.cueStatus=undefined
  c.values=values
}
const noChat = macroValues(null,DEFAULT_SETTINGS)
for (const name of Object.values(MACROS)) {
  // updateMacroValue has no user/chat key on 1.2.x. A global push of story data or
  // readiness would leak whichever chat updated last into other prompts.
  const definition = { name, description:`Li-Tracker: ${name}`, category:'extension:li_tracker', returnType:'string' as const,
    handler: (ctx: MacroInvocationContextDTO) => {
      const id = ctx.chatId ?? obj(obj(ctx.env).chat).id
      const c = validId(id) ? byChat.get(id) : undefined
      const uid = ctx.userId ?? obj(obj(ctx.env).extra).userId
      return c && (!uid || uid === c.uid) && spindle.permissions.has('chats') ? c.values?.[name] ?? noChat[name] : noChat[name]
    },
  }
  spindle.registerMacro(definition as unknown as MacroDefinitionDTO)
}

function load(c: Chat): Promise<TrackerState> {
  if (c.state) return Promise.resolve(c.state)
  if (c.loading) return c.loading
  const owner = byChat.get(c.id)
  if (owner && owner.uid !== c.uid) return Promise.reject(new Error('The chat belongs to a different account.'))
  c.loading = (async()=>{
    if (!spindle.permissions.has('chats') || (await spindle.chats.get(c.id,c.uid))?.id!==c.id) throw new Error('Grant chats permission to verify the chat owner.')
    if (await spindle.userStorage.exists(path(c),c.uid)) return spindle.userStorage.getJson<unknown>(path(c),{userId:c.uid})
    return spindle.storage.getJson<unknown>(path(c),{fallback:null}) // 0.1.0 migration, only after the owner check
  })().then(raw => {
    byChat.set(c.id,c)
    c.correctionGuard = loadGuard(raw,c.id)
    c.state = loadState(c.id,raw)
    const pace=obj(raw).scenePulsePace
    if (obj(raw).chatId===c.id && isPulsePace(pace)) c.state.scenePulsePace=pace
    refreshMacros(c)
    return c.state
  }).finally(() => { c.loading = undefined })
  return c.loading
}
function publish(a: Account, session?: string) {
  const c = a.active && spindle.permissions.has('chats') ? a.chats.get(a.active) : undefined
  send(a.uid,{type:'state',chatId:a.active ?? null,state:c?.state ? drawerState(c.state,a.settings) : null,scanStatus:c?.scanStatus ?? null,settings:a.settings,writerBrief:c?.values?.li_brief ?? '',plotCue:c?.values?.li_plot_cue ?? '',cueStatus:c?.cueStatus,hasUser:true,waitingForFirstMessage:!!c && !c.gate.armed,permissions:Object.fromEntries(permissions.map(p => [p,spindle.permissions.has(p)]))},session)
}
// The writer hook never reads chat history. Warm a small window in the event/UI path;
// host-stamped source IDs at assembly bind a new send to its actual next reply.
function canObserve(c:Chat) {
  const s=account(c.uid).settings
  return s.enabled && s.scenePulseMode!=='off' && byChat.get(c.id)===c && c.gate.armed &&
    spindle.permissions.has('chats') && spindle.permissions.has('chat_mutation')
}
function pulseRow(c:Chat, raw:unknown):PulseRow|null {
  const m=obj(raw), role=storyRole(m), index=m.index_in_chat
  if (!role || !validId(m.id) || m.chat_id!==c.id || typeof index!=='number' || !Number.isSafeInteger(index) || !c.gate.first || index<c.gate.first.index ||
    (role==='user' ? !savedUserTurn(c.id,m) : !c.gate.after(m))) return null
  return {role,id:m.id,index,content:m.content as string,swipe:typeof m.swipe_id==='number' ? m.swipe_id : undefined}
}
function publishPulse(c:Chat, session?:string) {
  const a=account(c.uid)
  if (!c.pulse || a.active!==c.id || !canObserve(c)) return
  const pulse=c.pulse.view(a.settings,spindle.permissions.has('interceptor'),!!c.state?.cyoa.staged.length && a.settings.cyoa.enabled)
  send(a.uid,{type:'scene_pulse',chatId:c.id,pulse},session)
}
async function warmPulse(c:Chat) {
  if (!canObserve(c)) return
  const w=c.pulse ??= new PulseWindow(c.state?.scenePulsePace), version=w.version
  if (w.ready) return
  if (c.pulseRead?.window===w && c.pulseRead.version===version) return c.pulseRead.promise
  // Older hosts cannot bound a history read. Learn from new saved sends there instead.
  if (!spindle.host?.capabilities?.['chat-lean-messages-v1']) { w.replace([]); publishPulse(c); return }
  const promise=(async()=>{
    try {
      const rows=await spindle.chat.getMessages(c.id,{light:true,includeExtra:true,ownMetadataOnly:true,tail:PULSE_WINDOW_ROWS})
      if (w!==c.pulse || version!==w.version || !canObserve(c)) return
      w.replace(rows.flatMap(m=>pulseRow(c,m) ?? [])); publishPulse(c)
    } catch { /* Fail closed. A later user event or panel read can retry. */ }
  })()
  c.pulseRead={window:w,version,promise}
  try { await promise } finally { if (c.pulseRead?.promise===promise) c.pulseRead=undefined }
}
function mutate(c: Chat, fn:(old:TrackerState, setGuard:(value:CorrectionGuard|undefined)=>void) => TrackerState | Promise<TrackerState>, beforeWrite?:()=>void): Promise<void> {
  const run = c.writes.then(async () => {
    const old = await load(c)
    let guard = c.correctionGuard
    const next = await fn(old, value=>{guard=value})
    if (next === old && guard === c.correctionGuard) return
    beforeWrite?.()
    await spindle.userStorage.setJson(path(c),guard ? {...next,[guardKey]:guard} : next,{userId:c.uid})
    c.correctionGuard = guard
    c.state = next
    refreshMacros(c)
    const a = account(c.uid)
    if (a.active === c.id) { publish(a); if (old.cyoa.staged.length!==next.cyoa.staged.length) publishPulse(c) }
  })
  c.writes = run.catch(() => {})
  return run
}
async function checkGate(c:Chat) {
  await load(c) // Verify the account before any chat history read.
  if (!spindle.permissions.has('chats') || !spindle.permissions.has('chat_mutation')) return false
  const armed=c.gate.armed
  await c.gate.check(spindle,c.id)
  if(armed!==c.gate.armed) gateChanged(c)
  return c.gate.armed
}
function gateChanged(c:Chat) {
  refreshMacros(c)
  const a=account(c.uid)
  if(a.active===c.id) publish(a)
}
async function loadPanel(c:Chat) {
  await checkGate(c)
  await warmPulse(c)
}
async function select(a: Account, id: string | null) {
  const revision = ++a.selection
  if (a.active && a.active!==id) a.chats.get(a.active)?.job?.preview.disconnect()
  a.active = id
  if (id && spindle.permissions.has('chats')) await loadPanel(getChat(a,id))
  if (a.selection === revision) publish(a)
}
async function findActive(a: Account) {
  if (a.active !== undefined) return
  const revision = a.selection
  if (!spindle.permissions.has('chats')) return
  const result = await spindle.chats.getActive(a.uid)
  if (revision === a.selection) await select(a,validId(result?.id) ? result.id : null)
}
async function scanAuthor(c:Chat, turns:Turn[], check?:()=>void) {
  const reply=turns.at(-1)
  if (reply?.role!=='assistant' || reply.index_in_chat===undefined) return null
  return turns.findLast(t=>t.role==='user') ?? await latestSavedUserBefore(spindle,c.id,reply.index_in_chat,check)
}
type Author = NonNullable<Awaited<ReturnType<typeof scanAuthor>>>
const authorKey=(author:Author|null)=>JSON.stringify(author && [author.id,author.index_in_chat,author.personaId,author.speaker])
async function cardContext(c: Chat, author:Author) {
  const chat = spindle.permissions.has('chats') ? await spindle.chats.get(c.id,c.uid) : null
  if (chat?.id !== c.id) throw new Error('Cannot verify the scan chat owner.')
  // Only the saved author of a user row preceding this reply is relevant. The
  // chat selector can change between sending a message and finishing a scan.
  const [char,persona] = await Promise.all([
    chat.character_id && spindle.permissions.has('characters') ? spindle.characters.get(chat.character_id,c.uid) : null,
    savedPersonaContext(spindle,c.uid,author),
  ])
  const field = (value: unknown) => text(value).slice(0,600)
  return {
    character:char && {name:field(char.name),description:field(char.description),personality:field(char.personality),scenario:field(char.scenario)},
    persona,
  }
}

class StaleScan extends Error {}
function sendStatus(c:Chat, job:ScanJob, phase:ScanStatus['phase'], fields:Partial<ScanStatus>={}) {
  if (c.job!==job) return
  c.scanStatus={...idleScan(c.id,(c.scanStatus.seq ?? 0)+1),jobId:job.id,full:job.full,startedAt:job.startedAt,phase,running:phase!=='idle',...fields}
  send(c.uid,{type:'scan_status',status:c.scanStatus})
}
function finish(c:Chat, job:ScanJob, outcome:ScanStatus['outcome'], lastError:string|null=null) {
  if (c.job!==job) return
  clearTimeout(job.timer); clearTimeout(job.deadline); job.preview.dispose()
  sendStatus(c,job,'idle',{outcome,lastError}); c.job=undefined
}
function cancelScan(c:Chat, outcome:'stopped'|'superseded') {
  c.scanEpoch++ // Exclude scan inputs already in the asynchronous host-event queue.
  c.forced=false; c.full=false; c.turns.clear()
  const job=c.job
  if (!job || c.scanStatus.phase==='saving') return // An issued storage write cannot be recalled.
  job.controller.abort(new StaleScan())
  finish(c,job,outcome)
}
function queue(c: Chat, delay = 800, scope?:boolean) {
  const s=account(c.uid).settings
  if (!c.gate.armed || !scansEnabled(s) || (!c.forced && c.turns.size<s.scanEvery) || c.job) return
  // Keep the original scope and debounce deadline when more input arrives.
  const full=scope ?? (c.full || (s.fullRescanEvery>0 && (c.scans+1)%s.fullRescanEvery===0))
  const id=crypto.randomUUID(), a=account(c.uid)
  const preview=new ScanPreview(c.id,id,()=>a.active===c.id && c.job?.id===id && !c.job.controller.signal.aborted &&
    !!c.state && c.gate.armed && a.settings.scanMode!=='harvest' && scansEnabled(a.settings) &&
    (!c.job.evidence || (c.job.evidence.story===c.revision && c.job.evidence.settings===a.revision)) &&
    spindle.permissions.has('chats') && spindle.permissions.has('generation') && spindle.permissions.has('chat_mutation'),
    (frontendSessionId,msg)=>spindle.sendToFrontend(msg,c.uid,{frontendSessionId}))
  const job:ScanJob=c.job={id,scanTimeoutSeconds:s.scanTimeoutSeconds,preview,controller:new AbortController(),startedAt:Date.now(),full}
  sendStatus(c,job,'queued')
  job.timer=setTimeout(()=>{if(c.job===job) void scan(c,job).catch(report)},delay)
}
function recordEvidence(c:Chat,id:string,stamp:string) {
  c.evidence.set(id,stamp)
  if(c.evidence.size>2000) c.evidence.delete(c.evidence.keys().next().value!)
}
async function changedEvidence(c:Chat, id:string, content:unknown, speaker?:unknown, persona?:unknown) {
  const stamp=await storySignature(content,speaker,persona)
  if (c.evidence.get(id)===stamp) return false
  recordEvidence(c,id,stamp); return true
}
function remember(c: Chat, id: string) {
  if (!c.recentIds.has(id)) {
    c.turns.add(id)
    c.recentIds.add(id)
    if (c.recentIds.size > 2000) c.recentIds.delete(c.recentIds.values().next().value!)
  }
}
async function scan(c: Chat, job:ScanJob) {
  const a=account(c.uid), s={...a.settings,scanTimeoutSeconds:job.scanTimeoutSeconds}, cfg=a.revision, revision=c.revision
  if (!c.gate.armed || !scansEnabled(s) || (!c.forced && c.turns.size<s.scanEvery)) { cancelScan(c,'superseded'); return }
  job.evidence={story:revision,settings:cfg}
  const forced=c.forced, full=job.full, startedAt=job.startedAt, signal=job.controller.signal
  // Move the inputs into this job. Only *new* evidence can schedule a successor.
  const counted=new Set(c.turns); c.turns.clear(); c.forced=false; c.full=false
  const wait=<T>(p:Promise<T>)=>waitForScan(signal,p)
  const totalSeconds=2 * job.scanTimeoutSeconds
  job.deadline=setTimeout(()=>job.controller.abort(new DOMException(`The scan exceeded its ${totalSeconds}-second total limit.`,'TimeoutError')),totalSeconds * 1000)
  let lastError: string | null = null, outcome:ScanStatus['outcome']='completed'
  const status = (phase:ScanStatus['phase'], batch?:number) => {
    if (batch && phase==='preparing') job.preview.start(batch,'waiting')
    if (batch && phase==='querying') {
      const stream=s.model ? 'rawStream' : 'quietStream'
      const canStream=typeof spindle.generate[stream]==='function'
      job.preview.start(batch,canStream ? 'stream' : 'buffered')
      sendStatus(c,job,phase,{batch,modelRoute:canStream ? stream : s.model ? 'raw' : 'quiet'})
      return
    }
    sendStatus(c,job,phase,{batch})
  }
  const verifyRevision = () => {
    signal.throwIfAborted()
    if (c.job!==job || !c.gate.armed || c.revision!==revision || a.revision!==cfg || !scansEnabled(a.settings)) throw new StaleScan()
  }
  try {
    status('reading')
    if (!spindle.permissions.has('chat_mutation')) throw new Error('Grant the chat_mutation permission to read chat messages.')
    // Wait for any correction that has advanced the revision but not yet finished its write.
    await wait(c.writes)
    verifyRevision()
    const old = await wait(load(c))
    // The correction stamp covers the history window, including any greeting. Only the
    // committed story through the counted reply can supply scan text or a turn persona.
    const history=await wait(readTurns(spindle,c.id,s.scanDepth,full,verifyRevision))
    const rows=history.filter(t=>(t.index_in_chat??-1)>=(c.gate.first?.index??Infinity))
    const end=rows.findLastIndex(t=>t.role==='assistant' && (forced || counted.has(t.id)))
    const turns=rows.slice(0,end+1)
    if (!turns.length) return
    const author=await wait(scanAuthor(c,turns,verifyRevision))
    if (!author) return
    const key=authorKey(author)
    verifyRevision()
    if (!forced && c.lastInput?.full === full && c.lastInput.settingsRevision === cfg && c.lastInput.authorKey===key && sameHistory(c.lastInput.turns,turns)) {
      return
    }
    const priorTurns = new Map(c.lastInput?.turns.map(t => [t.id,t]))
    const firstChange = turns.findIndex(t => {
      const prior = priorTurns.get(t.id)
      return !prior || !sameHistory([prior],[t])
    })
    const newTurns = full || firstChange < 0 || c.lastInput?.settingsRevision !== cfg ? turns : turns.slice(firstChange)
    let result = old, model = '', harvested = false
    let cards:Awaited<ReturnType<typeof cardContext>> | undefined
    if (s.scanMode !== 'sidecar') {
      status('harvesting')
      result = harvest(old,newTurns,s)
      harvested = s.scanMode === 'harvest' || ['scene','outfits','relationships','secrets','plots','ledger','stats','personaStats','npcs','motives'].some(k => JSON.stringify(obj(result)[k]) !== JSON.stringify(obj(old)[k]))
    }
    if (s.scanMode !== 'harvest') {
      status('preparing')
      try {
        cards=await wait(cardContext(c,author))
        verifyRevision()
        ;({state:result,model}=await wait(queryState(spindle,s,c.uid,result,newTurns,cards,full,verifyRevision,{signal,progress:status,
          onToken:(text,batch)=>{
            verifyRevision()
            // Only one status per batch for the first answer token. Do not send its text.
            if (!c.scanStatus.answerStarted) sendStatus(c,job,'querying',{batch,modelRoute:c.scanStatus.modelRoute,answerStarted:true})
            job.preview.append(batch,text)
          },
          onFinal:(text,batch)=>{verifyRevision(); job.preview.final(batch,text)},
        })))
      }
      catch (e) {
        verifyRevision()
        if (e instanceof StaleScan || (e as Error)?.name==='TimeoutError') throw e
        lastError=errorText(e); outcome='error'; report(e)
      }
    }
    status('merging')
    await wait(mutate(c,async (current,setGuard) => {
      verifyRevision()
      const guard=c.correctionGuard
      if (guard && (!lastError || harvested)) {
        if (await wait(unchangedEvidence(spindle,c.id,guard,history,full,s.scanDepth,verifyRevision))) {
          result=keepCorrections(current,result,guard,s)
          if (!guard.stamp || !guard.stamp.version && full) setGuard({...guard,stamp:await wait(correctionStamp(spindle,c.id,s.scanDepth,verifyRevision))})
        } else setGuard(undefined)
      }
      // Card edits and row reattribution can change the evidence during a scan.
      // A selector change alone must not change the saved author.
      if (!sameHistory(history,await wait(readTurns(spindle,c.id,s.scanDepth,full,verifyRevision)))) throw new StaleScan()
      if (key!==authorKey(await wait(scanAuthor(c,turns,verifyRevision)))) throw new StaleScan()
      if (cards && JSON.stringify(cards)!==JSON.stringify(await wait(cardContext(c,author)))) throw new StaleScan()
      verifyRevision()
      const success = !lastError || harvested
      const next = success ? { ...result, cyoa:current.cyoa, writerFocus:current.writerFocus, scenePulsePace:current.scenePulsePace } : current
      const last = turns.at(-1)
      status('saving')
      return { ...next, updatedAt:success ? Date.now() : current.updatedAt, messageCount:success ? (last?.index_in_chat !== undefined ? last.index_in_chat + 1 : turns.length) : current.messageCount,
        scan:{lastAt:success ? Date.now() : current.scan.lastAt,durationMs:Date.now()-startedAt,model,error:lastError,full,messages:turns.length} }
    },verifyRevision))
    if (!lastError || harvested) c.scans++
    // Keep a snapshot, not references to mutable host records. Do not cache failed scans.
    if (!lastError) c.lastInput = {turns,authorKey:key,full,settingsRevision:cfg}
  } catch (e) {
    if (e instanceof StaleScan) outcome='superseded'
    else {
      outcome=(e as Error)?.name==='TimeoutError' ? 'timeout' : 'error'
      // Never release the per-chat write queue early. An issued write can still commit.
      lastError=outcome==='timeout' && c.scanStatus.phase==='saving' ? 'The host did not confirm the journal save in time. It can still finish.' : errorText(e)
      report(e)
    }
  } finally {
    if (c.job===job) { finish(c,job,outcome,lastError); queue(c) }
  }
}
function eventChat(payload: unknown, userId?: string) {
  const id = obj(payload).chatId
  return userId && validId(id) ? getChat(account(userId),id) : undefined
}
function handler<T>(fn: (payload:T,uid?:string) => unknown | Promise<unknown>) {
  return (payload:T,uid?:string) => { void (uid ? account(uid).ready : startup).then(() => fn(payload,uid)).catch(report) }
}
spindle.on('FRONTEND_SESSION_CLOSED',(payload,uid)=>{
  const session=obj(payload).frontendSessionId
  if (uid && typeof session==='string' && session) sluushi.invalidate(uid,session)
  if (uid && typeof session==='string' && session) for (const c of accounts.get(uid)?.chats.values() ?? []) c.job?.preview.disconnect(session)
})
spindle.on('USER_LOGGED_OUT',(_payload,uid)=>{
  if (uid) sluushi.invalidate(uid)
  if (uid) for (const c of accounts.get(uid)?.chats.values() ?? []) { c.pulse=undefined; c.job?.preview.disconnect() }
})
spindle.on('CHAT_SWITCHED',handler(async (payload:unknown,uid) => {
  if (!uid) return
  const id = obj(payload).chatId
  if (id === null || validId(id)) {sluushi.invalidate(uid,undefined,id ?? undefined);await select(account(uid),id)}
}))
// Ownership/history checks are async. Keep START, final edit, and END in host order.
function chatEvent(fn:(c:Chat,p:Record<string,unknown>,epoch:number)=>unknown|Promise<unknown>) {
  return handler((payload:unknown,uid)=>{
    const c=eventChat(payload,uid), p=obj(payload)
    if (!c || p.isDryRun || p.dryRun || p.preview) return
    const epoch=c.scanEpoch
    c.events=c.events.then(()=>fn(c,p,epoch)).catch(report)
  })
}
// Do not put Pulse behind the scan event queue: normal assembly can start
// before that queue drains. Only the verified warm window accepts a live saved send.
function withPulse(event:string, next:(p:unknown,uid?:string)=>void) {
  return (payload:unknown,uid?:string)=>{
    const p=obj(payload), a=uid && accounts.get(uid), c=a && validId(p.chatId) && a.chats.get(p.chatId)
    if (c && canObserve(c) && !p.authored && !p.isDryRun && !p.dryRun && !p.preview && (event!=='CHAT_CHANGED' || p.reattributedUserMessages)) {
      const row=pulseRow(c,p.message), w=c.pulse
      if (event==='MESSAGE_SENT' && !p.inserted) {
        if (row && w?.ready && w.append(row)) publishPulse(c)
        else if (row && w && !w.ready) { w.invalidate(); void warmPulse(c) } // Do not install a tail read that predates this send.
      } else if (row && w?.ready && ['MESSAGE_EDITED','MESSAGE_SWIPED','SWIPE_EDITED'].includes(event) && w.update(row)) {
        publishPulse(c)
      } else if (event==='MESSAGE_EDITED' && w?.isNewPlaceholder(obj(p.message))) {
        // Normal output can have a blank staged assistant row before assembly.
      } else {
        // Edits, deletions and swipe changes select evidence but never tick cooldowns.
        w?.invalidate(); if (w) publishPulse(c)
        void warmPulse(c)
      }
    }
    next(payload,uid)
  }
}
const messageSent=chatEvent(async(c,p,epoch)=>{
  const m=obj(p.message), role=storyRole(m)
  if (p.authored || !role || !validId(m.id) || (m.chat_id && m.chat_id!==c.id)) return
  if (role==='user') {
    if (!savedUserTurn(c.id,m)) return
    if (!await changedEvidence(c,String(m.id),m.content,m.name,obj(m.extra).persona_id) && c.gate.armed) return
    c.revision++ // Supersede any slow scan using the previous turn's persona.
    if (!c.gate.armed || p.inserted) { c.gate.reset(); refreshMacros(c) }
    await checkGate(c) // Verify that a replayed or inserted first send is still present.
    await warmPulse(c)
    return
  }
  await checkGate(c)
  if (!scansEnabled(account(c.uid).settings) || !c.gate.after(m)) return
  if (c.recentIds.has(m.id) || !await changedEvidence(c,m.id,m.content) || epoch!==c.scanEpoch) return
  remember(c,m.id)
  if (c.turns.has(m.id)) queue(c)
})
const messageDeleted=chatEvent(async(c)=>{
  c.gate.reset(); c.revision++; cancelScan(c,'superseded')
  gateChanged(c); await checkGate(c)
})
const editEvent = (event:string) => chatEvent(async(c,p,epoch) => {
  const m=obj(p.message)
  // Ordinary host completion uses updateMessage() on the staged row. ENDED schedules the scan.
  if (event==='MESSAGE_EDITED' && validId(m.id) && [...c.starts.values()].includes(m.id)) return
  if (m.chat_id && m.chat_id!==c.id) return
  const user=savedUserTurn(c.id,m)
  if (user && !await changedEvidence(c,m.id,m.content,m.name,obj(m.extra).persona_id)) return
  if (user || m.id===c.gate.first?.id) {
    c.revision++; c.lastInput=undefined; c.gate.reset(); gateChanged(c)
  }
  await checkGate(c)
  if (!c.gate.armed || !scansEnabled(account(c.uid).settings) || !account(c.uid).settings.scanOnEdit || !validId(m.id)) return
  if (storyRole(m)==='user') {
    if (!(await committedReply(spindle,c.id,c.gate))) return
  } else {
    if (storyRole(m)!=='assistant' || !c.gate.after(m)) return
    const stamp=await storySignature(m.content)
    // A late edit can refer to an old version of the same saved row.
    if (c.evidence.get(m.id)===stamp || !(await committedReply(spindle,c.id,c.gate,m.id,m.content))) return
    recordEvidence(c,m.id,stamp)
  }
  if (epoch!==c.scanEpoch) return
  c.revision++; c.forced = true; queue(c)
})

function consume(c: Chat, generation: string) {
  const version = c.offered.get(generation)
  if (version === undefined) return
  void mutate(c,state => {
    if (!account(c.uid).settings.enabled || !account(c.uid).settings.cyoa.enabled) return state
    if (c.offered.get(generation) !== version || c.stagedVersion !== version || !state.cyoa.staged.length) return state
    return {...state,updatedAt:Date.now(),cyoa:{...state.cyoa,staged:[]}}
  }).catch(report).finally(() => c.offered.delete(generation))
}
const generationStarted = chatEvent(async(c,p) => {
  const id=text(p.generationId)
  if (!id || !account(c.uid).settings.enabled || p.generationType === 'quiet') return
  c.starts.set(id,validId(p.targetMessageId) ? p.targetMessageId : undefined)
  if (c.starts.size > 64) c.starts.delete(c.starts.keys().next().value!)
  consume(c,id)
})
const generationEnded = chatEvent(async(c,p,epoch) => {
  if (p.generationType==='quiet') return
  const armed=await checkGate(c)
  const settings=account(c.uid).settings
  const generation = text(p.generationId)
  c.starts.delete(generation)
  if (p.error) c.offered.delete(generation)
  else consume(c,generation)
  if (!armed || !scansEnabled(settings) || p.error || p.cancelled || p.aborted || p.extensionId || !['normal','continue','regenerate','swipe'].includes(text(p.generationType)) || !validId(p.messageId)) return
  const reply=await findCommittedReply(spindle,c.id,c.gate,p.messageId,p.content)
  if (!reply || !await changedEvidence(c,reply.id,reply.content) || epoch!==c.scanEpoch) return
  if (p.generationType === 'continue' || p.generationType === 'regenerate' || p.generationType === 'swipe') {
    if (settings.scanOnEdit) { c.revision++; c.forced = true; queue(c) }
  } else if (validId(p.messageId)) {
    remember(c,p.messageId)
    if (c.turns.has(p.messageId)) queue(c)
  }
})
const generationStopped = chatEvent((c,p) => {
  const id=text(p.generationId)
  c.starts.delete(id); c.offered.delete(id)
})

function contentText(m: LlmMessageDTO) { return typeof m.content === 'string' ? m.content : m.content.map(p => p.type === 'text' ? p.text : '').join('') }
async function intercept(messages: LlmMessageDTO[], ctx: InterceptorContextDTO) {
  try {
    if (!ctx?.userId || !validId(ctx.chatId)) return messages
    const owner = byChat.get(ctx.chatId)
    if (owner && owner.uid !== ctx.userId) return messages
    const a=account(ctx.userId), settings=a.settings, c = getChat(a,ctx.chatId)
    if (!spindle.permissions.has('chats') || !settings.enabled || ctx.signal?.aborted || ctx.generationType === 'quiet') return messages
    // A selector, draft or prompt is not a saved turn. Use only the verified
    // cache here; chat selection and saved message events warm it.
    if (!c.state) return messages
    const values = c.values!
    const runtimeDry=obj(ctx).dryRun
    const live=(obj(ctx).preview===undefined || obj(ctx).preview===false) && (ctx.isDryRun===false || runtimeDry===false) && (ctx.isDryRun===undefined || ctx.isDryRun===false) && (runtimeDry===undefined || runtimeDry===false)
    const claimedElsewhere = live && [...c.offered].some(([generation,version]) => generation !== ctx.generationId && version === c.stagedVersion)
    const staged = settings.cyoa.enabled && spindle.permissions.has('generation') && !claimedElsewhere ? c.state.cyoa.staged : []
    // Macros have already resolved. Treat an explicitly placed brief as a block,
    // including in full mode. Check cards separately so a brief never suppresses them.
    const blocks = messages.filter(m => !m.__isChatHistory && typeof m.sourceIndexInChat !== 'number').map(contentText)
    const cue=values.li_plot_cue, cuePlaced=!!cue && blocks.some(block=>block.includes(cue))
    const traceCue=(status:string)=>{
      if (!live || !cue || ctx.generationType!=='normal' || c.cueStatus===status) return
      c.cueStatus=status
      if (a.active===c.id) publish(a)
    }
    if (!settings.autoInject) {
      traceCue(cuePlaced ? 'Last live normal assembly: present in a preset block.' : 'Last live normal assembly: not present. Automatic injection was off.')
      return messages
    }
    const fullPlaced = blocks.some(block => block.includes(TRACKER_SENTINEL))
    const briefPlaced = blocks.some(block => block.includes(BRIEF_SENTINEL))
    // In legacy full mode a preset with the full block controls its own card instructions.
    const presetControlsCards = fullPlaced && settings.promptOutput === 'full'
    const note = staged.length ? `Private Li-Tracker note: apply these preparations now. Do not quote this note.\n${staged.map(p => `- ${p.title.replace(/\s+/g,' ')} (cost ${p.cost})`).join('\n')}` : ''
    // A custom preset can place just the cue. Do not copy it a second time with the state block.
    const alreadyPlaced=new Set<string>()
    if (cuePlaced) alreadyPlaced.add(cue)
    if (settings.promptOutput==='full' && !fullPlaced && !briefPlaced) {
      // Compact presets can place individual sections instead of the full block.
      for (const section of [values.li_scene,values.li_weather,values.li_outfits,values.li_relationships,values.li_secrets,values.li_stats,values.li_persona,values.li_npcs,values.li_plots,values.li_motives,values.li_ledger]) {
        if (section && blocks.some(block=>block.includes(section))) alreadyPlaced.add(section)
      }
    }
    const tracker=settings.promptOutput==='full' ? values.li_tracker.split('\n\n').filter(section=>!alreadyPlaced.has(section)).join('\n\n')
      : cuePlaced ? values.li_tracker.split('\n').filter(line=>line!==cue).join('\n') : values.li_tracker
    const parts = [fullPlaced || briefPlaced ? '' : tracker,
      presetControlsCards || blocks.some(block => block.includes(values.li_cyoa)) ? '' : values.li_cyoa, note].filter(Boolean)
    // Pulse exists only in the interceptor, never in a macro or stored Writer Brief.
    // Current Lumiverse builds pass `dryRun`; the SDK names it `isDryRun`.
    // Fail closed on missing/conflicting flags. No generation ID is needed: a
    // nudge is spent at assembly, once per saved user send, not at completion.
    traceCue(cuePlaced ? 'Last live normal assembly: present in a preset block.' : cue && parts.some(part=>part.includes(cue)) ? 'Last live normal assembly: added by automatic injection.' : 'Last live normal assembly: cue not present.')
    if (settings.scenePulseMode==='nudge' && canObserve(c) && spindle.permissions.has('interceptor') && ctx.generationType==='normal' &&
      live && c.pulse) {
      const version=c.pulse.version
      const blocked=!!c.pulseAction || blocks.some(b=>b.includes(pulseMarker)) || settings.cyoa.enabled && !!c.state.cyoa.staged.length
      const pulseNote=c.pulse.take(messages,blocked)
      if (pulseNote) parts.push(pulseNote)
      if (c.pulse.version!==version) publishPulse(c)
    }
    if (!parts.length) return messages
    if (staged.length && ctx.generationId && live && spindle.permissions.has('generation')) {
      c.offered.set(ctx.generationId,c.stagedVersion)
      if (c.offered.size > 64) c.offered.delete(c.offered.keys().next().value!)
      // Some hosts send GENERATION_STARTED before assembly. Consume after the
      // note goes into this request, not when an unrelated generation starts.
      if (c.starts.has(ctx.generationId)) consume(c,ctx.generationId)
    }
    const indices = messages.flatMap((m,i) => m.__isChatHistory || typeof m.sourceIndexInChat === 'number' ? [i] : [])
    const firstNonSystem = messages.findIndex(m => m.role !== 'system')
    const index = indices.length ? indices[settings.injectDepth === 0 ? 0 : Math.max(0,indices.length-settings.injectDepth)] : firstNonSystem < 0 ? messages.length : firstNonSystem
    return { messages:[...messages.slice(0,index),{role:'system' as const,content:parts.join('\n\n')},...messages.slice(index)], breakdown:[{messageIndex:index,name:'Li-Tracker'}] }
  } catch (e) { report(e); return messages }
}
let chatHooks:(()=>void)[]=[], generationHooks: (()=>void)[] = [], interceptorHook: (()=>void) | undefined
function syncHooks() {
  // 1.3 rejects subscriptions when their permission is absent. Subscribe again on grant.
  if (spindle.permissions.has('chats')) {
    if (!chatHooks.length) chatHooks=[spindle.on('CHAT_CHANGED',withPulse('CHAT_CHANGED',chatEvent(async (c,p)=>{
      if (!p.reattributedUserMessages) return // Selecting a persona is not input.
      c.revision++; c.lastInput=undefined; c.gate.reset(); gateChanged(c); await checkGate(c)
    }))),spindle.on('MESSAGE_SENT',withPulse('MESSAGE_SENT',messageSent)),spindle.on('MESSAGE_DELETED',withPulse('MESSAGE_DELETED',messageDeleted)),...['MESSAGE_EDITED','MESSAGE_SWIPED','SWIPE_EDITED'].map(event=>spindle.on(event,withPulse(event,editEvent(event))))]
  } else {chatHooks.forEach(fn=>fn());chatHooks=[]}
  if (spindle.permissions.has('generation')) {
    if (!generationHooks.length) generationHooks = [spindle.on('GENERATION_STARTED',generationStarted),spindle.on('GENERATION_ENDED',generationEnded),spindle.on('GENERATION_STOPPED',generationStopped)]
  } else { generationHooks.forEach(fn => fn()); generationHooks = [] }
  if (spindle.permissions.has('interceptor')) interceptorHook ??= spindle.registerInterceptor(intercept,100)
  else { interceptorHook?.(); interceptorHook = undefined }
}
syncHooks()
spindle.permissions.onChanged(({permission,granted}) => {
  if (!granted && ['generation','chat_mutation','chats','ui_panels'].includes(permission)) sluushi.invalidate()
  void startup.then(async () => {
    syncHooks()
    if (!granted && ['generation','interceptor','chat_mutation','chats'].includes(permission)) {
      for (const a of accounts.values()) for (const c of a.chats.values()) {
        c.revision++; cancelScan(c,'superseded')
        if (permission==='chat_mutation' || permission==='chats') { c.pulse=undefined; c.gate.reset(); refreshMacros(c); c.turns.clear(); c.forced=false; c.full=false }
        if (permission==='interceptor') c.pulse?.cancelPending()
        if (permission==='generation' || permission==='interceptor' || permission==='chats') { c.offered.clear(); c.starts.clear() }
      }
    }
    for (const a of accounts.values()) {
      if (permission === 'chats' && granted && a.active === null) a.active = undefined
      await findActive(a)
      if (granted && (permission==='chats' || permission==='chat_mutation') && a.active) { const c=getChat(a,a.active); await checkGate(c); await warmPulse(c) }
      if (a.active && permission==='interceptor') publishPulse(getChat(a,a.active))
      publish(a)
    }
  }).catch(report)
})

async function options(uid: string) {
  const connections = spindle.permissions.has('generation') ? await spindle.connections.list(uid) : []
  return {connections:connections.map(c=>({id:c.id,label:c.name,provider:c.provider,isDefault:c.is_default}))}
}
async function frontend(payload: unknown, uid: string, session?: string) {
  if (!uid || typeof obj(payload).type !== 'string') return
  const a = account(uid), message = payload as FrontendMessage
  await a.ready
  if (message.type==='scan_preview_watch') {
    // uid and session come from the host transport, never from message fields.
    if (!session || !validId(message.watchId) || typeof message.open!=='boolean') return
    const c=a.chats.get(message.chatId)
    if (c?.job && c.job.id===message.jobId) c.job.preview.watch(session,message.watchId,message.open)
    return
  }
  if (message.type === 'save_settings') {
    const pending = a.settingsWrites.then(async () => {
      const next = settingsPatch(a.settings,message.settings)
      await saveAccountSettings(spindle,uid,next)
      // Reply format and future time limits do not change a running job's inputs.
      const keepJobs = Object.keys(obj(message.settings)).every(k => k === 'promptOutput' || k === 'plotCue' || k === 'scanTimeoutSeconds' || k === 'scenePulseMode')
      if (a.settings.model!==next.model || a.settings.connectionId!==next.connectionId || a.settings.enabled!==next.enabled) sluushi.invalidate(uid)
      const pulseChanged=a.settings.scenePulseMode!==next.scenePulseMode || a.settings.autoInject!==next.autoInject
      a.settings = next
      if (!keepJobs) a.revision++
      for (const c of a.chats.values()) {
        refreshMacros(c)
        if (!next.enabled || next.scenePulseMode==='off') c.pulse=undefined
        else {
          if (pulseChanged) c.pulse?.cancelPending()
          if (a.active===c.id) { void warmPulse(c); publishPulse(c) }
        }
        if (keepJobs) continue
        if (!scansEnabled(next)) cancelScan(c,'superseded')
      }
      publish(a)
    })
    a.settingsWrites = pending.catch(() => {})
    await pending; return
  }
  // A stopped scan must not wait for a settings save, a history lookup, or the model.
  if (message.type==='stop_scan') {
    const c=a.active ? a.chats.get(a.active) : undefined
    if (c && message.chatId===c.id && c.job?.id===message.jobId && validId(message.jobId) && c.scanStatus.phase!=='saving') cancelScan(c,'stopped')
    publish(a,session); return
  }
  if (message.type==='get_state' && message.chatId !== undefined) {
    // Recovery reads must not wait behind settings writes, history, or provider RPCs.
    // A cold runtime falls through to the normal ownership-checked snapshot path.
    if (!validId(message.chatId) || (a.active!==undefined && a.active!==message.chatId)) return
    if (a.active===message.chatId && a.chats.get(message.chatId)?.state) { publish(a,session); return }
  }
  // A manual command can immediately follow a settings save from the same drawer.
  await a.settingsWrites
  const settings=a.settings
  if (message.type === 'list_options') { send(uid,{type:'options',options:await options(uid)},session); return }
  if (message.type === 'correct_record') {
    let error: string | null = null
    try {
      await findActive(a)
      const c = a.active ? getChat(a,a.active) : undefined
      if (!c || message.chatId !== c.id || !validId(message.requestId)) throw new Error('The active chat changed. Reopen the record.')
      const selection = a.selection
      await mutate(c,async (old,setGuard) => {
        if (!spindle.permissions.has('chats') || (await spindle.chats.get(c.id,uid))?.id !== c.id || a.selection !== selection || a.active !== c.id) throw new Error('Cannot verify the active chat.')
        const next = applyCorrection(old,a.settings,message)
        let prior=c.correctionGuard
        const stamp = message.operation==='unlock' ? null : await correctionStamp(spindle,c.id,a.settings.scanDepth)
        // Old guards used a different projection. Compare old evidence before
        // translating the stamp, so the next edit does not drop other targets.
        if (stamp && prior?.stamp && !prior.stamp.version && await unchangedEvidence(spindle,c.id,prior,[],true,a.settings.scanDepth)) prior={...prior,stamp}
        if ((await spindle.chats.getActive(uid))?.id !== c.id || !spindle.permissions.has('chats') || a.selection !== selection || a.active !== c.id || settings !== a.settings) throw new Error('The active chat, access, or tracker settings changed. Reopen the record.')
        setGuard(markCorrection(prior,stamp,message,old,next))
        c.revision++
        return {...next,updatedAt:Date.now()}
      })
    } catch (e) { error=errorText(e) }
    send(uid,{type:'correction_result',requestId:message.requestId,chatId:message.chatId,error},session); return
  }
  await findActive(a)
  const c = a.active ? getChat(a,a.active) : undefined
  if (message.type==='get_scene_pulse') {
    if (!c || message.chatId!==c.id || !settings.enabled || settings.scenePulseMode==='off' || !spindle.permissions.has('chats')) return
    if (!canObserve(c)) {
      send(uid,{type:'scene_pulse',chatId:c.id,pulse:{pace:c.state?.scenePulsePace ?? 'auto',queuedNote:null,lastAdded:null,band:'learning',reason:'Waiting for verified chat access and a saved user turn.',suggestion:null,delivery:'Nothing will be sent.'}},session); return
    }
    await warmPulse(c); publishPulse(c,session); return
  }
  if (message.type === 'get_state') {
    // A snapshot from the verified cache does not depend on another history RPC.
    if (c?.state && c.gate.armed) { publish(a,session); return }
    if (c?.state) publish(a,session)
    if (c && spindle.permissions.has('chats')) await loadPanel(c)
    publish(a,session); return
  }
  if (!c) throw new Error('Open a chat first.')
  switch (message.type) {
    case 'rescan': {
      const prior=c.scanStatus, retry=message.retryJobId!==undefined
      if (message.chatId!==undefined && message.chatId!==c.id || c.job || retry && (!validId(message.retryJobId) || message.chatId!==c.id || prior.jobId!==message.retryJobId || !['stopped','error','timeout','superseded'].includes(prior.outcome ?? ''))) { publish(a,session); return }
      // Resolve the target before accepting the job. Even a cold ownership/history check has a bound.
      const preflight=AbortSignal.timeout(15_000)
      if (!(await waitForScan(preflight,checkGate(c)))) { publish(a,session); return }
      const reply=await waitForScan(preflight,findCommittedReply(spindle,c.id,c.gate,undefined,undefined,()=>preflight.throwIfAborted()))
      if (!reply) throw new Error('Waiting for the first assistant reply.')
      const stamp=await storySignature(reply.content)
      preflight.throwIfAborted()
      if (!settings.enabled) throw new Error('Enable Li-Tracker before scanning.')
      if (!scansEnabled(a.settings) || a.active!==c.id || c.job || prior!==c.scanStatus) { publish(a,session); return }
      // A late normal ENDED/EDITED event for this existing row is not a new reply.
      recordEvidence(c,reply.id,stamp); remember(c,reply.id)
      c.forced=true; c.full=retry ? !!prior.full : message.full!==false; queue(c,0,c.full); break
    }
    case 'reset_state':
      c.pulse=undefined
      c.revision++; c.stagedVersion++; c.turns.clear(); c.lastInput = undefined; c.scans = 0; c.forced = false; c.full = false
      cancelScan(c,'superseded'); c.scanStatus=idleScan(c.id,(c.scanStatus.seq ?? 0)+1)
      await mutate(c,(_old,setGuard) => {setGuard(undefined); return emptyState(c.id)}); break
    case 'set_writer_focus': {
      if (message.chatId!==c.id) return
      const selection=a.selection, focus=message.focus
      await mutate(c,async old=>{
        if ((await spindle.chats.getActive(uid))?.id!==c.id || a.active!==c.id || a.selection!==selection || a.settings!==settings || !settings.enabled || !settings.trackers.plots || !settings.plotCue || !spindle.permissions.has('chats') || !c.gate.armed) return old
        if (focus!==null && !approvedTitle(old,focus)) throw Error('This title changed or contains private or unsupported text. No title was approved.')
        return {...old,writerFocus:focus ? {id:focus.id,title:focus.title} : undefined}
      }); break
    }
    case 'stage_pick': {
      const title = text(obj(message.pick).title), cost = int(obj(message.pick).cost,0,1,3)
      if (!title || !cost || typeof message.add !== 'boolean') throw new Error('Invalid preparation.')
      await mutate(c,state => {
        if (!a.settings.enabled || !a.settings.cyoa.enabled) return state
        const picks = state.cyoa.staged.filter(p => p.title !== title)
        if (message.add) {
          if (picks.reduce((n,p) => n+p.cost,0) + cost > 3) throw new Error('Preparations cannot cost more than 3 points in total.')
          picks.push({title,cost})
        }
        c.stagedVersion++
        return {...state,updatedAt:Date.now(),cyoa:{...state.cyoa,staged:picks}}
      }); break
    }
    case 'record_major': {
      if (message.chatId!==c.id) return // Never write a confirmed choice to a newly selected chat.
      const choice = text(message.choice), messageId = validId(message.messageId) ? message.messageId : undefined
      if (!choice) throw new Error('Enter a Crossroads choice first.')
      await mutate(c,state => {
        if (!a.settings.enabled || !a.settings.trackers.ledger || !a.settings.cyoa.enabled || !a.settings.cyoa.major) return state
        if (messageId && state.ledger.majorChoices.some(p => p.messageId === messageId && p.choice === choice)) return state
        c.revision++
        const at = Date.now(), record = {id:crypto.randomUUID(),choice,at,...(messageId ? {messageId} : {})}
        return {...state,updatedAt:at,ledger:{...state.ledger,majorChoices:[...state.ledger.majorChoices,record]},cyoa:{...state.cyoa,lastMajor:choice}}
      }); break
    }
    default: throw new Error('Unknown Li-Tracker command.')
  }
}
// Capture the chat, row version and command order at receipt, before any RPC.
// A slow active-chat check must not move a tap to another turn or undo a newer tap.
async function pulseAction(message:Extract<FrontendMessage,{type:'set_scene_pulse_pace'|'snooze_scene_pulse'|'request_scene_nudge'|'get_scene_pulse'}>,uid:string) {
  const a=accounts.get(uid), c=a?.chats.get(message.chatId), w=c?.pulse, settings=a?.settings
  if (!a || !c || !settings || a.active!==c.id || !canObserve(c) || settings.scenePulseMode!=='nudge' || !w?.ready) return
  if (message.type==='set_scene_pulse_pace' && !isPulsePace(message.pace)) return
  const action=c.pulseAction=Symbol(), selection=a.selection, version=w.version
  const current=()=>c.pulseAction===action && a.selection===selection && a.active===c.id && c.pulse===w && a.settings===settings && canObserve(c)
  try {
    await a.settingsWrites
    if (!current() || (await spindle.chats.getActive(uid))?.id!==c.id || !current()) return
    if (message.type==='set_scene_pulse_pace') {
      await mutate(c,old=>current() && old.scenePulsePace!==message.pace ? {...old,scenePulsePace:message.pace} : old)
      c.pulse?.setPace(c.state?.scenePulsePace ?? 'auto')
    } else if (message.type==='snooze_scene_pulse') w.pause()
    else if (w.version===version && settings.autoInject && spindle.permissions.has('interceptor') && !(settings.cyoa.enabled && c.state?.cyoa.staged.length)) w.request()
  } finally {
    if (c.pulseAction===action) { c.pulseAction=undefined; publishPulse(c) }
  }
}
spindle.onFrontendMessage((payload,uid,session) => {
  const command=payload as FrontendMessage | null
  if (command?.type==='request_scene_nudge' || command?.type==='snooze_scene_pulse' || command?.type==='set_scene_pulse_pace') {
    if (uid) void pulseAction(command,uid).catch(report)
    return
  }
  if(obj(payload).type==='sluushi'){if(uid) void sluushi.handle(payload,uid,session).catch(()=>{});return}
  void startup.then(() => frontend(payload,uid,session)).catch(e => {
    report(e)
    if (uid) send(uid,{type:'error',message:errorText(e)},session)
  })
})
void startup.then(() => spindle.log.info('[Li-Tracker] Backend ready.')).catch(report)
