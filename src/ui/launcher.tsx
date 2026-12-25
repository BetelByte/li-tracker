import { render } from 'preact'
import type { SpindleDrawerTabHandle, SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types'
import { clamp, mark, readLocal, writeLocal } from './primitives'

type Point = {x:number; y:number}
const defaultPoint = {x:0, y:1}, positionKey = 'journal-compass-position'
const fraction = (n:number) => clamp(n,0,1)
const restored = (p:Point|null) => p && Number.isFinite(p.x) && Number.isFinite(p.y) ? {x:fraction(p.x),y:fraction(p.y)} : defaultPoint

export function mountLauncher(ctx: SpindleFrontendContext, tab: SpindleDrawerTabHandle, changed: () => void, root: HTMLElement|undefined, overview: () => void) {
  const events = ctx.ui.events, viewport = window.visualViewport
  let enabled = readLocal('journal-launcher', true), pos = restored(readLocal(positionKey,defaultPoint))
  let action: SpindleInputBarActionHandle | undefined, button: HTMLButtonElement|null = null
  let openedFromChat = false, focusFrame = 0, skipClick = false
  let drag: {id:number; start:Point; origin:Point; moved:boolean} | undefined
  const off: Array<() => void> = []
  function open() {
    if (!ctx.getActiveChat().chatId) return
    openedFromChat = true
    overview(); tab.activate()
    cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      const picker = tab.root.querySelector<HTMLElement>('.lit-section-picker select')
      const target = picker?.offsetWidth ? picker : tab.root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      target?.focus({preventScroll:true})
    })
  }
  // Use the dock (not the bottom of the window) as the lower limit. Preserve
  // fractions, not pixels, so rotation and a growing composer do not strand it.
  function bounds() {
    if (!root || !button) return
    const r = root.getBoundingClientRect(), b = button.getBoundingClientRect(), style = getComputedStyle(root)
    const scale = root.offsetWidth ? r.width/root.offsetWidth || 1 : 1
    const inset = (v:string) => (parseFloat(v)||0)*scale
    const vx = viewport?.offsetLeft ?? 0, vy = viewport?.offsetTop ?? 0
    const chat = root.closest('[data-component="ChatView"]')?.getBoundingClientRect()
    const left = Math.max(r.left, vx+inset(style.paddingLeft))
    const right = Math.min(r.right, vx+(viewport?.width ?? window.innerWidth)-inset(style.paddingRight))-b.width
    const top = Math.max(chat?.top ?? 0, vy+inset(style.paddingTop)) + 6*scale
    const bottom = Math.min(r.top,vy+(viewport?.height ?? window.innerHeight)-inset(style.paddingBottom))-b.height
    return {r,scale,left,top,w:Math.max(0,right-left),h:Math.max(0,bottom-top),fits: right>=left && bottom>=top}
  }
  function layout() {
    const b = bounds(); if (!b || !button) return
    button.style.visibility = b.fits ? '' : 'hidden'
    root?.toggleAttribute('data-near-choices', pos.x>0.5 && pos.y>0.4)
    button.style.transform = `translate(${(b.left+b.w*pos.x-b.r.left)/b.scale}px, ${(b.top+b.h*pos.y-b.r.top)/b.scale}px)`
  }
  function savePosition() { writeLocal(positionKey,pos) }
  function resetPosition() { pos=defaultPoint; savePosition(); layout() }
  function move(e:PointerEvent) {
    if (!drag || drag.id!==e.pointerId) return
    const dx=e.clientX-drag.start.x, dy=e.clientY-drag.start.y
    if (!drag.moved && Math.hypot(dx,dy)<8) return
    drag.moved=true
    const b=bounds(); if (!b) return
    pos={x:b.w ? fraction(drag.origin.x+dx/b.w) : 0, y:b.h ? fraction(drag.origin.y+dy/b.h) : 1}
    layout()
  }
  function cancel() { if (drag) { pos=drag.origin; drag=undefined; skipClick=true; layout() } }
  function refresh() {
    if (!root) return
    const visible = enabled && !!ctx.getActiveChat().chatId && !events?.getKeyboardState?.().visible && !events?.getDrawerState?.().open
    if (!visible) cancel()
    render(visible ? <button ref={el=>{button=el}} type="button" class="lit-scope lit-launcher lit-compass" aria-label="Open Li-Tracker journal" aria-keyshortcuts="Home" title="Open journal · Drag to move · Home to reset"
      onPointerDown={e=>{ if (e.button!==0 || e.isPrimary===false || drag) return; skipClick=false; drag={id:e.pointerId,start:{x:e.clientX,y:e.clientY},origin:pos,moved:false}; e.currentTarget.setPointerCapture?.(e.pointerId) }}
      onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onPointerUp={e=>{ if (!drag || e.pointerId!==drag.id) return; move(e); skipClick=drag.moved; if (drag.moved) savePosition(); drag=undefined }}
      onKeyDown={e=>{ if (e.key==='Home') { e.preventDefault(); resetPosition() } }}
      onClick={e=>{if (!skipClick || e.detail===0) open(); skipClick=false}} dangerouslySetInnerHTML={{__html:mark}}/> : null,root)
    layout()
  }
  try { action = ctx.ui.registerInputBarAction({id:'open-journal', label:'Open Li-Tracker journal', iconSvg:mark}); off.push(action.onClick(open)) } catch { /* Drawer still available. */ }
  if (events?.onKeyboardChange) off.push(events.onKeyboardChange(refresh))
  if (events?.onDrawerChange) off.push(events.onDrawerChange(({open}) => {
    refresh()
    if (!open && openedFromChat) {
      openedFromChat=false; cancelAnimationFrame(focusFrame)
      focusFrame=requestAnimationFrame(()=>button?.focus({preventScroll:true}))
    }
  }))
  const observer = typeof ResizeObserver==='function' ? new ResizeObserver(layout) : undefined
  function observe() {
    observer?.disconnect(); if (!root || !observer) return
    observer.observe(root)
    const chat=root.closest('[data-component="ChatView"]'), composer=chat?.querySelector('[data-component="InputArea"]')
    if (chat) observer.observe(chat); if (composer) observer.observe(composer)
  }
  off.push(ctx.events.on('CHAT_CHANGED',()=>{observe(); refresh()}))
  for (const [target,event] of [[window,'resize'],[viewport,'resize'],[viewport,'scroll']] as const) {
    target?.addEventListener(event,layout); off.push(()=>target?.removeEventListener(event,layout))
  }
  observe(); refresh()
  return {refresh, resetPosition, get enabled() { return enabled },
    setEnabled(value:boolean) { enabled=value; writeLocal('journal-launcher',value); refresh(); changed() },
    destroy() { off.forEach(fn=>fn()); observer?.disconnect(); action?.destroy(); cancelAnimationFrame(focusFrame); if(root) render(null,root) },
  }
}
