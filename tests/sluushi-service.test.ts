// @ts-ignore Bun supplies its test runner.
import { describe,expect,jest,test } from 'bun:test'
import type { SpindleAPI } from 'lumiverse-spindle-types'
import { SluushiService } from '../src/backend/sluushi'
import { DEFAULT_SETTINGS } from '../src/shared'
import type { SluushiRequest,SluushiResponse } from '../src/companion'
const row=(n:number,chat_id='alpha')=>({id:`row-${n}`,chat_id,is_user:n%2===0,role:n%2===0?'user':'assistant',name:n%2===0?'Mia':'Kim',index_in_chat:n,content:`A lantern glows at gate ${n}.`,extra:{},hidden:false})
function fixture() {
  let uid='alice',chat='alpha',session='front1',sequence=0,time=1000000,settings={...DEFAULT_SETTINGS},owner=true,connModel='basic',calls=0
  const rows=[row(0),row(1)], allowed=new Set(['chats','chat_mutation','generation']),store=new Map<string,unknown>(), replies:{to:string;session:string;msg:SluushiResponse}[]=[],requests:any[]=[],reads:any[]=[]
  let provider=async (_:any)=>({finish_reason:'stop',content:'Mia saw the lantern [turn 1].',reasoning:'LEAK'})
  const api={permissions:{has:(p:string)=>allowed.has(p)},host:{capabilities:{'chat-lean-messages-v1':1}},
    chats:{getActive:async()=>({id:chat}),get:async(id:string)=>owner?{id}:null},
    chat:{getMessages:async(id:string,options:unknown)=>{reads.push({id,options});return rows}},connections:{list:async()=>[{name:'Tracker text',id:'profile',provider:'local',model:connModel,is_default:true,api_url:'URL_LEAK',metadata:{private:'LEAK'}}]},
    userStorage:{exists:async(p:string,userId:string)=>store.has(userId+':'+p),getJson:async(p:string,{userId}:{userId:string})=>structuredClone(store.get(userId+':'+p)??null),setJson:async(p:string,r:unknown,{userId}:{userId:string})=>{store.set(userId+':'+p,structuredClone(r))}},
    generate:{raw:async(req:any)=>{calls++;requests.push(req);return provider(req)}},sendToFrontend:(msg:SluushiResponse,to:string,opt:{frontendSessionId:string})=>replies.push({to,session:opt.frontendSessionId,msg})}
  const service=new SluushiService(api as unknown as SpindleAPI,async()=>settings,()=>time)
  const handle=(p:Record<string,unknown>,requestId=`req-${++sequence}`)=>service.handle({type:'sluushi',chatId:chat,requestId,...p} as SluushiRequest,uid,session)
  const ask=(question:string,includeStory=true,id?:string)=>handle({action:'ask',question,includeStory},id)
  return {api,service,handle,ask,open:()=>handle({action:'open'}),last:()=>replies.at(-1)!.msg,body:()=>JSON.parse(requests.at(-1).messages[1].content),replies,reads,requests,rows,store,allowed,
    get calls(){return calls}, advance:(t:number)=>{time+=t},chat:(v:string)=>{chat=v},user:(v:string)=>{uid=v},session:(v:string)=>{session=v},owner:(v:boolean)=>{owner=v},model:(v:string)=>{connModel=v},provider:(fn:typeof provider)=>{provider=fn},disable:()=>{settings={...settings,enabled:false}}}
}
describe('separate Sluushi conversation',()=>{
  test('requires a current route, requests once, and sends bounded public evidence to an explicit text connection',async()=>{
    const f=fixture();await f.ask('before open');expect(f.calls).toBe(0)
    await f.open();expect(f.last().view).toMatchObject({model:'basic',connection:'Tracker text',commentary:false});expect(f.reads).toHaveLength(0)
    f.rows[0].content='A lantern glows. <motive>LEAK</motive>';Object.assign(f.rows[0],{metadata:{LEAK:1},swipes:['LEAK',f.rows[0].content],swipe_id:1});f.rows.push({...row(2),hidden:true,content:'LEAK'})
    await f.ask('Who knows what?',true,'one');expect(f.calls).toBe(1);expect(f.requests[0]).toMatchObject({type:'raw',userId:'alice',connection_id:'profile',model:'basic',reasoning:{source:'off'}})
    expect(f.reads[0].options).toEqual({light:true,includeExtra:true,ownMetadataOnly:true,tail:16});expect(f.body().publicTurns).toHaveLength(2);expect(JSON.stringify(f.requests)).not.toContain('LEAK');expect(JSON.stringify([...f.store])).not.toContain('LEAK')
    expect(f.last().view?.lines.at(-1)?.receipt).toContain('public turns 1, 2');expect(f.replies.every(r=>r.session==='front1' && r.to==='alice')).toBe(true)
    await f.ask('duplicate',true,'one');expect(f.calls).toBe(1)
    f.model('changed-model');await f.ask('different price');expect(f.calls).toBe(1);expect(f.last().error).toContain('Reopen');await f.open();expect(f.last().view?.model).toBe('changed-model')
  })
  test('general followups never resend story answers; old story claims never become new evidence',async()=>{
    const f=fixture();await f.open();await f.ask('RECAP');const storyReads=f.reads.length
    await f.ask('What is a compass?',false);expect(f.body().previousConversation).toEqual([]);expect(f.body().publicTurns).toEqual([]);expect(f.reads.length).toBe(storyReads)
    await f.ask('How does it work?',false);expect(f.body().previousConversation).toHaveLength(2);expect(JSON.stringify(f.body())).not.toContain('RECAP')
    await f.ask('Catch me up');expect(f.body().previousConversation.map((l:any)=>l.role)).toEqual(['you','you']);expect(f.body().previousConversation[1].text).toBe('How does it work?')
  })
  test('reads and clears only extension-owned history for the verified active chat and account',async()=>{
    const f=fixture();await f.open();await f.ask('ALICE ONLY');f.chat('beta');await f.open();expect(f.last().view?.lines).toEqual([])
    await f.ask('BETA ONLY',false);f.user('bob');await f.open();expect(f.last().view?.lines).toEqual([]);await f.ask('BOB ONLY',false)
    f.user('alice');f.chat('alpha');await f.open();expect(f.last().view!.lines[0].text).toBe('ALICE ONLY');f.store.set('alice:chats/alpha.json',{keep:true})
    await f.handle({action:'clear'});expect(f.last().view?.lines).toEqual([]);expect(f.store.get('alice:chats/alpha.json')).toEqual({keep:true});f.chat('beta');await f.open();expect(f.last().view?.lines[0].text).toBe('BETA ONLY');f.user('bob');await f.open();expect(f.last().view?.lines[0].text).toBe('BOB ONLY')
    f.owner(false);await f.open();expect(f.last().view).toBeUndefined();expect(f.last().error).toBeTruthy()
  })
  test('commentary has no cost, requires per-chat consent and enough new visible turns after cooldown',async()=>{
    const f=fixture();await f.open();await f.open();expect(f.reads).toHaveLength(0);await f.handle({action:'commentary',enabled:true});expect(f.last().view?.commentary).toBe(true)
    f.rows.push(...Array.from({length:6},(_,i)=>row(i+2)));await f.open();expect(f.last().view?.lines).toHaveLength(0)
    f.advance(600001);await f.open();expect(f.last().view?.lines).toHaveLength(1);expect(f.last().view?.lines[0].role).toBe('local');await f.open();expect(f.last().view?.lines).toHaveLength(1)
    f.advance(600001);await f.open();expect(f.last().view?.lines).toHaveLength(1);await f.handle({action:'commentary',enabled:false});const n=f.reads.length;await f.open();expect(f.reads.length).toBe(n);expect(f.calls).toBe(0)
  })
  test('stalled provider stops; duplicate taps, other sessions, late results, and provider errors cannot leak or trigger retry',async()=>{
    const f=fixture();await f.open();let begin!:()=>void,finish!:(v:any)=>void;const started=new Promise<void>(r=>{begin=r});f.provider(async()=>{begin();return new Promise(r=>{finish=r})})
    const pending=f.ask('stalled',false,'long');await started;await f.ask('second',false);expect(f.calls).toBe(1);f.session('other');await f.handle({action:'cancel'},'long');expect(f.requests[0].signal.aborted).toBe(false)
    f.session('front1');await f.handle({action:'cancel'},'long');await pending;expect(f.last().error).toContain('stopped');expect(f.requests[0].signal.aborted).toBe(true);finish({content:'LATE'});await f.open();expect(f.last().view?.lines).toEqual([])
    f.provider(async()=>{throw Error('LEAK provider request')});await f.ask('fail');expect(f.calls).toBe(2);expect(JSON.stringify(f.last())).not.toContain('LEAK');expect(f.last().error).toContain('No retry')
  })
  test('90-second deadline aborts the provider without a retry',async()=>{
    jest.useFakeTimers()
    try {
      const f=fixture();await f.open();let begin!:()=>void;const started=new Promise<void>(r=>{begin=r});f.provider(async()=>{begin();return new Promise(()=>{})})
      const pending=f.ask('wait',false);await started;jest.advanceTimersByTime(90_000);await pending
      expect(f.requests[0].signal.aborted).toBe(true);expect(f.last().error).toContain('timed out');expect(f.calls).toBe(1)
    } finally {jest.useRealTimers()}
  })
  test('changing the selected story during a request discards the stale answer',async()=>{
    const f=fixture();await f.open();f.provider(async()=>{f.rows[1].hidden=true;return {content:'Old story',finish_reason:'stop',reasoning:''}})
    await f.ask('catch me up');expect(f.calls).toBe(1);expect(f.last().error).toContain('changed');await f.open();expect(f.last().view?.lines).toHaveLength(0)
  })
  test('stale chat, revoked reads, disabled tracker, absent host session, or wrong account do not dispatch',async()=>{
    const f=fixture();await f.open();await f.handle({action:'ask',chatId:'forged',question:'wrong',includeStory:true});f.allowed.delete('chat_mutation');await f.ask('cannot read',true);expect(f.reads).toHaveLength(0);expect(f.calls).toBe(0)
    await f.ask('general only',false);expect(f.calls).toBe(1);f.disable();await f.ask('disabled');expect(f.calls).toBe(1);f.session('');const n=f.replies.length;await f.open();expect(f.replies.length).toBe(n)
  })
})
