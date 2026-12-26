// @ts-ignore Bun supplies its test runner.
import {expect, jest, test} from 'bun:test'
import type {GenerationRequestDTO, SpindleAPI} from 'lumiverse-spindle-types'
import {DEFAULT_SETTINGS, emptyState} from '../src/shared'
import {generateText, queryState, readTurns} from '../src/backend/scan'

const settings = {...DEFAULT_SETTINGS, tokenBudget:2000}
const turns = ['one','two','three','four'].map((content,i)=>({id:String(i),role:'assistant' as const,content}))
const ok = {content:'{"scene":{"location":"station"}}'}
function fixture(limit = Infinity) {
  const counts:string[] = [], requests:GenerationRequestDTO[] = []
  const list = async()=>[{id:'conn',model:'model',provider:'local'}]
  const countMessages = async([{content}]:{content:string}[])=>{
    counts.push(content)
    return {total_tokens:JSON.parse(content).selectedHistory.length > limit ? settings.tokenBudget+1 : 100}
  }
  const generate = async(request:GenerationRequestDTO)=>{ requests.push(request); return ok }
  const host = {permissions:{has:()=>true},connections:{list},tokens:{countMessages},generate:{raw:generate,quiet:generate}}
  return {host,api:host as unknown as SpindleAPI,counts,requests}
}

for (const [label,history,full,limit,expectedCounts,expectedRequests] of [
  ['single turn',turns.slice(0,1),false,Infinity,1,1],
  ['four turns fit',turns,false,Infinity,1,1],
  ['full scan with two turns per call',turns,true,2,3,2],
] as const) {
  test(`${label}: count each candidate once`,async()=>{
    const {api,counts,requests}=fixture(limit)
    const phases:string[]=[]
    await queryState(api,settings,'u',emptyState('c'),history,{},full,()=>{},{progress:(phase,batch)=>phases.push(`${phase}:${batch}`)})
    expect(phases).toEqual(expectedRequests===1 ? ['preparing:1','querying:1'] : ['preparing:1','querying:1','preparing:2','querying:2'])
    expect(requests.flatMap(r=>JSON.parse(String(r.messages![1].content)).selectedHistory)).toEqual(history.map(t=>`assistant: ${t.content}`))
    expect([counts.length,requests.length]).toEqual([expectedCounts,expectedRequests])
    expect(new Set(counts).size).toBe(counts.length)
  })
}

test('identical inputs in separate batches share a token count, not a model response',async()=>{
  const {api,counts,requests}=fixture(1)
  const previous=emptyState('c')
  previous.scene.location='station' // Model replies leave this state unchanged.
  await queryState(api,settings,'u',previous,[turns[0],{...turns[0],id:'other'}],{},true,()=>{})
  expect(requests).toHaveLength(2)
  expect(requests[0].messages).toEqual(requests[1].messages)
  expect(counts).toHaveLength(2) // The two-turn candidate and the one-turn candidate.
})

test('when a tail batch shrinks, only the newest turns reach the model, in chat order',async()=>{
  const {api,counts,requests}=fixture(2)
  await queryState(api,settings,'u',emptyState('c'),turns,{},false,()=>{})
  expect(requests).toHaveLength(1)
  expect(JSON.parse(String(requests[0].messages![1].content)).selectedHistory).toEqual(['assistant: three','assistant: four'])
  expect(counts).toHaveLength(2)
})

for (const at of ['connection','token count','failed token count','later batch'] as const) {
  test(`cancellation at ${at} stops later host calls`,async()=>{
    const job=new AbortController(), {api,host,counts,requests}=fixture(2)
    const reason=new Error('scan stopped')
    if (at==='connection') {
      const list=host.connections.list
      host.connections.list=async()=>{job.abort(reason); return list()}
    } else if (at!=='later batch') {
      const count=host.tokens.countMessages
      host.tokens.countMessages=async(messages)=>{
        const result=await count(messages)
        job.abort(reason)
        if (at==='failed token count') throw new Error('tokenizer unavailable')
        return result
      }
    }
    await expect(queryState(api,settings,'u',emptyState('c'),turns,{},true,()=>{}, {
      signal:job.signal, progress:(phase,batch)=>{if (phase==='preparing' && batch===2) job.abort(reason)},
    })).rejects.toBe(reason)
    expect(counts.length).toBe(at==='connection' ? 0 : at==='later batch' ? 2 : 1)
    expect(requests.length).toBe(at==='later batch' ? 1 : 0)
  })
}

for (const model of ['', 'override']) {
  test(`job cancellation aborts a pending ${model ? 'raw' : 'quiet'} request`,async()=>{
    const job=new AbortController(), {host,api,counts}=fixture(2)
    const started=Promise.withResolvers<GenerationRequestDTO>(), pending=Promise.withResolvers<typeof ok>()
    host.generate[model ? 'raw' : 'quiet']=async r=>{started.resolve(r); return pending.promise}
    const result=queryState(api,{...settings,model},'u',emptyState('c'),turns,{},true,()=>{},{signal:job.signal})
    const request=await started.promise
    const reason=new Error('scan stopped')
    job.abort(reason)
    await expect(result).rejects.toBe(reason)
    expect(request.signal?.reason).toBe(reason)
    pending.resolve(ok)
    expect(counts).toHaveLength(2)
  })
}

test('a model call that ignores abort still ends at 90 seconds with TimeoutError',async()=>{
  jest.useFakeTimers()
  try {
    const {api,host,counts}=fixture(2), started=Promise.withResolvers<GenerationRequestDTO>()
    host.generate.quiet=r=>{started.resolve(r); return new Promise(()=>{})}
    const result=queryState(api,settings,'u',emptyState('c'),turns,{},true,()=>{})
    const request=await started.promise
    jest.advanceTimersByTime(89_999)
    expect(request.signal?.aborted).toBe(false)
    jest.advanceTimersByTime(1)
    await expect(result).rejects.toMatchObject({name:'TimeoutError'})
    expect(request.signal?.reason.name).toBe('TimeoutError')
    expect(counts).toHaveLength(2)
  } finally { jest.useRealTimers() }
})

test('image prompt enhancement keeps its 90-second limit with a longer scan setting',async()=>{
  jest.useFakeTimers()
  try {
    const {api,host}=fixture(), started=Promise.withResolvers<GenerationRequestDTO>()
    host.generate.quiet=r=>{started.resolve(r); return new Promise(()=>{})}
    const [conn]=await api.connections.list('u')
    const result=generateText(api,{...settings,scanTimeoutSeconds:300},'u',conn,[])
    const request=await started.promise
    jest.advanceTimersByTime(90_000)
    await expect(result).rejects.toMatchObject({name:'TimeoutError'})
    expect(request.signal?.aborted).toBe(true)
  } finally { jest.useRealTimers() }
})

test('full pagination does not fetch another page after signalCheck fails',async()=>{
  const offsets:number[]=[], job=new AbortController()
  const api={host:{capabilities:{'chat-lean-messages-v1':true}},chat:{getMessages:async(_:string,{offset}:{offset:number})=>{
    offsets.push(offset); job.abort(new Error('chat changed'))
    return Array(250).fill({role:'assistant',chat_id:'c',content:'turn'})
  }}} as unknown as SpindleAPI
  await expect(readTurns(api,'c',10,true,()=>job.signal.throwIfAborted())).rejects.toThrow('chat changed')
  expect(offsets).toEqual([0])
})
