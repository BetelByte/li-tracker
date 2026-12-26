import type { LlmMessageDTO } from 'lumiverse-spindle-types'
import type { ScenePulseView, Settings } from '../shared'
import { assessPulseFeatures, pulseFeatures, PULSE_SUGGESTION, PULSE_WINDOW_ROWS, type PulseFeature } from './pulse'

export interface PulseRow { id:string; index:number; role:'user'|'assistant'; content:string }
type Sample = Omit<PulseRow,'content'> & { feature:PulseFeature }
const sample = ({id,index,role,content}:PulseRow):Sample => ({id,index,role,feature:pulseFeatures({role,content})})
const pauseTurns=3

/** Transient, scoped to the verified account and chat. No text or prompt is kept. */
export class PulseWindow {
  private rows:Sample[]=[]
  private assessment=assessPulseFeatures([])
  private fresh?:string // Only a new, observed, committed user send can authorize a nudge.
  private used?:string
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
    if (pos>=0 && row.role==='assistant' && JSON.stringify(this.rows[pos].feature)===JSON.stringify(next.feature)) return true
    if (pos<0) this.rows.push(next); else this.rows[pos]=next
    this.version++; this.rows=this.rows.slice(-PULSE_WINDOW_ROWS); this.remember(row.id)
    this.fresh=undefined; this.cancelManual(); this.assess()
    return true
  }
  isNewPlaceholder(raw:Record<string,unknown>) {
    return raw.is_user===false && raw.content==='' && typeof raw.index_in_chat==='number' && raw.index_in_chat>(this.rows.at(-1)?.index ?? -1)
  }
  cancelManual() { this.manual=undefined; this.veto=false }
  request() {
    // A tap authorizes one normal prompt, not a generation. An explicit limit in
    // the conversation still wins, even before enough history exists for a band.
    this.veto=this.rows.filter(r=>r.role==='user').slice(-8).some(r=>r.feature.role==='gap' || r.feature.role==='user' && r.feature.requestedPace)
    const last=this.rows.at(-1)
    this.manual=this.veto || !this.ready ? undefined : {userId:last?.role==='user' && last.id!==this.used ? last.id : undefined}
  }
  pause() { this.cancelManual(); this.through=this.tick+pauseTurns; this.policyPause=true }
  private get suggestion() { return this.manual ? PULSE_SUGGESTION : this.assessment.suggestion }
  private get eligible() { return this.ready && (this.manual?.userId || this.fresh && this.fresh!==this.used && this.tick>this.through && !!this.assessment.suggestion) }
  view(settings:Settings, hasAccess:boolean):ScenePulseView {
    const remaining=Math.max(0,this.through-this.tick)
    const delivery=settings.scenePulseMode==='observe' ? 'Observe only. Nothing will be sent.'
      : !settings.autoInject || !hasAccess ? 'Nothing will be sent. Automatic injection and interceptor access are required.'
      : this.veto ? 'Nothing will be sent. A recent user limit or unclear message takes priority.'
      : this.manual ? this.manual.userId ? 'Requested for the next normal reply to this user message.' : 'Requested for the next normal reply after your next send.'
      : this.tick<=this.through ? `${this.policyPause ? 'Keep this pace' : 'Added to prompt'}. No nudge now${remaining ? ` or for the next ${remaining} user ${remaining===1?'send':'s'}` : ''}.`
      : this.eligible ? 'Planned for the next normal reply to this user message.' : 'No writer nudge is pending.'
    return {...this.assessment,suggestion:this.suggestion,delivery}
  }
  /** Called only on a real normal request. Never wait for the event queue here. */
  take(messages:LlmMessageDTO[]):string|null {
    if (!this.eligible) return null
    const latest=messages.findLast(m=>m.__isChatHistory || m.sourceMessageId!==undefined || m.sourceIndexInChat!==undefined)
    const user=this.rows.at(-1)
    if (!user || latest?.__isChatHistory!==true || latest.role!=='user' || latest.sourceMessageId!==user.id || latest.sourceIndexInChat!==user.index || (this.manual?.userId ?? this.fresh)!==user.id) return null
    const suggestion=this.suggestion
    this.cancelManual(); this.used=user.id; this.through=this.tick+pauseTurns; this.policyPause=false
    return suggestion
  }
}
