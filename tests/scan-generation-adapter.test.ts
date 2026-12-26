// @ts-ignore Bun supplies its test runner.
import { expect, jest, test } from 'bun:test'
import type { GenerationRequestDTO, SpindleAPI } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, emptyState } from '../src/shared'
import { queryState } from '../src/backend/scan'

const final = '{"scene":{"location":"station"}}'
const hidden = 'private diagnostic or reasoning'
const turn = {id:'turn', role:'assistant' as const, content:'We reached the station.'}
type Options = NonNullable<Parameters<typeof queryState>[8]>
type Route = 'raw'|'quiet'|'rawStream'|'quietStream'
function fixture(model:string, reply:() => unknown, unavailable?:Route, scanTimeoutSeconds=DEFAULT_SETTINGS.scanTimeoutSeconds) {
  const calls:{route:Route, req:GenerationRequestDTO}[] = []
  const generate = Object.fromEntries((['raw','quiet','rawStream','quietStream'] as const)
    .filter(route => route !== unavailable)
    .map(route => [route,(req:GenerationRequestDTO) => { calls.push({route,req}); return reply() }]))
  const api = { generate, permissions:{has:()=>true}, connections:{list:async()=>[{id:'test-profile',provider:'custom',model:'profile'}]} } as unknown as SpindleAPI
  const deltas:[string,number][] = [], answers:[string,number][] = []
  const run = (opts:Options = {}, check=()=>{}) => queryState(api,{...DEFAULT_SETTINGS,model,scanTimeoutSeconds,connectionId:'test-profile'},'u',emptyState('c'),[turn],{},false,check,{
    onToken:(s,b)=>deltas.push([s,b]), onFinal:(s,b)=>answers.push([s,b]), ...opts,
  })
  return {calls,deltas,answers,run}
}

for (const model of ['', 'override']) {
  const route = model ? 'raw' : 'quiet', stream = `${route}Stream` as const
  test(`${stream}: one call, only answer deltas, validated terminal answer is authoritative`, async()=>{
    const h=fixture(model,async function* () {
      yield {type:'reasoning',token:hidden}
      yield {type:'diagnostic',token:hidden,content:hidden}
      yield {type:'token',token:{secret:hidden}}
      yield {type:'token',token:'{',reasoning:hidden}
      yield {type:'done',content:final,reasoning:hidden,tool_calls:[{args:hidden}],finish_reason:'stop'}
    })
    expect((await h.run()).state.scene.location).toBe('station')
    expect(h.deltas).toEqual([['{',1]])
    expect(h.answers).toEqual([[final,1]])
    expect(h.calls.map(c=>c.route)).toEqual([stream])
    const {req}=h.calls[0]
    expect(req).toMatchObject({type:route,userId:'u',connection_id:'test-profile',reasoning:{source:'off'},parameters:{max_tokens:4000}})
    expect(req.signal).toBeInstanceOf(AbortSignal)
    if (model) expect(req).toMatchObject({model,provider:'custom'})
    else expect(req).not.toHaveProperty('model')
  })

  test(`missing ${stream}: choose buffered ${route} before dispatch, no deltas`, async()=>{
    const h=fixture(model,async()=>({content:final,reasoning:hidden}),stream)
    await h.run()
    expect(h.calls.map(c=>c.route)).toEqual([route])
    expect(h.deltas).toEqual([]); expect(h.answers).toEqual([[final,1]])
  })
}

for (const [label, reply, error] of [
  ['stream failure',async function* () { yield {type:'token',token:final}; throw new Error(hidden) },'The side LLM request failed.'],
  ['synchronous dispatch failure',()=>{throw new Error(hidden)},'The side LLM request failed.'],
  ['missing done',async function* () { yield {type:'token',token:final} },'The side LLM request failed.'],
  ['empty done',async function* () { yield {type:'done',content:'',reasoning:final} },'The side LLM returned no text.'],
  ['output limit',async function* () { yield {type:'done',content:final,finish_reason:'length'} },'The side LLM response reached its output limit.'],
  ['failed terminal with partial JSON',async function* () { yield {type:'done',content:final,finish_reason:'failed',error:hidden} },'The side LLM request failed.'],
  ['invalid JSON',async function* () { yield {type:'done',content:'{"scene":'} },'The side LLM did not return usable tracker JSON.'],
  ['empty tracker object',async function* () { yield {type:'done',content:'{"scene":{}}'} },'The side LLM did not return usable tracker JSON.'],
] as const) {
  test(`${label}: no final preview, retry, or diagnostic in the error`,async()=>{
    const h=fixture('',reply)
    await expect(h.run()).rejects.toMatchObject({message:error})
    expect(h.answers).toEqual([]); expect(h.calls.map(c=>c.route)).toEqual(['quietStream'])
  })
}

test('buffered provider rejection has no raw cause or diagnostic',async()=>{
  const h=fixture('',async()=>{throw new Error(hidden)},'quietStream')
  const error=await h.run().catch(e=>e)
  expect(error.message).toBe('The side LLM request failed.')
  expect(error.cause).toBeUndefined(); expect(error.stack).not.toContain(hidden)
  expect(h.answers).toEqual([]); expect(h.calls.map(c=>c.route)).toEqual(['quiet'])
})

