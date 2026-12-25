import type { SpindleFrontendContext } from 'lumiverse-spindle-types'

/** One supported host placement. Both controls have zero layout height. The
 * host keeps this mount above the composer and reattaches it on chat changes. */
export function mountChatDock(ctx: SpindleFrontendContext) {
  try {
    const mount = ctx.ui.mount('chat_bottom_dock')
    const compass = document.createElement('div'), choices = document.createElement('div')
    compass.className = 'lit-compass-slot'; choices.className = 'lit-choices-slot'
    mount.append(compass, choices)
    return {compass, choices, destroy() {compass.remove(); choices.remove()}}
  } catch { return undefined } // Inline cards, Extras, and the drawer still work.
}
