import { useEffect, useRef, useState } from 'preact/hooks'
import type { ScanStatus } from '../shared'
import type { PreviewControl, PreviewView } from './scan-preview'
import { canRetry, canStop, type ScanIntent } from './scan-status'

const phases: Record<ScanStatus['phase'], string> = {
  idle:'Starting scan', queued:'Scan queued', reading:'Reading chat', harvesting:'Reading story tags',
  preparing:'Preparing request', querying:'Waiting for model', merging:'Merging changes', saving:'Saving journal',
}
const routes = {rawStream:'Model override · stream', quietStream:'Connection profile · stream', raw:'Model override · buffered', quiet:'Connection profile · buffered'}
const outcomes = { completed:'Scan complete', stopped:'Scan stopped', timeout:'Scan timed out', error:'Scan failed', superseded:'Scan replaced' }
export function ScanStrip({scan, preview, previewAllowed, controlPreview, pending, ready, note, act, refresh}: {
  preview?:PreviewView; previewAllowed?:boolean; controlPreview?:PreviewControl; scan:ScanStatus; pending?:ScanIntent; ready:boolean; note?:string; act:(action:ScanIntent, scan:ScanStatus)=>void; refresh:()=>void
}) {
  const [now, tick] = useState(Date.now)
  const readStatus = useRef(refresh)
  readStatus.current = refresh
  // A dropped terminal event does not advance seq. Read the cached snapshot
  // after 15 s without progress. Never infer a timeout or retry a model call here.
  useEffect(()=>{
    if (!scan.running) return
    const timer=setInterval(()=>{if (!document.hidden) readStatus.current()},15_000)
    return ()=>clearInterval(timer)
  },[scan.chatId,scan.jobId,scan.runtimeId,scan.seq,scan.running])
  useEffect(()=>{
    if (!scan.running) return
    tick(Date.now()); const timer = setInterval(()=>tick(Date.now()),1000)
    return ()=>clearInterval(timer)
  },[scan.running,scan.startedAt])
  const seconds = Math.max(0,Math.floor((now-scan.startedAt)/1000))
  const status = pending === 'stop' ? 'Stopping scan…' : pending === 'retry' ? 'Requesting retry…' : scan.running ? (scan.phase==='querying' && scan.answerStarted ? 'Answer started · waiting for completion' : phases[scan.phase]) : scan.outcome ? outcomes[scan.outcome] : 'Scan failed'
  const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds/60)}m ${seconds%60}s`
  const stop = canStop(scan), retry = canRetry(scan)
  const frame=preview?.snapshot
  const previewStatus=preview?.complete ? 'Scan complete. This preview stays here until you close it.'
    : !frame ? 'Waiting for the preview connection. No reply yet.'
    : !frame.text && frame.mode==='buffered' ? 'This route does not send incremental text. Waiting for the completed response.'
    : !frame.text ? 'Waiting for visible JSON. The provider may buffer its response.' : frame.mode==='buffered' ? 'Buffered response.' : 'Visible model output.'
  return <div class="lit-scan-strip" aria-label="Scan controls" role="group">
    <div class="lit-scan-copy"><strong role="status">{status}</strong>
      {scan.running && <small>{scan.full===undefined ? '' : scan.full ? 'Full scan · ' : 'Recent scan · '}{scan.batch ? `Batch ${scan.batch} · ` : ''}{scan.startedAt ? `${elapsed} elapsed` : 'In progress'}</small>}
      {scan.running && scan.modelRoute && <small>{routes[scan.modelRoute]}</small>}
      {(stop || retry) && scan.modelRoute && <small>The provider can bill an accepted request even if you stop it.</small>}
      {!scan.running && retry && <small>{scan.outcome==='timeout' || scan.outcome==='stopped' ? 'The provider can still finish and bill an accepted request. ' : ''}No automatic retry.</small>}
    </div>
    {(stop || retry || pending) && <button type="button" class="lit-btn lit-scan-action" disabled={!!pending || (!stop && !ready)} onClick={()=>act(stop?'stop':'retry',scan)}>{pending==='stop' ? 'Stopping…' : pending==='retry' ? 'Retrying…' : stop ? 'Stop scan' : 'Retry scan'}</button>}
    {(note || (scan.running && seconds >= 30)) && <div class="lit-scan-help">{note || 'Still waiting for a scan update?'} <button type="button" onClick={refresh}>Check status</button></div>}
    {previewAllowed && scan.jobId && (scan.running || preview) && <div class="lit-scan-viewer">
      <button class="lit-btn sm" type="button" aria-expanded={!!preview} aria-controls={preview ? 'lit-scan-preview' : undefined} aria-describedby={!preview ? 'lit-scan-warning' : undefined} disabled={!!pending && !preview}
        onClick={()=>controlPreview?.(preview?'close':'open',scan,preview?.watchId)}>{preview ? 'Close preview' : 'View Live Response'}</button>
      <small id="lit-scan-warning">Raw output can reveal spoilers.</small>
      {preview && <section id="lit-scan-preview" aria-label="Raw scan preview">
        <small role="status">{frame?.batch ? `Batch ${frame.batch} · ` : ''}{previewStatus}</small>
        {!!frame?.text && <pre tabIndex={0} aria-label="Model output">{frame.text}</pre>}
        {frame?.truncated && <small>Showing the start of this batch only.</small>}
        {!preview.complete && <button class="lit-btn sm" type="button" disabled={!!pending} onClick={()=>controlPreview?.('reconnect',scan,preview.watchId)}>Reconnect preview</button>}
      </section>}
    </div>}
  </div>
}