test('a buffered result for a stale revision is not published',async()=>{
  let stale=false
  const reason=new Error('stale revision')
  const h=fixture('',async()=>{stale=true; return {content:final}},'quietStream')
  await expect(h.run({},()=>{if (stale) throw reason})).rejects.toBe(reason)
  expect(h.deltas).toEqual([]); expect(h.answers).toEqual([]); expect(h.calls).toHaveLength(1)
})

test('a stale batch sends neither late deltas nor a final answer',async()=>{
  let stale=false
  const reason=new Error('stale revision')
  const h=fixture('',async function* () {
    yield {type:'token',token:'{'}; stale=true
    yield {type:'token',token:'}'}; yield {type:'done',content:final}
  })
  await expect(h.run({},()=>{if(stale) throw reason})).rejects.toBe(reason)
  expect(h.deltas).toEqual([['{',1]]); expect(h.answers).toEqual([]); expect(h.calls).toHaveLength(1)
})

for (const stop of ['cancel','deadline'] as const) {
  test(`${stop}: stop waiting locally, drop late host output`,async()=>{
    jest.useFakeTimers()
    try {
      const job=new AbortController(), reason=new Error('stopped locally')
      const start=Promise.withResolvers<void>(), resume=Promise.withResolvers<void>(), closed=Promise.withResolvers<void>()
      const h=fixture('',async function* () {
        try {
          start.resolve(); await resume.promise
          yield {type:'token',token:final}; yield {type:'done',content:final}
        } finally { closed.resolve() }
      })
      const result=h.run({signal:job.signal})
      await start.promise
      if (stop==='cancel') job.abort(reason); else jest.advanceTimersByTime(90_000)
      if (stop==='cancel') await expect(result).rejects.toBe(reason)
      else await expect(result).rejects.toMatchObject({name:'TimeoutError'})
      expect(h.calls[0].req.signal?.aborted).toBe(true)
      resume.resolve(); await closed.promise
      expect(h.deltas).toEqual([]); expect(h.answers).toEqual([]); expect(h.calls).toHaveLength(1)
    } finally { jest.useRealTimers() }
  })
}

test('answer deltas do not restart the configured request timer',async()=>{
  jest.useFakeTimers()
  try {
    const token=Promise.withResolvers<void>(), finish=Promise.withResolvers<void>()
    const h=fixture('',async function*(){
      await token.promise; yield {type:'token',token:'{'}
      await finish.promise; yield {type:'done',content:final}
    },undefined,120)
    const result=h.run()
    await jest.advanceTimersByTimeAsync(0); expect(h.calls).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(119_999); token.resolve()
    await jest.advanceTimersByTimeAsync(0); expect(h.deltas).toEqual([['{',1]])
    jest.advanceTimersByTime(1)
    await expect(result).rejects.toMatchObject({name:'TimeoutError',message:'The side LLM call exceeded 120 seconds.'})
    finish.resolve(); expect(h.calls[0].req.signal?.aborted).toBe(true)
  } finally { jest.useRealTimers() }
})

for (const seconds of [90,600]) for (const model of ['','override']) {
  test(`${model || 'profile'}: a complete-looking answer without done waits until ${seconds}s`,async()=>{
    jest.useFakeTimers()
    try {
      const finish=Promise.withResolvers<void>(), closed=Promise.withResolvers<void>()
      const h=fixture(model,async function*(){
        try {
          yield {type:'reasoning',token:hidden}
          yield {type:'token',token:final}
          await finish.promise; yield {type:'done',content:final,finish_reason:'stop'}
        } finally { closed.resolve() }
      },undefined,seconds)
      const result=h.run()
      await jest.advanceTimersByTimeAsync(0)
      await jest.advanceTimersByTimeAsync(seconds*1000-1)
      expect(h.deltas).toEqual([[final,1]]); expect(h.answers).toEqual([])
      expect(h.calls[0].req.signal?.aborted).toBe(false)
      jest.advanceTimersByTime(1)
      await expect(result).rejects.toMatchObject({name:'TimeoutError',message:`The side LLM call exceeded ${seconds} seconds.`})
      expect(h.calls[0].req.signal?.aborted).toBe(true)
      finish.resolve(); await closed.promise
      expect(h.answers).toEqual([]); expect(h.calls.map(c=>c.route)).toEqual([model ? 'rawStream' : 'quietStream'])
    } finally { jest.useRealTimers() }
  })
}

test('preview callback failures do not change the scan result',async()=>{
  const h=fixture('',async function* () { yield {type:'token',token:'{'}; yield {type:'done',content:final} })
  const fail=()=>{ throw new Error('preview disconnected') }
  expect((await h.run({onToken:fail,onFinal:fail})).state.scene.location).toBe('station')
  expect(h.calls).toHaveLength(1)
})
