import { render } from 'preact'
import type { SpindleDrawerTabHandle, SpindleFrontendContext, SpindleInputBarActionHandle } from 'lumiverse-spindle-types'
import { mark, readLocal, writeLocal } from './primitives'

/** The 1.3.0 chat bottom dock follows the composer. It unmounts with ChatView.
 * Neither this mount nor the Extras action requires ui_panels. */
export function mountLauncher(ctx: SpindleFrontendContext, tab: SpindleDrawerTabHandle, changed: () => void) {
  const events = ctx.ui.events
  const mobile = window.matchMedia('(max-width: 768px)')
  let enabled = readLocal('journal-launcher', true)
  let root: Element | undefined, action: SpindleInputBarActionHandle | undefined
  let openedFromChat = false, focusFrame = 0
  const off: Array<() => void> = []
  function open() {
    if (!ctx.getActiveChat().chatId) return
    openedFromChat = true
    tab.activate()
    cancelAnimationFrame(focusFrame)
    focusFrame = requestAnimationFrame(() => {
      const picker = tab.root.querySelector<HTMLElement>('.lit-section-picker select')
      const target = picker?.offsetWidth ? picker : tab.root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      target?.focus({preventScroll:true})
    })
  }
  function refresh() {
    if (!root) return
    const visible = enabled && mobile.matches && !!ctx.getActiveChat().chatId && !events?.getKeyboardState?.().visible && !events?.getDrawerState?.().open
    render(visible ? <button type="button" class="lit-scope lit-launcher" aria-label="Open Li-Tracker journal" title="Open Li-Tracker journal" onClick={open} dangerouslySetInnerHTML={{__html:mark}} /> : null, root)
  }
  // Keep the 2 placements independent. If the mount or action is unavailable
  // (older host, placement limit), the other entry and sidebar still work.
  try {
    root = ctx.ui.mount('chat_bottom_dock')
    root.classList.add('lit-launcher-slot')
  } catch { /* No floating button on this host. */ }
  try {
    action = ctx.ui.registerInputBarAction({id:'open-journal', label:'Open Li-Tracker journal', iconSvg:mark})
    off.push(action.onClick(open))
  } catch { /* The journal is still a normal drawer tab. */ }
  if (events?.onKeyboardChange) off.push(events.onKeyboardChange(refresh))
  if (events?.onDrawerChange) off.push(events.onDrawerChange(({open}) => {
    refresh()
    if (!open && openedFromChat) {
      openedFromChat = false
      cancelAnimationFrame(focusFrame)
      focusFrame = requestAnimationFrame(() => root?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true}))
    }
  }))
  mobile.addEventListener('change', refresh)
  refresh()
  return {
    refresh,
    get enabled() { return enabled },
    setEnabled(value: boolean) { enabled = value; writeLocal('journal-launcher', value); refresh(); changed() },
    destroy() {
      mobile.removeEventListener('change', refresh); off.forEach(fn => fn()); action?.destroy(); cancelAnimationFrame(focusFrame)
      if (root) { render(null,root); root.classList.remove('lit-launcher-slot') }
    },
  }
}
