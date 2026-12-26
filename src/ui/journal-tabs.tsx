import { useLayoutEffect, useRef } from 'preact/hooks'
import type { RefObject } from 'preact'
import type { Settings } from '../shared'
import type { DetailTab } from './overview'

export type Tab = DetailTab|'Overview'|'Images'|'Gallery'|'CYOA'|'Settings'
export function journalTabs({enabled,trackers:t}:Settings):Tab[] {
  const sections:Record<DetailTab,boolean> = {Scene:t.scene || t.weather || t.outfits, Bonds:t.relationships, Secrets:t.secrets, Stats:t.stats || t.personaStats, NPCs:t.npcs, Plots:t.plots, Motives:t.motives, Ledger:t.ledger}
  return ['Overview', ...Object.keys(sections).filter(k=>enabled && sections[k as DetailTab]) as DetailTab[], 'CYOA','Images','Gallery','Settings']
}

// Move only this strip. scrollIntoView can also move the host chat or drawer.
function showTab(el:HTMLElement) {
  const strip = el.parentElement
  if (!strip) return
  const bounds = strip.getBoundingClientRect(), item = el.getBoundingClientRect()
  if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left - 2
  else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right + 2
}
export function JournalTabs({names, tab, choose, strip}: {names:Tab[]; tab:Tab; choose:(t:Tab)=>void; strip:RefObject<HTMLDivElement>}) {
  const drag = useRef<{id:number; x:number; scroll:number; moved:boolean}|null>(null)
  const suppressClick = useRef(false)
  useLayoutEffect(()=>{
    const el = strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!el) return
    showTab(el)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(()=>showTab(el))
    observer.observe(strip.current!); return ()=>observer.disconnect()
  },[tab, names.join('|')])
  const prev = names.indexOf(tab)-1, next = prev+2
  return <div class="lit-tab-bar">
    <button type="button" class="lit-step-tab" aria-label="Previous section" disabled={prev<0} onClick={()=>choose(names[prev])}>‹</button>
    <div ref={strip} class="lit-tabs" role="tablist" aria-label="Journal sections" aria-orientation="horizontal"
      onPointerDown={e=>{
        suppressClick.current=false
        if (e.pointerType === 'mouse' && e.button === 0) drag.current={id:e.pointerId,x:e.clientX,scroll:e.currentTarget.scrollLeft,moved:false}
      }} onPointerMove={e=>{
        const d=drag.current
        if (!d || d.id!==e.pointerId || !(e.buttons&1)) return
        const dx=e.clientX-d.x
        if (!d.moved && Math.abs(dx)<6) return
        d.moved=true; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.scrollLeft=d.scroll-dx
      }} onPointerUp={()=>{suppressClick.current=!!drag.current?.moved; drag.current=null}} onPointerCancel={()=>{drag.current=null}}
      onClickCapture={e=>{if(suppressClick.current && e.detail){e.preventDefault(); e.stopPropagation(); suppressClick.current=false}}}>
      {names.map((name,i)=><button key={name} type="button" role="tab" id={`lit-tab-${name}`} aria-selected={tab===name} aria-controls="lit-drawer-page" tabIndex={name===tab?0:-1} class="lit-tab" onClick={()=>choose(name)} onKeyDown={e=>{
        const pos=e.key==='Home'?0:e.key==='End'?names.length-1:e.key==='ArrowRight'?(i+1)%names.length:e.key==='ArrowLeft'?(i+names.length-1)%names.length:-1
        if(pos>=0){e.preventDefault(); e.stopPropagation(); choose(names[pos])}
      }}>{name}</button>)}
    </div>
    <button type="button" class="lit-step-tab" aria-label="Next section" disabled={next>=names.length} onClick={()=>choose(names[next])}>›</button>
  </div>
}
