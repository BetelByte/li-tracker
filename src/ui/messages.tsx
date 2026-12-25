import { render } from 'preact'
import type { SpindleFrontendContext, SpindleMessageTagIntercept } from 'lumiverse-spindle-types'
import { CYOA_TAGS, type Settings, type StagedPick, type FrontendMessage } from '../shared'
import { Budget, readLocal, writeLocal } from './primitives'

const hidden = ['dashboard', 'hiddenplots', 'json']
const tags = ['scene', ...Object.values(CYOA_TAGS)]
const plain = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, k: string) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",nbsp:' '}[k] ?? '')).trim()
const parts = (s: string, tag: string) => [...s.matchAll(new RegExp(`<${tag}(?=\\s|>)([^>]*)>([\\s\\S]*?)</${tag}\\s*>`, 'gi'))]
function scenePart(s: string, name: string) {
  const paired = parts(s, name)[0]?.[2]
  const self = s.match(new RegExp(`<${name}\\s+[^>]*?(?:value|text)\\s*=\\s*(?:"([^"]*)"|'([^']*)')[^>]*/>`, 'i'))
  return plain(paired ?? self?.[1] ?? self?.[2] ?? '')
}
interface MessageCard { tag: string; content: string }
interface Entry { cards: Map<string, MessageCard>; root?: Element; selected?: string; busy?: boolean; error?: string }
export function mountMessages(ctx: SpindleFrontendContext, get: () => {chatId: string|null; settings: Settings; staged: StagedPick[]; canSend: boolean}, send: (m: FrontendMessage) => boolean) {
  const entries = new Map<string, Entry>()
  const canIntercept = typeof ctx.messages?.registerTagInterceptor === 'function'
  let active = true, queued = false
  let chatId: string | null = null
  const storageKey = (id: string) => `pick:${chatId}:${id}`
  const remove = (e: Entry) => { if (e.root) { render(null,e.root); ctx.dom.uninject(e.root); e.root = undefined } }
  function syncChat() {
    const next = ctx.getActiveChat().chatId
    if (next !== chatId) { entries.forEach(remove); entries.clear(); chatId = next }
  }
  async function choose(id: string, entry: Entry, title: string, major: boolean) {
    if (entry.busy || entry.selected || !get().canSend) return
    const composer = ctx.composer
    const draft = composer?.getState()
    if (!composer || !draft?.mounted || draft.chatId !== chatId) { entry.error = 'The chat composer is unavailable.'; refresh(); return }
    const key = storageKey(id)
    entry.busy = true; entry.error = undefined; refresh()
    try {
      if (major && !send({type:'record_major', choice:title, messageId:id})) throw new Error('Cannot record this crossroads choice.')
      composer.setText(title)
      await composer.send()
      entry.selected = title
      writeLocal(key, title)
    } catch (err) {
      const current = composer.getState()
      if (current.chatId === draft.chatId && current.text === title) composer.setText(draft.text)
      entry.error = String(err).includes('COMPOSER_BUSY') ? 'Wait for the current reply, then try again.' : 'The choice could not be sent.'
    } finally { entry.busy = false; refresh() }
  }
  function paint(id: string, entry: Entry, bubble: Element) {
    const model = get()
    const staged = model.chatId === chatId ? model.staged : []
    const used = staged.reduce((n,p) => n+p.cost,0)
    if (!model.settings.enabled) { remove(entry); return }
    const body = [...entry.cards.values()].map(({tag,content}) => {
      if (tag === 'scene') {
        const values = [['◷', scenePart(content,'datetime')],['☂',scenePart(content,'weather')],['⌖',scenePart(content,'location')]]
        return values.some(([,v]) => v) && <div key={tag} class="lit-msg-chips" aria-label="Scene">{values.filter(([,v]) => v).map(([icon,v]) => <span key={icon} class="lit-msg-chip"><span aria-hidden="true">{icon}</span>{v}</span>)}</div>
      }
      if (!model.settings.cyoa.enabled) return null
      const major = tag === CYOA_TAGS.major, multi = tag === CYOA_TAGS.multi
      if (major && !model.settings.cyoa.major) return null
      const picks = parts(content, major ? 'mchoice' : multi ? 'option' : 'choice').slice(0,12).map(([,attrs,text]) => {
        const raw = Number(attrs.match(/\bcost\s*=\s*["']?(\d+)/i)?.[1] ?? 1)
        return { title: plain(text), cost: raw >= 1 && raw <= 3 ? raw : 1 }
      }).filter(p => p.title)
      return picks.length > 0 && <section key={tag} class={`lit-cyoa ${major ? 'major' : multi ? 'multi' : ''}`}><h3 class="lit-cyoa-head">{major ? '◆ Crossroads' : multi ? '⊞ Stage your actions' : '↳ Choose your path'}{multi && <span class="lit-cyoa-right">{Math.max(0,3-used)} / 3 points left</span>}</h3>{multi && <Budget used={used} />}<div class="lit-cyoa-list">{picks.map((p,i) => {
        const stagedPick = multi && staged.find(s => s.title === p.title)
        return <button key={i} type="button" class={`lit-choice ${entry.selected === p.title ? 'picked' : ''}`} aria-pressed={multi ? !!stagedPick : undefined} disabled={!!entry.busy || !!entry.selected || (multi ? model.chatId !== chatId || (!stagedPick && used+p.cost > 3) : !model.canSend)} onClick={() => multi ? send({type:'stage_pick',pick:stagedPick || p,add:!stagedPick}) : void choose(id,entry,p.title,major)}><span class="lit-choice-n" aria-hidden="true">{i+1}</span><span class="lit-choice-text">{p.title}</span>{multi && <span class="lit-choice-cost">{p.cost} pt</span>}</button>
      })}</div>{multi && <p class="lit-cyoa-hint">Commit on your next message.</p>}{!multi && entry.selected && <p class="lit-cyoa-done">✓ Choice sent</p>}</section>
    }).filter(Boolean)
    if (!body.length) { remove(entry); return }
    entry.root ??= ctx.dom.inject(bubble, '')
    render(<div class="lit-scope lit-msg">{body}{entry.error && <p class="lit-banner danger" role="alert">{entry.error}</p>}</div>, entry.root)
  }
  function refresh() {
    if (queued || !active) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!active) return
      syncChat()
      for (const {messageId,element} of ctx.dom.listMessageElements()) {
        const e = entries.get(messageId)
        if (e) paint(messageId,e,element)
      }
    })
  }
  function receive(p: SpindleMessageTagIntercept) {
    syncChat()
    if (!p.messageId || !p.chatId || p.chatId !== chatId || p.isUser) return
    let e = entries.get(p.messageId)
    if (!e) { e = {cards:new Map(),selected:readLocal(storageKey(p.messageId), undefined)}; entries.set(p.messageId,e) }
    e.cards.set(p.tagName,{tag:p.tagName,content:p.content}); refresh()
  }
  const unsubscribe = canIntercept ? [...hidden, ...tags].map(tagName => ctx.messages.registerTagInterceptor({tagName, removeFromMessage:true}, hidden.includes(tagName) ? () => {} : receive)) : []
  unsubscribe.push(ctx.events.on('CHARACTER_MESSAGE_RENDERED', () => refresh()), ctx.events.on('CHAT_CHANGED', refresh))
  for (const event of ['MESSAGE_SWIPED','SWIPE_EDITED','MESSAGE_EDITED','MESSAGE_DELETED']) unsubscribe.push(ctx.events.on(event, p => {
    const data = p as {messageId?: string}
    const id = data?.messageId
    const e = id && entries.get(id)
    // Rebuild from host content on edits/swipes: tag delivery can be deduplicated.
    if (id && e) { remove(e); entries.delete(id) }
    if (id && event !== 'MESSAGE_DELETED') void loadRaw(id)
  }))
  async function loadRaw(id: string) {
    const requestedChat = ctx.getActiveChat().chatId
    if (!requestedChat) return
    try {
      const message = await ctx.messages.get?.(id)
      if (!active || requestedChat !== ctx.getActiveChat().chatId || !message || message.is_user) return
      for (const tag of tags) for (const [fullMatch,,content] of parts(message.content,tag)) receive({extensionId:'',attrs:{},tagName:tag,fullMatch,content,messageId:id,chatId:requestedChat})
    } catch { /* Older hosts may not permit message reads. */ }
  }
  if (!canIntercept) {
    const fallback = () => { for (const id of new Set(ctx.dom.listMessageElements().map(m => m.messageId))) if (!entries.has(id)) void loadRaw(id) }
    unsubscribe.push(ctx.events.on('CHARACTER_MESSAGE_RENDERED', fallback),ctx.events.on('CHAT_CHANGED',fallback)); fallback()
  }
  return {refresh, destroy() { active = false; unsubscribe.forEach(stop => stop()); entries.forEach(remove); entries.clear() }}
}
