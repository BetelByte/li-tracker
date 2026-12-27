import type { LlmMessageDTO } from 'lumiverse-spindle-types'
import type { ScenePulsePace, ScenePulseView, Settings } from '../shared'
import { assessPulseFeatures, pulseFeatures, paceDirection, paceNote, PULSE_WINDOW_ROWS, type PulseFeature } from './pulse'

export interface PulseRow { id:string; index:number; role:'user'|'assistant'; content:string; swipe?:number }
type Sample = Omit<PulseRow,'content'> & { feature:PulseFeature }
const sample = ({id,index,role,content,swipe}:PulseRow):Sample => ({id,index,role,swipe,feature:pulseFeatures({role,content})})
const pauseTurns=3

/** Transient, scoped to the verified account and chat. Keeps no story text or assembled prompt. */
export class PulseWindow {
  private rows:Sample[]=[]
  private assessment=assessPulseFeatures([])
  private fresh?:string // Only a new, observed, committed user send can authorize a nudge.
  constructor(private pace:ScenePulsePace='auto') {}
  private assembled=new Set<string>()
  private lastAdded:ScenePulseView['lastAdded']=null
  private lastUserIndex=-1
  private tick=0
  private seen=new Set<string>() // Ignore replayed sends, including shortly after a row was deleted.
  private through=-1
  private policyPause=false
  private manual?:{userId?:string}
  private veto=false
  version=0
  ready=false

