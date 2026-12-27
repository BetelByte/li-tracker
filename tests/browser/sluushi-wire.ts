// Link the real panel and service through an in-memory Spindle message channel.
// Run: python tests/browser/check-sluushi.py --wire
import type { SpindleAPI, SpindleFrontendContext } from 'lumiverse-spindle-types'
import { SluushiService } from '../../src/backend/sluushi'
import type { SluushiRequest, SluushiResponse } from '../../src/companion'
import { SLUUSHI_LIMITS } from '../../src/companion'
import { DEFAULT_SETTINGS } from '../../src/shared'
import { mountSluushi } from '../../src/ui/sluushi'

function check(value:unknown, detail:string):asserts value { if(!value) throw Error(detail) }
async function test() {
  const panel = document.body.appendChild(document.createElement('section'))
  const chatId='synthetic', uid='test-user', session='test-session'
  const fact='I left the pass under the brass scale.'
  const rows=Array.from({length:23},(_,i)=>({id:`r${i}`,chat_id:chatId,index_in_chat:i,
    role:i%2===1?'user':'assistant',is_user:i%2===1,name:i%2===1?'Player':'Guide', extra:{},
    content:i===0?'Private prelude.':i===1?fact:'They walk along the path.',hidden:i===22}))
  const store=new Map<string,unknown>(),requests:{messages:{content:string}[]}[]=[]
  let receive:(msg:SluushiResponse)=>void=()=>{}, work=Promise.resolve()
  const noop=()=>{}, off=()=>noop
  const service=new SluushiService({
    permissions:{has:(name:string)=>['chats','chat_mutation','generation'].includes(name)},host:{capabilities:{'chat-lean-messages-v1':1}},
    chats:{getActive:async()=>({id:chatId}),get:async()=>({id:chatId})},
    chat:{getMessages:async(id:string,{offset=0,limit=rows.length,tail}:{offset?:number;limit?:number;tail?:number})=>{
      check(id===chatId,'Wrong chat read');return tail?rows.slice(-tail):rows.slice(offset,offset+limit)
    }}, connections:{list:async()=>[{id:'fixture',name:'Fixture',model:'local',provider:'local'}]},
    userStorage:{exists:async(p:string)=>store.has(p),setJson:async(p:string,v:unknown)=>{store.set(p,structuredClone(v))},getJson:async(p:string)=>structuredClone(store.get(p))},
    generate:{raw:async(req:{messages:{content:string}[]})=>{requests.push(req);return {finish_reason:'stop',content:'Mock reply.'}}},
    sendToFrontend:(m:SluushiResponse,to:string,opt:{frontendSessionId:string})=>{check(to===uid && opt.frontendSessionId===session,'Wrong recipient');receive(m)},
  } as unknown as SpindleAPI,async()=>({...DEFAULT_SETTINGS,tokenBudget:8192}))
  const ctx={ui:{registerDrawerTab:()=>({root:panel,tabId:'sluushi',activate:noop,onActivate:off,destroy:noop}),
    events:{getDrawerState:()=>({open:true,tabId:'sluushi'})}}, dom:{addStyle:off},events:{on:off},getActiveChat:()=>({chatId}),
    frontendSessionId:session,onBackendMessage:(f:typeof receive)=>{receive=f;return noop},sendToBackend:(m:SluushiRequest)=>{work=service.handle(m,uid,session)},
  } as unknown as SpindleFrontendContext
  const companion=mountSluushi(ctx,undefined)
  function el<T extends HTMLElement>(selector:string) {const found=panel.querySelector<T>(selector);check(found,`Missing ${selector}`);return found}
  const send=()=>el<HTMLButtonElement>('.lit-sluushi-send')
  function question() { const field=el<HTMLTextAreaElement>('textarea');field.value='Where is the pass?';field.dispatchEvent(new Event('input',{bubbles:true})) }
  async function scope(value:string) {
    el('[data-scope]').click(); const select=el<HTMLSelectElement>('select');select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))
    el<HTMLButtonElement>('.lit-sluushi-settings form button').click();await work
  }
  try {
    await work
    check(el('[data-scope]').textContent.includes('No story context'),'Chat did not start at None')
    await scope('full')
    check(panel.innerText.includes('11 user / 10 assistant') && panel.innerText.includes('Fits the local budget'),'Full counts or fit did not reach Settings')
    check(!requests.length,'Scope preview dispatched')
    el('[data-back]').click();question();send().click();await work
    check(requests.length===1,'Full did not send exactly once')
    const turns=JSON.parse(requests[0].messages[1].content).publicTurns
    check(turns.length===21 && turns[0].turn===2 && turns[0].role==='user' && turns[0].text===fact && turns[1].role==='assistant','Full lost the older user-only fact or included the prelude')
    check(el('[role=log]').textContent.includes('11 RP user / 10 character'),'Answer has no backend receipt')
    // The selection grows after a fitting preview. The enabled Send must not bypass the backend check.
    rows[2].content='x'.repeat(SLUUSHI_LIMITS.evidenceChars+1)
    question();check(!send().disabled,'Expected a confirmed fitting preview before the chat grew');send().click();await work
    check(requests.length===1 && panel.innerText.includes('No partial transcript will be sent'),'Oversized Full dispatched or failed without explanation')
    const reopen=Array.from(panel.querySelectorAll('button')).find(b=>b.textContent==='Check connection');check(reopen,'Missing refresh');reopen.click();await work
    question();check(send().disabled,'Oversized Full preview enabled Send');el('[data-scope]').click()
    check(panel.innerText.includes('11 user / 10 assistant') && panel.innerText.includes('No partial transcript will be sent'),'Oversized preview lost counts or limit')
  } finally {companion.destroy()}
}
test().then(()=>parent.postMessage('PASS','*'),e=>parent.postMessage(`FAIL: ${String(e)}`,'*'))
