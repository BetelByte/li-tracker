import { render } from 'preact'
import type { SpindleDrawerTabHandle, SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types'
import { mark, readLocal, writeLocal } from './primitives'
import { dockDrag } from './dock-drag'

export function mountLauncher(ctx: SpindleFrontendContext, tab: SpindleDrawerTabHandle, changed: () => void, root: HTMLElement|undefined, overview: () => void) {
  const events = ctx.ui.events
  let enabled = readLocal('journal-launcher', true), action: SpindleInputBarActionHandle | undefined
  let openedFromChat = false, focusFrame = 0
  const off: Array<() => void> = []
  function open() {
    if (!ctx.getActiveChat().chatId) return
    openedFromChat = true
    tab.activate(); overview()
  }
  const drag = dockDrag(root,{key:'journal-compass-position',onLayout:p=>root?.toggleAttribute('data-near-choices', p.x>0.5 && p.y>0.4)},open)
  function refresh() {
    if (!root) return
    const visible = enabled && !!ctx.getActiveChat().chatId && !events?.getKeyboardState?.().visible && !events?.getDrawerState?.().open
    render(visible ? <button {...drag.props} type="button" class="lit-scope lit-launcher lit-compass" aria-label="Open Li-Tracker journal" title="Open journal · Drag to move · Home to reset"
      dangerouslySetInnerHTML={{__html:mark}}/> : null,root)
    drag.layout()
  }
  try { action = ctx.ui.registerInputBarAction({id:'open-journal', label:'Open Li-Tracker journal', iconSvg:mark}); off.push(action.onClick(open)) } catch { /* Drawer still available. */ }
  if (events?.onKeyboardChange) off.push(events.onKeyboardChange(refresh))
  if (events?.onDrawerChange) off.push(events.onDrawerChange(({open}) => {
    refresh()
    if (!open && openedFromChat) {
      openedFromChat=false; cancelAnimationFrame(focusFrame)
      focusFrame=requestAnimationFrame(drag.focus)
    }
  }))
  off.push(ctx.events.on('CHAT_CHANGED',()=>{drag.observe(); refresh()}))
  refresh()
  return {refresh, resetPosition:drag.resetPosition, get enabled() { return enabled },
    setEnabled(value:boolean) { enabled=value; writeLocal('journal-launcher',value); refresh(); changed() },
    destroy() { off.forEach(fn=>fn()); drag.destroy(); action?.destroy(); cancelAnimationFrame(focusFrame); if(root) render(null,root) },
  }
}