  private assess() {
    const end=this.rows.findLastIndex(r=>r.role==='user')
    this.assessment=assessPulseFeatures(this.rows.slice(0,end+1).map(r=>r.feature))
  }
  invalidate() { this.version++; this.ready=false; this.rows=[]; this.assessment=assessPulseFeatures([]); this.fresh=undefined; this.manual=undefined; this.veto=false }
  private remember(id:string) {
    this.seen.add(id)
    if (this.seen.size>2*PULSE_WINDOW_ROWS) this.seen.delete(this.seen.values().next().value!)
  }
  replace(rows:PulseRow[]) {
    this.rows=rows.slice(-PULSE_WINDOW_ROWS).map(sample)
    // Structural edits can renumber indices. Do not advance the turn clock on hydration.
    this.lastUserIndex=this.rows.findLast(r=>r.role==='user')?.index ?? -1
    for (const r of this.rows) this.remember(r.id)
    this.ready=true; this.assess()
  }
  append(row:PulseRow) {
    const last=this.rows.at(-1)
    if (this.seen.has(row.id) || last && row.index<=last.index) return false
    this.remember(row.id)
    this.version++; this.rows.push(sample(row)); this.rows=this.rows.slice(-PULSE_WINDOW_ROWS)
    if (this.manual?.userId) this.manual=undefined // Never carry an offered instruction past its turn.
    if (row.role==='user' && row.index>this.lastUserIndex) {
      this.lastUserIndex=row.index; this.tick++; this.fresh=row.id; this.assess()
      this.veto=false
      if (this.manual) this.request()
    } else this.fresh=undefined
    return true
  }
  // MESSAGE_EDITED finalizes normal replies on the initially empty assistant
  // row. MESSAGE_SWIPED carries the selected content, not necessarily the new
  // swipe. Neither event is a new user send, even if the text changed.
  update(row:PulseRow) {
    const pos=this.rows.findIndex(r=>r.id===row.id)
    if (pos<0 && this.rows.at(-1) && this.rows.at(-1)!.index>=row.index) return false
    if (pos>=0 && this.rows[pos].index!==row.index) return false // Structural change: rehydrate.
    const next=sample(row)
    if (pos>=0 && row.role==='assistant' && row.swipe===this.rows[pos].swipe && JSON.stringify(this.rows[pos].feature)===JSON.stringify(next.feature)) return true
    if (pos<0) this.rows.push(next); else this.rows[pos]=next
    this.version++; this.rows=this.rows.slice(-PULSE_WINDOW_ROWS); this.remember(row.id)
    this.fresh=undefined; this.cancelManual(); this.assess()
    return true
  }
  isNewPlaceholder(raw:Record<string,unknown>) {
    return raw.is_user===false && raw.content==='' && typeof raw.index_in_chat==='number' && raw.index_in_chat>(this.rows.at(-1)?.index ?? -1)
  }
  cancelManual() { this.manual=undefined; this.veto=false }
  cancelPending() { this.fresh=undefined; this.cancelManual(); this.version++ }
  setPace(pace:ScenePulsePace) {
    if (pace!==this.pace) { this.pace=pace; this.cancelPending() }
  }
  private get limited() {
    return this.rows.filter(r=>r.role==='user').slice(-8).some(r=>r.feature.role==='gap' || r.feature.role==='user' && r.feature.requestedPace)
  }
  request() {
    // A tap authorizes one normal prompt, not a generation. An explicit limit in
    // the conversation still wins, even before enough history exists for a band.
    this.veto=this.limited
    const last=this.rows.at(-1)
    this.manual=this.veto || !this.ready ? undefined : {userId:last?.role==='user' && !this.assembled.has(last.id) ? last.id : undefined}
  }
  pause() { this.cancelManual(); this.through=this.tick+pauseTurns; this.policyPause=true }
  private get direction() { return paceDirection(this.pace,this.assessment.suggestion,!!this.manual) }
  private get pending() {
    if (!this.ready || this.limited) return null
    const direction=this.direction
    const automatic=this.fresh && !this.assembled.has(this.fresh) && this.tick>this.through
    return direction && (this.manual || automatic) ? paceNote(direction) : null
  }
  view(settings:Settings, hasAccess:boolean, staged=false):ScenePulseView {
    const remaining=Math.max(0,this.through-this.tick)
    const queuedNote=settings.scenePulseMode==='nudge' && settings.autoInject && hasAccess && !staged ? this.pending : null
    const delivery=settings.scenePulseMode==='observe' ? 'Observe only. Nothing will be sent.'
      : !settings.autoInject || !hasAccess ? 'Nothing will be sent. Automatic injection and interceptor access are required.'
      : staged ? 'A staged player choice takes priority. No nudge will be sent.'
      : this.veto || this.limited ? 'Nothing will be sent. A recent user limit or unclear message takes priority.'
      : this.manual ? this.manual.userId ? 'Requested for the next normal reply to this user message.' : 'Requested for the next normal reply after your next send.'
      : this.pace==='neutral' ? 'Neutral. No automatic direction.'
      : this.through>0 && this.tick<=this.through ? `${this.policyPause ? 'Paused' : 'Cooldown'}. No nudge now${remaining ? ` or for the next ${remaining} user ${remaining===1?'send':'s'}` : ''}.`
      : queuedNote ? 'Planned for the next normal reply to this user message.' : this.pace==='hold' || this.pace==='advance' ? 'Waiting for your next saved send. No direction is queued yet.' : 'No writer nudge is pending.'
    return {...this.assessment,pace:this.pace,queuedNote,lastAdded:this.lastAdded,delivery}
  }
  /** Called only on a real normal request. Never wait for the event queue here. */
  take(messages:LlmMessageDTO[], blocked=false):string|null {
    const latest=messages.findLast(m=>m.__isChatHistory || m.sourceMessageId!==undefined || m.sourceIndexInChat!==undefined)
    const user=this.rows.at(-1)
    if (user?.role!=='user' || latest?.__isChatHistory!==true || latest.role!=='user' || latest.sourceMessageId!==user.id || latest.sourceIndexInChat!==user.index || this.assembled.has(user.id)) return null
    const note=!blocked && (this.manual?.userId ?? this.fresh)===user.id ? this.pending : null
    // Even an undirected live assembly closes this row to later manual requests.
    this.assembled.add(user.id)
    if (this.assembled.size>2*PULSE_WINDOW_ROWS) this.assembled.delete(this.assembled.values().next().value!)
    this.cancelPending()
    if (note) {
      this.lastAdded={note,userIndex:user.index}; this.through=this.tick+pauseTurns; this.policyPause=false
    }
    return note
  }
}
