import type { ScanStatus } from '../shared'

const runtimeId = crypto.randomUUID()
export const idleScan = (chatId:string, seq=0): ScanStatus => ({chatId,runtimeId,seq,running:false,phase:'idle',startedAt:0,lastError:null})
export const SCAN_DEADLINE_MS = 180_000

/** A host RPC can ignore abort. Stop waiting locally; keep a rejection handler on the late RPC. */
export function waitForScan<T>(signal:AbortSignal, pending:Promise<T>):Promise<T> {
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason)
    if (signal.aborted) { pending.catch(()=>{}); stop(); return }
    signal.addEventListener('abort',stop,{once:true})
    pending.then(value=>{signal.removeEventListener('abort',stop); resolve(value)},error=>{signal.removeEventListener('abort',stop); reject(error)})
  })
}

// Host post-processing can emit MESSAGE_EDITED without changing story text.
// Keep small event signatures, not a second copy of thousands of chat messages.
export async function storySignature(content:unknown, speaker?:unknown, persona?:unknown) {
  const bytes=new TextEncoder().encode(JSON.stringify([content,speaker,persona]))
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')
}
