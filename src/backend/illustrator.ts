import type { SpindleAPI } from 'lumiverse-spindle-types'
import { AUTO_CAP, COOLDOWN_MS, contentRevision, scenePrompt, type IllustrationView, type IllustrationControl, type ImageProfileBinding, type ImageAssetChoice } from '../illustrations'
import type { Settings, TrackerState } from '../shared'
import { obj } from './state'
import { latestSavedUserBefore, savedUserTurn, storyRole } from './turn-gate'
import { dispatchImage, imageChoices, profileBinding, referenceSupport } from './image-provider'

const validId = (v:unknown):v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
const initial = ():Book => ({version:2,enabled:false,every:4,used:0,last:'Off. No automatic requests.',profile:null,reference:null,gallery:[],cursor:-1,count:0,chargedAt:0})
interface Book extends IllustrationView { version?:2; cursor:number; count:number; chargedAt:number; seen?:string[] }
interface Ticket { serial:number; target:string; content?:string; cancelled?:boolean }
const requiredPermissions = ['generation','chats','chat_mutation','image_gen'] as const
// During generation the host can edit a still-empty staging row. Check source
// eligibility here without requiring final reply text until ENDED.
const excluded = (m:Record<string,unknown>) => storyRole(m,{allowEmpty:true})!=='assistant' || !!obj(m.extra).image_gen
export function isNormalEvent(p:Record<string,unknown>) {
  return p.generationType === 'normal' && validId(p.generationId) && !p.isDryRun && !p.dryRun && !p.error && !p.errorCode && !p.aborted && !p.cancelled && !p.canceled && !p.backgroundSwipe && !p.extensionId && !p.impersonateDraft && !/^(aborted|cancell?ed|failed|error)$/i.test(String(p.finish_reason ?? '')) && obj(p.stop_details).type !== 'failed'
}

