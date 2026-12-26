import { useEffect, useState } from 'preact/hooks'
import type { ScanStatus } from '../shared'
import { canRetry, canStop, type ScanIntent } from './scan-status'

const phases: Record<ScanStatus['phase'], string> = {
  idle:'Starting scan', queued:'Scan queued', reading:'Reading chat', harvesting:'Reading story tags',
  preparing:'Preparing request', querying:'Waiting for model', merging:'Merging changes', saving:'Saving journal',
}
const outcomes = { completed:'Scan complete', stopped:'Scan stopped', timeout:'Scan timed out', error:'Scan failed', superseded:'Scan replaced' }
export function ScanStrip({scan, pending, ready, note, act, refresh}: {
  scan:ScanStatus; pending?:ScanIntent; ready:boolean; note?:string; act:(action:ScanIntent, scan:ScanStatus)=>void; refresh:()=>void
}) {
  const [now, tick] = useState(Date.now)
  useEffect(()=>{
    if (!scan.running) return
    tick(Date.now()); const timer = setInterval(()=>tick(Date.now()),1000)
    return ()=>clearInterval(timer)
  },[scan.running,scan.startedAt])
  const seconds = Math.max(0,Math.floor((now-scan.startedAt)/1000))
  const status = pending === 'stop' ? 'Stopping scan…' : pending === 'retry' ? 'Requesting retry…' : scan.running ? phases[scan.phase] : scan.outcome ? outcomes[scan.outcome] : 'Scan failed'
  const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds/60)}m ${seconds%60}s`
  const stop = canStop(scan), retry = canRetry(scan)
  return <div class="lit-scan-strip" aria-label="Scan controls" role="group">
    <div class="lit-scan-copy"><strong role="status">{status}</strong>
      {scan.running && <small>{scan.batch ? `Batch ${scan.batch} · ` : ''}{scan.startedAt ? `${elapsed} elapsed` : 'In progress'}</small>}
      {!scan.running && retry && <small>{scan.outcome==='timeout' || scan.outcome==='stopped' ? 'A sent request may still finish. ' : ''}No automatic retry.</small>}
    </div>
    {(stop || retry || pending) && <button type="button" class="lit-btn lit-scan-action" disabled={!!pending || (!stop && !ready)} onClick={()=>act(stop?'stop':'retry',scan)}>{pending==='stop' ? 'Stopping…' : pending==='retry' ? 'Retrying…' : stop ? 'Stop scan' : 'Retry scan'}</button>}
    {(note || (scan.running && seconds >= 30)) && <div class="lit-scan-help">{note || 'Still waiting for a scan update?'} <button type="button" onClick={refresh}>Check status</button></div>}
  </div>
}
