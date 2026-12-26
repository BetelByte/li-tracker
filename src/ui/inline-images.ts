import type { SpindleFrontendContext } from 'lumiverse-spindle-types'
import { contentRevision, type GalleryItem } from '../illustrations'
import { resultUrl } from './gallery'

type Message = { id:string; chat_id:string; is_user:boolean; swipe_id:number; content:string; swipes?: (string|null)[] }
type View = { chatId:string|null; images?:GalleryItem[] }
export async function matchingImage(chat:string, id:string, message:Message|null, images:GalleryItem[]) {
  if (!message || message.chat_id !== chat || message.id !== id || message.is_user !== false || !Number.isSafeInteger(message.swipe_id) || message.swipe_id < 0) return
  const candidates = images.filter(item => resultUrl(item?.id) && item.source?.messageId === id && item.source.swipeId === message.swipe_id)
  // useMessageCard renders message.content on a settled selection. Never
  // recover missing content from an alternate swipe or formatted DOM text.
  const content = message.content
  if (!candidates.length || typeof content !== 'string') return
  const revision = await contentRevision(content)
  return candidates.find(item => item.source!.revision === revision)
}

// The only producer of roots is the host decorator in messages.tsx.
export function mountInlineImages(ctx:SpindleFrontendContext, view:()=>View) {
  const roots = new Map<HTMLElement,string>(), placed = new Map<HTMLElement, HTMLImageElement>()
  let generation = 0, disposed = false, queued = false
  const remove = (root:HTMLElement) => {placed.get(root)?.remove();placed.delete(root)}
  async function refresh() {
    if (disposed) return
    const token = ++generation, {chatId,images} = view()
    const ids = new Set((images ?? []).filter(i=>resultUrl(i?.id) && i.source).map(i=>i.source!.messageId))
    const slots = [...roots].filter(([,id])=>ids.has(id))
    for (const [root,id] of roots) if (!ids.has(id) || chatId !== ctx.getActiveChat().chatId) remove(root)
    if (!chatId || chatId !== ctx.getActiveChat().chatId || !images || !slots.length) return
    const messages = ctx.messages as typeof ctx.messages & {getRecent?(n:number):Message[]}
    const chats = ctx.chats as typeof ctx.chats & {getMessages?(chat:string,options:{limit:number;tail:boolean}):Promise<{data:Message[]}>}
    const recent = messages.getRecent?.(200) ?? []
    // 1.3 getMessages exposes limit/tail, not an offset. Share one head page
    // per refresh if neither the store nor a keyed message read has the row.
    let page:Promise<{data:Message[]}>|undefined
    await Promise.all(slots.map(async ([root,id]) => {
      let image:GalleryItem|undefined
      try {
        let msg = recent.find(m=>m.id===id) ?? await messages.get?.(id)
        if (!msg && chats?.getMessages && token === generation) {
          page ??= chats.getMessages(chatId,{limit:200,tail:false})
          msg = (await page).data.find(m=>m.id===id) ?? null
        }
        image = await matchingImage(chatId,id,msg ?? null,images)
      } catch { /* Missing read permission or digest: gallery only. */ }
      if (token !== generation || roots.get(root) !== id) return
      if (!image || ctx.getActiveChat().chatId !== chatId || view().chatId !== chatId) {remove(root);return}
      if (placed.get(root)?.dataset.resultId === image.id) return
      remove(root)
      const img = root.ownerDocument.createElement('img');img.className='lit-inline-image';img.dataset.resultId=image.id
      img.loading='lazy';img.alt='Scene illustration';img.src=resultUrl(image.id)!
      placed.set(root,img);root.appendChild(img)
    }))
  }
  const update = () => {void refresh().catch(()=>{for (const root of placed.keys()) remove(root)})}
  const stops=['MESSAGE_SWIPED','SWIPE_EDITED','MESSAGE_EDITED','MESSAGE_DELETED','CHARACTER_MESSAGE_RENDERED','CHAT_CHANGED','CHAT_SWITCHED'].map(e=>ctx.events.on(e,update))
  return {refresh:update,attach(root:HTMLElement,id:string){
    roots.set(root,id)
    if (!queued) {queued=true;queueMicrotask(()=>{queued=false;update()})}
    return ()=>{roots.delete(root);remove(root)}
  },destroy(){disposed=true;generation++;stops.forEach(off=>off());for(const root of placed.keys()) remove(root);roots.clear()}}
}
