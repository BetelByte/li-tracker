// Local preview only. Start on ?scan with the default (populated) journal.
export async function checkScan() {
  const f=window.scanFixture, q=s=>document.querySelector(s), wait=ms=>new Promise(r=>setTimeout(r,ms))
  const assert=(ok,msg)=>{ if(!ok) throw Error(msg) }
  const action=()=>q('.lit-scan-action'), strip=()=>q('.lit-scan-strip'), status=()=>strip()?.querySelector('[role=status]')?.textContent
  const bounds=()=>{
    const h=q('.lit-header'), rect=h.getBoundingClientRect()
    for(const n of [strip(),action()].filter(Boolean)) {
      const r=n.getBoundingClientRect(); assert(r.left>=rect.left && r.right<=rect.right && r.width>0,'Control outside header')
    }
    assert(h.scrollWidth===h.clientWidth && rect.right<=innerWidth,'Header overflow')
    if(action()) assert(action().getBoundingClientRect().height>=44,'Touch target below 44px')
  }
  const open=async()=>{q('#extras-toggle').click(); q('#action').click(); await wait(10)}
  assert(f && f.commands.length===0,'Reload the preview with ?scan'); f.hold(); await open()
  assert(action()?.textContent==='Stop scan' && status()==='Waiting for model','Missing live status or Stop')
  assert(strip().textContent.includes('Batch 2') && strip().textContent.includes('elapsed'),'Missing elapsed time or batch'); bounds()
  const saved=()=>q('.lit-body').textContent.includes('Saltglass Observatory')
  assert(saved(),'Last good journal missing')
  action().click(); action().click(); await wait(0)
  assert(f.commands.length===1 && f.commands[0].type==='stop_scan' && f.commands[0].chatId==='preview' && f.commands[0].jobId==='one','Stop target or duplicate')
  assert(action().disabled && status()==='Stopping scan…','Premature stop confirmation')
  f.update({phase:'merging'}); await wait(0); assert(action().disabled,'Late phase canceled Stop')
  f.acknowledge(); await wait(0); assert(action()?.textContent==='Retry scan' && status()==='Scan stopped' && saved(),'No stopped state or lost saved journal'); bounds()
  f.event(f.initial); await wait(0); assert(status()==='Scan stopped','Old event revived stopped job')
  action().click(); action().click(); await wait(0)
  assert(f.commands.length===2 && f.commands[1].type==='rescan' && f.commands[1].retryJobId==='one' && f.commands[1].chatId==='preview','Wrong retry target or duplicate')
  assert(action().disabled && status()==='Requesting retry…','Premature retry confirmation'); f.acknowledge(); await wait(0)
  assert(status()==='Preparing request' && action()?.textContent==='Stop scan','Retry did not start')
  f.event(f.initial); await wait(0); assert(status()==='Preparing request','Old job replaced retry')
  f.update({phase:'saving'}); await wait(0); assert(status()==='Saving journal' && !action(),'Stop offered after commit point')
  q('#close').click(); f.terminal('timeout',true); await open(); assert(status()==='Scan timed out' && saved(),'Missed event not recovered on reopen'); bounds()
  f.terminal('error'); await wait(0); assert(status()==='Scan failed' && action().textContent==='Retry scan','Error not retryable')
  const oldAction=action(); f.switchChat('preview-two'); oldAction.click(); f.event(f.initial); await wait(0)
  assert(!strip() && !saved() && f.commands.length===2,'Old chat affected the current journal')
  f.update({runtimeId:'restarted',jobId:'new',phase:'reading',running:true,outcome:undefined}); await wait(0)
  assert(status()==='Reading chat','Did not recover a new backend runtime')
  f.event({...f.initial,chatId:'preview-two',seq:100}); await wait(0); assert(status()==='Reading chat','Old runtime replaced new scan')
  assert(f.commands.length===2,'Unexpected automatic scan command')
  return {viewport:innerWidth,commands:f.commands.length}
}
