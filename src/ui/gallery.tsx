import { useState } from 'preact/hooks'
import type { GalleryItem, IllustrationView } from '../illustrations'
import { Empty } from './primitives'

export function visibleStudio(currentChat:string|null, state:{chatId:string|null;hasUser:boolean;permissions:Record<string,boolean>;studio?:IllustrationView}, revoked:boolean, localManual?:(chat:string)=>unknown) {
  if (!currentChat || currentChat!==state.chatId || !state.hasUser || !state.permissions.chats || revoked || !state.studio) return
  // Staging stored manual result links only in this browser, keyed by chat.
  // Read them only after the backend verifies the owning account and chat. Do
  // not publish them to the server or trust a stored URL or source association.
  const old=localManual?.(currentChat), studio=state.studio
  if (!Array.isArray(old)) return studio
  const known=new Set(studio.gallery.map(item=>item.id)), gallery=[...studio.gallery]
  for (const entry of old) {
    const id=entry?.id, url=resultUrl(id)
    if (!url || known.has(id)) continue
    known.add(id); gallery.push({id,url,kind:'manual',prompt:typeof entry.prompt==='string' ? entry.prompt.slice(0,1600) : ''})
  }
  return gallery.length===studio.gallery.length ? studio : {...studio,gallery}
}

export function resultUrl(id: unknown) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `/api/v1/image-gen/results/${id}` : undefined
}

export function Gallery({images,error}: {images?: GalleryItem[];error?:string}) {
  const [selected, select] = useState<string>()
  const [failed, fail] = useState<string>()
  if (error) return <p role="alert" class="lit-banner danger">{error}</p>
  if (!images) return <p role="status">Waiting for this chat’s gallery…</p>
  const saved = images.filter(item => resultUrl(item?.id))
  const image = saved.find(item => item.id === selected) ?? saved[0]
  if (!image) return <Empty title="No saved images" hint="Images saved for this chat will appear here." />
  return <article class="lit-card lit-col"><h2 class="lit-card-title">Chat gallery</h2>
    <div class="lit-img-preview">{failed === image.id ? <p role="status">This image could not be loaded.</p> :
      <img src={resultUrl(image.id)} alt={image.prompt || 'Saved illustration'} onError={() => fail(image.id)} />}</div>
    {image.kind && <span>{image.kind === 'auto' ? 'Automatic' : 'Manual'} illustration</span>}
    {image.prompt && <p class="lit-hint">{image.prompt}</p>}
    <div class="lit-gallery">{saved.map((item,i) => <button key={item.id} type="button" aria-label={`View image ${i+1}`} aria-pressed={item.id === image.id}
      onClick={() => {select(item.id);fail(undefined)}}><img src={resultUrl(item.id)} alt="" loading="lazy" /></button>)}</div>
  </article>
}
