import { useLayoutEffect } from 'preact/hooks'
import type { BackendMessage, FrontendMessage, Settings } from '../shared'

export type PulseMessage = Extract<BackendMessage, {type:'scene_pulse'}>
export function pulseEnabled(s:Settings) {
  return s.enabled && (s.scenePulseMode === 'observe' || s.scenePulseMode === 'nudge')
}
export interface PulseView {
  visit:number
  chatId:string
  mode:'observe'|'nudge'
  message?:PulseMessage
  send:(m:FrontendMessage)=>boolean
}
const bands = {learning:'Learning', steady:'Steady', repeating:'Repeating'} as const

export function ScenePulse({chatId, mode, message, send, visit}:PulseView) {
  useLayoutEffect(()=>{ send({type:'get_scene_pulse',chatId}) },[chatId,mode,send,visit])
  const pulse = message?.chatId === chatId ? message.pulse : null
  return <section class="lit-card lit-pulse" aria-labelledby="lit-pulse-title">
    <h2 class="lit-card-title" id="lit-pulse-title">Scene Pulse</h2>
    <div role="status" aria-atomic="true">{pulse ? <>
      <p class="lit-pulse-band">{bands[pulse.band]}</p>
      <div class="lit-pulse-gauge" aria-hidden="true">{(Object.keys(bands) as Array<keyof typeof bands>).map(band=><i key={band} data-active={pulse.band === band}/>)}</div>
      <p><strong>Why: </strong>{pulse.reason}</p>
      {pulse.suggestion && <p><strong>Suggestion: </strong>{pulse.suggestion}</p>}
      {pulse.delivery && <p><strong>Delivery: </strong>{pulse.delivery}</p>}
    </> : <p>Waiting for this chat’s pulse…</p>}</div>
    {mode === 'nudge' && pulse && <div class="lit-pulse-actions">
      <button type="button" class="lit-btn" onClick={()=>send({type:'snooze_scene_pulse',chatId})}>Keep this pace</button>
      <button type="button" class="lit-btn" onClick={()=>send({type:'request_scene_nudge',chatId})}>Nudge next reply</button>
    </div>}
  </section>
}
