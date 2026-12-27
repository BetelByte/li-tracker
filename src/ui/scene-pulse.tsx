import { useLayoutEffect } from 'preact/hooks'
import type { BackendMessage, FrontendMessage, ScenePulsePace, Settings } from '../shared'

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
const bands = {learning:'Learning · too few comparable turns', steady:'Steady · no push suggested', repeating:'Repeating · consider a small change'} as const

export function ScenePulse({chatId, mode, message, send, visit}:PulseView) {
  useLayoutEffect(()=>{ send({type:'get_scene_pulse',chatId}) },[chatId,mode,send,visit])
  const pulse = message?.chatId === chatId ? message.pulse : null
  return <section class="lit-card lit-pulse" aria-labelledby="lit-pulse-title">
    <h2 class="lit-card-title" id="lit-pulse-title">Scene Pulse</h2>
    <p class="lit-hint">This check compares recent exchanges. It does not rate the player or change the story by itself.</p>
    <div role="status" aria-atomic="true">{pulse ? <>
      <p class="lit-pulse-band">{bands[pulse.band]}</p>
      <div class="lit-pulse-gauge" aria-hidden="true">{(Object.keys(bands) as Array<keyof typeof bands>).map(band=><i key={band} data-active={pulse.band === band}/>)}</div>
      <p><strong>Why: </strong>{pulse.reason}</p>
      {pulse.suggestion && (mode==='observe' || pulse.pace==='auto') && <p><strong>Suggestion: </strong>{pulse.suggestion}</p>}
      {pulse.delivery && <p><strong>Delivery: </strong>{pulse.delivery}</p>}
      {pulse.queuedNote && <p><strong>Queued note: </strong>{pulse.queuedNote}</p>}
      {pulse.lastAdded && <p><strong>Last added to prompt (row {pulse.lastAdded.userIndex}): </strong>{pulse.lastAdded.note}</p>}
    </> : <p>Waiting for this chat’s pulse…</p>}</div>
    {mode==='nudge' && pulse && <label class="lit-field">Chat pace <select class="lit-select" style={{minHeight:44,maxWidth:'100%'}} value={pulse.pace} onChange={e=>send({type:'set_scene_pulse_pace',chatId,pace:e.currentTarget.value as ScenePulsePace})}>
      <option value="auto">Auto (default): repeating turns only</option><option value="hold">Hold the moment</option>
      <option value="advance">Advance one beat</option><option value="neutral">Neutral: no automatic direction</option>
    </select></label>}
    {mode === 'nudge' && pulse && <div class="lit-pulse-actions">
      <button type="button" class="lit-btn" onClick={()=>send({type:'snooze_scene_pulse',chatId})}>Pause 3 sends</button>
      <button type="button" class="lit-btn" onClick={()=>send({type:'request_scene_nudge',chatId})}>Direct next reply</button>
    </div>}
  </section>
}