/** One queue and one durable attempt ledger per host user and chat. No scheduled retries or history replay. */
export class ChatIllustrator {
  private book?:Book
  private loading?:Promise<void>
  private writes = Promise.resolve()
  private serial = 0
  private busy = false
  private choices?:ImageAssetChoice[]
  private starts = new Map<string,Ticket>()
  private checking = new Map<string,Ticket>()
  private finished = new Set<string>()
  private running?:string
  constructor(private api:SpindleAPI, private uid:string, private chat:string, private publish:()=>void, private settings:()=>Settings) {}
  private get path() { return `illustrations/${this.chat}.json` }
  get view():IllustrationView|undefined {
    if (!this.book) return undefined
    const {enabled,every,used,last,profile,reference,gallery} = this.book
    const missing = [...requiredPermissions.filter(p=>!this.api.permissions.has(p)), ...(reference && !this.api.permissions.has('images') ? ['images'] : [])]
    const after=this.book.chargedAt+COOLDOWN_MS
    const progress=`${Math.max(1,every-this.book.count)} eligible replies until the next interval.`
    const readiness = !this.settings().enabled ? 'Tracking is off.' : missing.length ? `Missing permissions: ${missing.join(', ')}.` : !profile ? 'Bind an image profile first.' : !enabled ? 'Automatic requests are off.' : this.running ?? `Armed. ${progress}${after>Date.now() ? ` Cooldown ends at ${new Date(after).toISOString().slice(11,19)} UTC.` : ''}`
    return {enabled,every,used,last,profile,reference,gallery,choices:this.choices,readiness}
  }
  load() {
    return this.loading ??= this.api.userStorage.exists(this.path,this.uid).then(exists=>exists ? this.api.userStorage.getJson<Book>(this.path,{userId:this.uid}) : null).then(raw=>{
      // A damaged record must never fall back to fresh, automatic spending.
      if (!raw) this.book = initial()
      else if (typeof raw.enabled !== 'boolean' || !Number.isInteger(raw.used) || raw.used<0 || raw.used>AUTO_CAP || !Number.isInteger(raw.every) || raw.every<1 || raw.every>50 || !Number.isInteger(raw.cursor) || !Number.isInteger(raw.count) || !Number.isFinite(raw.chargedAt) || !Array.isArray(raw.gallery) || (raw.seen!==undefined && (!Array.isArray(raw.seen) || !raw.seen.every(validId))) || (raw.enabled && !validId(raw.profile?.id))) throw new Error('Invalid illustration record. Automatic requests are blocked.')
      else if (raw.version!==2) this.book={...raw,version:2,enabled:false,count:0,last:'Review automatic images: prompts can now use visible action from the reply. Confirm the destination and enable again.'}
      else this.book = { ...raw, last: /^(Queued|Generating):/.test(raw.last) ? 'Interrupted: the last reserved attempt was not retried.' : raw.last }
    }).catch(e=>{ this.loading=undefined; throw e })
  }
  private change(fn:(b:Book)=>Book|Promise<Book>) {
    const task = this.writes.then(async()=>{
      await this.load()
      const next = await fn(this.book!)
      if (next === this.book) return
      await this.api.userStorage.setJson(this.path,next,{userId:this.uid})
      this.book = next; this.publish()
    })
    this.writes = task.catch(()=>{}); return task
  }
  invalidate() { this.serial++; this.starts.clear() }
  private allowed() { return this.settings().enabled && requiredPermissions.every(p=>this.api.permissions.has(p)) }
  private async owned() {
    if (!this.api.permissions.has('chats') || (await this.api.chats.get(this.chat,this.uid))?.id !== this.chat) throw new Error('Cannot verify the chat owner.')
  }
  async control(m:IllustrationControl) {
    if (m.chatId !== this.chat) throw new Error('This chat has changed.')
    if (m.action === 'choices') {
      await this.owned(); this.choices=await imageChoices(this.api,this.uid,this.chat); this.publish();return
    }
    this.invalidate()
    await this.change(async b=>{
      if (m.action === 'pause') return {...b,enabled:false,count:0,last:'Paused. A request already sent can still complete.'}
      if (m.action === 'reset') {
        if (this.busy) throw new Error('Wait for the current image request before resetting the limit.')
        return {...b,enabled:false,count:0,used:0,last:'Limit reset. Automation is off.'}
      }
      if (m.action === 'interval') {
        if (!Number.isInteger(m.every) || m.every!<1 || m.every!>50) throw new Error('Choose an interval from 1 to 50 replies.')
        return {...b,enabled:false,count:0,every:m.every!,last:'Interval saved. Automation is off.'}
      }
      if (m.action === 'reference' && m.imageId==='') return {...b,enabled:false,count:0,reference:null,last:'Reference removed. Automation is off.'}
      await this.owned()
      if (!validId(m.connectionId)) throw new Error('Select an explicit image profile.')
      const conn=await this.api.imageGen.getConnection(m.connectionId,this.uid)
      if (!conn) throw new Error('The image profile is not available to this account.')
      const profile=profileBinding(conn)
      if (profile.revision !== m.revision) throw new Error('The profile changed. Refresh Image Studio and confirm the new profile.')
      if (m.action === 'bind') return {...b,profile,reference:null,enabled:false,count:0,last:'Profile bound. No reference selected. Automation is off.'}
      if (!b.profile || b.profile.id !== profile.id || b.profile.revision !== profile.revision) throw new Error('Bind the current profile first.')
      if (m.action === 'reference') {
        if (!referenceSupport(profile)) throw new Error('This profile does not support reference input in Image Studio.')
        const choice = this.choices?.find(x=>x.id===m.imageId)
        if (!choice || !(await this.api.images.get(choice.id,this.uid))) throw new Error('Select an available local image first.')
        return {...b,reference:choice,enabled:false,count:0,last:'Reference confirmed for this chat and profile. Automation is off.'}
      }
      if (m.action !== 'enable') throw new Error('Unknown illustration control.')
      if (!this.allowed()) throw new Error('Enable tracking and grant generation, chats, chat_mutation and image_gen.')
      if (b.reference && (!this.api.permissions.has('images') || !referenceSupport(profile))) throw new Error('Review the reference and grant images permission.')
      if (b.used >= AUTO_CAP) throw new Error('Reset the attempt limit first.')
      if (m.imageId !== (b.reference?.id??'') || b.every !== m.every) throw new Error('The reference or interval changed. Check the current values.')
      return {...b,enabled:true,count:0,last:`Enabled. Waiting for ${b.every} new assistant replies.`}
    })
  }
  async start(p:Record<string,unknown>) {
    // 1.3.0 stages an empty normal reply, then emits MESSAGE_EDITED as it finalizes it.
    // Other start shapes (including edit-and-send and extension-owned placeholders) are not eligible.
    if (!isNormalEvent(p) || !validId(p.targetMessageId) || p.targetSwipeId!==0 || !this.allowed()) return
    const id=String(p.generationId)
    if (this.finished.has(id) || this.starts.has(id)) return
    this.starts.set(id,{serial:this.serial,target:p.targetMessageId})
    if (this.starts.size>32) this.starts.delete(this.starts.keys().next().value!)
    await this.load()
  }
  staging(id:unknown) { return [...this.starts.values()].some(s=>s.target===id) }
  private terminal(generation:string) {
    this.finished.add(generation)
    if (this.finished.size>256) this.finished.delete(this.finished.values().next().value!)
  }
  stop(generation:string) {
    this.terminal(generation)
    this.starts.delete(generation)
    const ticket=this.checking.get(generation)
    if (ticket) ticket.cancelled=true
  }
  messageChanged(event:string,p:Record<string,unknown>) {
    const m=obj(p.message), id=m.id ?? p.messageId
    // Host finalization can issue more than one edit (e.g. macro resolution).
    // An extra-only edit after ENDED is not a new turn or a reason to cancel.
    for (const ticket of [...this.starts.values(),...this.checking.values()]) {
      if (ticket.target!==id) continue
      if (event!=='MESSAGE_EDITED' || m.swipe_id!==0 || excluded(m) || (ticket.content!==undefined && m.content!==ticket.content)) ticket.cancelled=true
    }
  }
  /** The public successful ENDED event follows the committed updateMessage().
   * Check the selected row independently of scanner mode, cadence, or success.
   * The event supplies a candidate, never permission to generate on its own. */
  async end(p:Record<string,unknown>,loadScene:()=>Promise<TrackerState>) {
    const generation=String(p.generationId), ticket=this.starts.get(generation)
    this.starts.delete(generation) // claim synchronously before any storage RPC
    if (ticket) this.terminal(generation)
    if (!ticket || ticket.target!==p.messageId || !isNormalEvent(p) || typeof p.content!=='string' || !p.content.trim()) return
    const messageId=ticket.target, content=p.content
    ticket.content=content; this.checking.set(generation,ticket)
    const current=()=>!ticket.cancelled && ticket.serial===this.serial && !!this.book?.enabled && this.allowed()
    let reserved=false, sent=false
    try {
      await this.load() // STARTED need not finish loading before ENDED arrives
      if (!this.book?.enabled || this.book.seen?.includes(messageId)) return
      if (!current()) { await this.skipped('the source, tracking or permissions changed'); return }
      await this.owned()
      const rows=this.api.host?.capabilities?.['chat-lean-messages-v1']
        ? await this.api.chat.getMessages(this.chat,{tail:32,light:true,includeExtra:true,ownMetadataOnly:true}) : await this.api.chat.getMessages(this.chat)
      const row=rows.find(m=>m.id===messageId)
      if (!row || row.chat_id!==this.chat || storyRole(row)!=='assistant' || row.content!==content || row.swipe_id!==0 || (row.swipes?.[0]!=null && row.swipes[0]!==content) || excluded(obj(row)) || !Number.isSafeInteger(row.index_in_chat)) {
        await this.skipped('the finalized assistant reply is no longer visible on its original swipe'); return
      }
      const hasUser=rows.some(m=>savedUserTurn(this.chat,m) && m.index_in_chat<row.index_in_chat)
      if (!hasUser && !(rows.length===32 && this.api.host?.capabilities?.['chat-lean-messages-v1'] && await latestSavedUserBefore(this.api,this.chat,row.index_in_chat))) {
        await this.skipped('no saved user turn precedes this reply in this chat'); return
      }
      const scene=await loadScene(), settings=this.settings()
      if (scene.chatId!==this.chat) throw new Error('Scene ownership mismatch.')
      const prompt=scenePrompt(scene,settings,content), source={messageId,swipeId:row.swipe_id,revision:await contentRevision(content)}
      const trigger='Finalized reply '+(row.index_in_chat+1)
      let run:{profile:ImageProfileBinding;reference:string|null}|undefined
      await this.change(b=>{
        if (!b.enabled || !b.profile || b.seen?.includes(messageId)) return b
        if (!current()) return {...b,last:'Skipped: the source or consent changed before reservation.'}
        const count=b.count+1, next={...b,count,seen:[...(b.seen ?? []),messageId]}
        if (count<b.every) return {...next,last:trigger+'. Waiting: '+count+' of '+b.every+' replies.'}
        next.count=0
        if (!prompt) return {...next,last:'Skipped: '+trigger+' has no usable visual facts.'}
        if (b.used>=AUTO_CAP) return {...next,enabled:false,last:'Paused: attempt limit reached.'}
        if (this.busy || Date.now()-b.chargedAt<COOLDOWN_MS) return {...next,last:'Skipped: '+trigger+' during an active request or 5-minute cooldown.'}
        run={profile:b.profile,reference:b.reference?.id??null}
        return {...next,used:b.used+1,chargedAt:Date.now(),last:'Queued: '+trigger+' reached the interval of '+b.every+'. Attempt '+(b.used+1)+'/'+AUTO_CAP+' reserved.'}
      })
      if (!run) return
      reserved=true; this.busy=true
      const {profile,reference}=run
      const guard=()=>{if (!current() || (reference && !this.api.permissions.has('images'))) throw new Error('Consent or source changed.')}
      guard()
      this.running='Generating: '+trigger+' · '+(reference?'confirmed reference':'text only')+'.'
      await this.change(b=>({...b,last:this.running!}))
      const result=await dispatchImage(this.api,this.uid,this.chat,profile,prompt,reference,()=>{guard();sent=true})
      if (!validId(result.imageId)) throw new Error('The host did not save an image.')
      const item={id:result.imageId,url:'/api/v1/image-gen/results/'+result.imageId,prompt,source,kind:'auto' as const}
      this.running=undefined
      // Once dispatched, save to this book and the captured revision even after navigation.
      await this.change(b=>({...b,enabled:b.enabled && b.used<AUTO_CAP,gallery:[item,...b.gallery.filter(i=>i.id!==item.id)],last:'Saved: '+trigger+'. '+b.used+'/'+AUTO_CAP+' attempts used.'}))
    } catch {
      this.running=undefined
      await this.change(b=>({...b,enabled:ticket.serial===this.serial ? false : b.enabled,last:'Failed: '+(!current()?'source or consent changed':sent?'the provider or host did not save the image':'could not verify the chat, source, bound profile or selected reference')+'. No retry or text-only fallback.'}))
    } finally {
      if (reserved) {this.busy=false;this.running=undefined}
      this.checking.delete(generation)
    }
  }
  private skipped(reason:string) { return this.change(b=>b.enabled ? {...b,last:'Skipped: '+reason+'. No image request.'} : b) }
  async saveManual(imageId:string,prompt:string) {
    if (!validId(imageId)) throw new Error('The host did not save an image.')
    const item={id:imageId,url:'/api/v1/image-gen/results/'+imageId,prompt:prompt.slice(0,1600),kind:'manual' as const}
    await this.change(b=>({...b,gallery:[item,...b.gallery.filter(i=>i.id!==imageId)]}))
  }
  async manual(prompt:string,profileId:string,revision:string,imageId:string,checkActive:()=>void=()=>{}) {
    await this.load(); const b=this.book!, serial=this.serial
    if (!imageId || b.reference?.id!==imageId || b.profile?.id!==profileId || b.profile?.revision!==revision) throw new Error('Reference consent changed. Review the current chat and profile.')
    await this.owned()
    return dispatchImage(this.api,this.uid,this.chat,b.profile,prompt,imageId,()=>{checkActive();if(serial!==this.serial || this.book?.reference?.id!==imageId || !this.api.permissions.has('images') || !this.api.permissions.has('chats')) throw new Error('Reference consent changed.')})
  }
}
