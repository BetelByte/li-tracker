import type { SpindleAPI } from 'lumiverse-spindle-types'
import { AUTO_CAP, COOLDOWN_MS, scenePrompt, type IllustrationView, type IllustrationControl, type ImageProfileBinding, type ImageAssetChoice } from '../illustrations'
import type { Settings, TrackerState } from '../shared'
import type { Turn } from './scan'
import { dispatchImage, imageChoices, profileBinding, referenceSupport } from './image-provider'

const validId = (v:unknown):v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v)
const initial = ():Book => ({enabled:false,every:4,used:0,last:'Off. No automatic requests.',profile:null,reference:null,gallery:[],cursor:-1,count:0,chargedAt:0})
interface Book extends IllustrationView { cursor:number; count:number; chargedAt:number }
export function isNormalEvent(p:Record<string,unknown>) {
  return p.generationType === 'normal' && validId(p.generationId) && !p.isDryRun && !p.dryRun && !p.error && !p.errorCode && !p.aborted && !p.cancelled && !p.canceled && !p.backgroundSwipe && !p.extensionId
}

/** One queue and one durable attempt ledger per host user and chat. No scheduled retries or history replay. */
export class ChatIllustrator {
  private book?:Book
  private loading?:Promise<void>
  private writes = Promise.resolve()
  private serial = 0
  private busy = false
  private choices?:ImageAssetChoice[]
  private starts = new Map<string,{serial:number;target:string}>()
  private pending = new Map<string,{generation:string;content:string;serial:number}>()
  constructor(private api:SpindleAPI, private uid:string, private chat:string, private publish:()=>void, private settings:()=>Settings) {}
  private get path() { return `illustrations/${this.chat}.json` }
  get view():IllustrationView|undefined {
    if (!this.book) return undefined
    const {enabled,every,used,last,profile,reference,gallery} = this.book
    return {enabled,every,used,last,profile,reference,gallery,choices:this.choices}
  }
  load() {
    return this.loading ??= this.api.userStorage.exists(this.path,this.uid).then(exists=>exists ? this.api.userStorage.getJson<Book>(this.path,{userId:this.uid}) : null).then(raw=>{
      // A damaged record must never fall back to fresh, automatic spending.
      if (!raw) this.book = initial()
      else if (typeof raw.enabled !== 'boolean' || !Number.isInteger(raw.used) || raw.used<0 || raw.used>AUTO_CAP || !Number.isInteger(raw.every) || raw.every<1 || raw.every>50 || !Number.isInteger(raw.cursor) || !Number.isInteger(raw.count) || !Number.isFinite(raw.chargedAt) || !Array.isArray(raw.gallery) || (raw.enabled && !validId(raw.profile?.id))) throw new Error('Invalid illustration record. Automatic requests are blocked.')
      else this.book = raw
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
  invalidate() { this.serial++; this.starts.clear(); this.pending.clear() }
  private allowed() { return this.settings().enabled && (['image_gen','chats','chat_mutation','generation'] as const).every(p=>this.api.permissions.has(p)) }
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
    this.starts.set(String(p.generationId),{serial:this.serial,target:p.targetMessageId})
    if (this.starts.size>32) this.starts.delete(this.starts.keys().next().value!)
    await this.load()
  }
  staging(id:unknown) { return [...this.starts.values()].some(s=>s.target===id) }
  stop(id:string) { this.starts.delete(id); for(const [key,p] of this.pending) if(p.generation===id) this.pending.delete(key) }
  end(p:Record<string,unknown>) {
    const gen=String(p.generationId), start=this.starts.get(gen); this.starts.delete(gen)
    if (!start || start.target!==p.messageId || start.serial!==this.serial || !isNormalEvent(p) || !validId(p.messageId) || typeof p.content!=='string' || !p.content.trim() || !this.allowed() || !this.book?.enabled) return
    this.pending.set(p.messageId,{serial:start.serial,generation:gen,content:p.content}); if(this.pending.size>100) this.pending.delete(this.pending.keys().next().value!)
  }
  /** Called after a successful ordinary scan, never after forced/edit scans. Match committed content and selected swipe. */
  async scanned(state:TrackerState,turns:Turn[],counted:readonly string[]) {
    const matched = turns.filter(t=>{const p=this.pending.get(t.id); return p && counted.includes(t.id) && p.serial===this.serial && t.role==='assistant' && p.content===t.content && (t.swipe_id??0)===0 && Number.isSafeInteger(t.index_in_chat)})
    for (const id of counted) this.pending.delete(id)
    if (!matched.length) return
    const serial=this.serial, prompt=scenePrompt(state,this.settings())
    let run: {profile:ImageProfileBinding; reference:string|null}|undefined
    await this.change(b=>{
      if (!b.enabled || !b.profile || !this.allowed() || serial!==this.serial) return b
      const fresh=matched.filter(t=>t.index_in_chat!>b.cursor)
      if (!fresh.length) return b
      const now=Date.now(), count=b.count+fresh.length, next={...b,cursor:Math.max(...fresh.map(t=>t.index_in_chat!)),count}
      if (count<b.every) return {...next,last:`Waiting: ${count} of ${b.every} new replies.`}
      next.count=0
      if (!prompt) return {...next,last:'Skipped: no visible scene facts.'}
      if (b.used>=AUTO_CAP) return {...next,enabled:false,last:'Paused: attempt limit reached.'}
      if (this.busy || now-b.chargedAt<COOLDOWN_MS) return {...next,last:'Skipped: request in progress or 5-minute cooldown.'}
      run={profile:b.profile,reference:b.reference?.id??null}
      // Reserve before RPC, even if the worker dies or a response is lost.
      return {...next,used:b.used+1,chargedAt:now,last:`Reserved attempt ${b.used+1}/${AUTO_CAP}. An interrupted request is not retried.`}
    })
    if (!run) return
    const {profile,reference}=run
    this.busy=true
    try {
      await this.owned()
      const guard=()=>{ if (serial!==this.serial || !this.book?.enabled || !this.allowed()) throw new Error('Automation was paused or the chat changed.') }
      guard()
      const result=await dispatchImage(this.api,this.uid,this.chat,profile,prompt,reference,guard)
      if (!validId(result.imageId)) throw new Error('The host did not save an image.')
      const item={id:result.imageId,url:`/api/v1/image-gen/results/${result.imageId}`,prompt}
      await this.change(b=>({...b,enabled:b.enabled && b.used<AUTO_CAP,gallery:[item,...b.gallery.filter(i=>i.id!==item.id)].slice(0,18),last:`Image saved. ${b.used}/${AUTO_CAP} attempts used.${b.used>=AUTO_CAP?' Paused at limit.':!b.enabled?' Automation is paused.':''}`}))
    } catch (e) {
      // Provider text can contain request payloads, endpoints or keys; never store it in the gallery.
      await this.change(b=>({...b,enabled:false,last:`Paused: ${serial!==this.serial?'request superseded':'request failed; check the bound profile, model, reference and permissions'}. No retry. ${b.used}/${AUTO_CAP} attempts used.`}))
    } finally { this.busy=false }
  }
  async saveManual(imageId:string,prompt:string) {
    if (!validId(imageId)) return
    const item={id:imageId,url:`/api/v1/image-gen/results/${imageId}`,prompt:prompt.slice(0,1600)}
    await this.change(b=>({...b,gallery:[item,...b.gallery.filter(i=>i.id!==imageId)].slice(0,18)}))
  }
  discard(ids:readonly string[]) { for (const id of ids) this.pending.delete(id) }
  async manual(prompt:string,profileId:string,revision:string,imageId:string) {
    await this.load(); const b=this.book!, serial=this.serial
    if (!imageId || b.reference?.id!==imageId || b.profile?.id!==profileId || b.profile?.revision!==revision) throw new Error('Reference consent changed. Review the current chat and profile.')
    await this.owned()
    return dispatchImage(this.api,this.uid,this.chat,b.profile,prompt,imageId,()=>{if(serial!==this.serial || this.book?.reference?.id!==imageId) throw new Error('Reference consent changed.')})
  }
}
