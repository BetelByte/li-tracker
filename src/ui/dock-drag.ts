import { clamp, readLocal, writeLocal } from './primitives'

type Point = { x:number; y:number }
type Options = { key:string; defaultOffset?:number; onLayout?:(p:Point)=>void }
const fraction = (n:number) => clamp(n,0,1)

/** Each launcher has its own pointer, saved position, and reset. Store fractions
 * of the usable chat area, not offsets in a particular screen orientation. */
export function dockDrag(root:HTMLElement|undefined, options:Options, open:()=>void) {
  const viewport = window.visualViewport
  const saved = readLocal<Point|null>(options.key,null)
  let pos = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? {x:fraction(saved.x),y:fraction(saved.y)} : null
  let button:HTMLButtonElement|null = null, skipClick = false
  let drag:{id:number; start:Point; origin:Point; saved:Point|null; moved:boolean}|undefined

  function bounds() {
    if (!root || !button) return
    const r=root.getBoundingClientRect(), b=button.getBoundingClientRect(), style=getComputedStyle(root)
    const scale=root.offsetWidth ? r.width/root.offsetWidth || 1 : 1
    const inset=(v:string) => (parseFloat(v)||0)*scale
    const vx=viewport?.offsetLeft ?? 0, vy=viewport?.offsetTop ?? 0
    const chat=root.closest('[data-component="ChatView"]')?.getBoundingClientRect()
    const left=Math.max(r.left,vx+inset(style.paddingLeft))
    const right=Math.min(r.right,vx+(viewport?.width ?? window.innerWidth)-inset(style.paddingRight))-b.width
    const top=Math.max(chat?.top ?? 0,vy+inset(style.paddingTop))+6*scale
    const bottom=Math.min(r.top,vy+(viewport?.height ?? window.innerHeight)-inset(style.paddingBottom))-b.height
    return {r,scale,left,top,w:Math.max(0,right-left),h:Math.max(0,bottom-top),fits:right>=left && bottom>=top}
  }
  function point(b:{w:number;scale:number}):Point {
    return pos ?? {x:b.w ? fraction((options.defaultOffset ?? 0)*b.scale/b.w) : 0,y:1}
  }
  function layout() {
    const b=bounds(); if (!b || !button) return
    const p=point(b)
    button.style.visibility=b.fits ? '' : 'hidden'
    button.style.transform=`translate(${(b.left+b.w*p.x-b.r.left)/b.scale}px, ${(b.top+b.h*p.y-b.r.top)/b.scale}px)`
    options.onLayout?.(p)
  }
  function resetPosition() { pos=null; drag=undefined; writeLocal(options.key,pos); layout() }
  function move(e:PointerEvent) {
    if (!drag || drag.id!==e.pointerId) return
    const dx=e.clientX-drag.start.x, dy=e.clientY-drag.start.y
    if (!drag.moved && Math.hypot(dx,dy)<8) return
    const b=bounds(); if (!b) return
    drag.moved=true
    pos={x:b.w ? fraction(drag.origin.x+dx/b.w) : 0,y:b.h ? fraction(drag.origin.y+dy/b.h) : 1}
    layout()
  }
  function cancel(e?:PointerEvent) {
    if (!drag || (e && e.pointerId!==drag.id)) return
    pos=drag.saved; drag=undefined; skipClick=true; layout()
  }
  const props = {
    ref(el:HTMLButtonElement|null) { if (!el) cancel(); button=el; layout() },
    'aria-keyshortcuts':'Home',
    onPointerDown(e:PointerEvent) {
      if (e.button!==0 || !e.isPrimary || drag) return
      const b=bounds(); if (!b) return
      skipClick=false; drag={id:e.pointerId,start:{x:e.clientX,y:e.clientY},origin:point(b),saved:pos,moved:false}
      button?.setPointerCapture?.(e.pointerId)
    },
    onPointerMove:move, onPointerCancel:cancel, onLostPointerCapture:cancel,
    onPointerUp(e:PointerEvent) {
      if (!drag || drag.id!==e.pointerId) return
      move(e); skipClick=drag.moved; if (drag.moved) writeLocal(options.key,pos); drag=undefined
    },
    onKeyDown(e:KeyboardEvent) { if (e.key==='Home') { e.preventDefault(); resetPosition() } },
    onClick(e:MouseEvent) { if (!skipClick || e.detail===0) open(); skipClick=false },
  }
  const observer=typeof ResizeObserver==='function' ? new ResizeObserver(layout) : undefined
  function observe() {
    observer?.disconnect(); if (!root || !observer) return
    observer.observe(root)
    const chat=root.closest('[data-component="ChatView"]'), composer=chat?.querySelector('[data-component="InputArea"]')
    if (chat) observer.observe(chat); if (composer) observer.observe(composer)
  }
  const targets=[[window,'resize'],[viewport,'resize'],[viewport,'scroll']] as const
  for (const [target,event] of targets) target?.addEventListener(event,layout)
  observe()
  return {props,observe,layout,resetPosition,focus:()=>button?.focus({preventScroll:true}),destroy() {
    observer?.disconnect(); for (const [target,event] of targets) target?.removeEventListener(event,layout)
  }}
}
