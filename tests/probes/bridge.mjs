// Run via run-bridge.sh. The relative Lumiverse imports exist only in its scratch tree.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mock } from 'bun:test'

const answer = '{"scene":{"location":"Probe station"}}'
const model = 'fixture-model', user = 'fixture-user', chat = 'fixture-chat'
const perms = ['generation', 'chats', 'chat_mutation']
const rows = ['Go to the station.', 'You arrive at Probe station.'].map((content, i) => ({
  id: `row-${i}`, chat_id: chat, index_in_chat: i, role: i ? 'assistant' : 'user',
  is_user: !i, name: i ? 'Guide' : 'Player', content, swipe_id: 0, extra: {},
}))

// Use one monotonic clock at host-observable boundaries, not worker wall time.
let marks = {}, delay = 0, requests = 0, streaming = true
function mark(key) { marks[key] ??= performance.now() }
const sse = (delta, finish_reason = null) =>
  `data: ${JSON.stringify({choices: [{index: 0, delta, finish_reason}]})}\n\n`
const server = Bun.serve({hostname: '127.0.0.1', port: 0, async fetch(req) {
  assert.equal(req.method, 'POST'); assert.equal(new URL(req.url).pathname, '/v1/chat/completions')
  assert.equal(req.headers.has('authorization'), false)
  const body = await req.json()
  assert.equal(body.model, model); assert.equal(body.stream, streaming); assert.equal(body.max_tokens, 4000)
  assert.equal(++requests, 1)
  if (!streaming) return Response.json({model, choices: [{index: 0,
    message: {role: 'assistant', content: answer}, finish_reason: 'stop'}]})
  const stream = new ReadableStream({async start(c) {
    const bytes = new TextEncoder()
    c.enqueue(bytes.encode(sse({content: answer}, 'stop')))
    if (delay) await Bun.sleep(delay)
    mark('endSent'); c.enqueue(bytes.encode('data: [DONE]\n\n')); c.close()
  }})
  return new Response(stream, {headers: {'Content-Type': 'text/event-stream'}})
}})
const url = `http://127.0.0.1:${server.port}/v1`, nativeFetch = globalThis.fetch
// No fall-through to discovery endpoints, proxies, redirects or external providers.
globalThis.fetch = (async (input, init) => {
  assert.equal(String(input), `${url}/chat/completions`)
  const r = await nativeFetch(input, {...init, redirect: 'error'})
  return new Response(r.body.pipeThrough(new TransformStream({transform(bytes, c) {
    if (bytes.length) mark('firstByte'); c.enqueue(bytes)
  }})), {status: r.status, headers: r.headers})
})

// WorkerHost imports image services even for text-only requests. No native sharp needed.
mock.module('sharp', () => ({default: Object.assign(() => { throw Error('Images disabled') },
  {concurrency() {}, cache() {}})}))
const {WorkerHost} = await import('./src/spindle/worker-host')
const {initDatabase, closeDatabase} = await import('./src/db/connection')
const {createConnection} = await import('./src/services/connections.service')
const db = initDatabase(':memory:')
db.run('PRAGMA foreign_keys = OFF'); db.run(await Bun.file('src/db/baseline.sql').text())
const conn = await createConnection(user, {name: 'loopback', provider: 'custom', model, api_url: url, is_default: true})
const manifest = {identifier: 'probe', name: 'Probe', permissions: perms,
  entry_backend: pathToFileURL(resolve('tracker/backend.ts')).href}

// Only the two baseline workers lack stream methods. Li-Tracker then selects its
// existing buffered fallback; the chosen raw/quiet RPC still runs end to end.
await Bun.write('buffered.mjs', `delete spindle.generate.rawStream; delete spindle.generate.quietStream;
await import('./tracker/backend.ts');`)
async function run(route, seconds, hold, buffered = false) {
  marks = {}; delay = hold; requests = 0; streaming = !buffered
  const host = new WorkerHost('probe', manifest, {id: 'probe', identifier: 'probe',
    metadata: {install_scope: 'user', installed_by_user_id: user}})
  host.hasPermission = (p) => perms.includes(p)
  const done = Promise.withResolvers()
  const records = new Map([['settings.json', JSON.stringify({scanMode: 'sidecar',
    scanTimeoutSeconds: seconds, model: route === 'raw' ? model : '', connectionId: conn.id})]])
  let rpc = '', writes = 0, snapshotSeq = -1
  const worker = Bun.spawn([process.execPath, '--no-install', '--no-env-file', 'src/spindle/worker-runtime.ts'], {
    stdout: 'ignore', stderr: 'inherit', ipc(m) {
      try { handle(m) } catch (e) { done.reject(e) }
    }, onExit() { done.reject(new Error('Worker exited')) },
  })
  function command(payload) {
    worker.send({type: 'frontend_message', userId: user, frontendSessionId: 'journal', payload})
  }
  host.runtime = {mode: 'process', postMessage(m) {
    try {
      assert.equal(m.requestId, rpc)
      if (buffered) {
        assert.equal(m.type, 'response'); assert.equal(m.error, undefined)
        assert.equal(m.result.content, answer); assert.equal(m.result.finish_reason, 'stop')
        mark('answer'); mark('terminal'); return worker.send(m)
      }
      if (m.type === 'generation_stream_error') throw Error(m.error)
      assert.equal(m.type, 'generation_stream_chunk')
      if (m.chunk.type === 'token') { assert.equal(m.chunk.token, answer); mark('answer') }
      if (m.chunk.type === 'done') {
        assert.equal(m.chunk.content, answer); assert.equal(m.chunk.finish_reason, 'stop'); mark('terminal')
      }
      worker.send(m)
    } catch (e) { done.reject(e) }
  }}
  function handle(m) {
    const reply = (result) => worker.send({type: 'response', requestId: m.requestId, result})
    switch (m.type) {
      case 'register_macro': case 'subscribe_event': case 'register_frontend_runtime_capability': return
      case 'permissions_get_granted': return reply(perms)
      case 'log':
        if (['warn','error'].includes(m.level)) throw Error(m.message)
        if (m.message === '__worker_ready__') { mark('start'); command({type: 'rescan', chatId: chat, full: false}) }
        return
      case 'storage_read': return reply('null')
      case 'user_storage_exists': return reply(records.has(m.path))
      case 'user_storage_read': return reply(records.get(m.path))
      case 'user_storage_write': {
        assert.equal(m.path, `chats/${chat}.json`); assert.equal(++writes, 1)
        const state = JSON.parse(m.data)
        assert.equal(state.scene.location, 'Probe station'); assert.equal(state.scan.error, null)
        records.set(m.path, m.data); mark('write'); return reply(true)
      }
      case 'chats_get': case 'chats_get_active': return reply({id: chat})
      case 'chat_get_messages': return reply(rows)
      case 'tokens_count_messages': return reply({total_tokens: 50})
      case 'connections_list': return reply([conn])
      case 'request_generation': case 'request_generation_stream':
        assert.equal(m.type, buffered ? 'request_generation' : 'request_generation_stream')
        assert.equal(rpc, ''); assert.equal(m.input.type, route); assert.equal(m.input.connection_id, conn.id)
        rpc = m.requestId; mark('rpc'); return host.handleMessage(m)
      case 'frontend_message': {
        const p = m.payload
        if (p.type === 'scan_status' && p.status.phase === 'queued') command({type: 'scan_preview_watch',
          chatId: chat, jobId: p.status.jobId, watchId: 'opening', open: true})
        if (p.type === 'scan_preview' && p.text === answer) {
          assert.equal(m.frontendSessionId, 'journal'); assert.equal(p.watchId, 'opening')
          assert.equal(p.mode, buffered ? 'buffered' : 'stream'); assert.ok(p.seq > snapshotSeq)
          snapshotSeq = p.seq; mark('preview'); marks.lastSnapshot = performance.now()
        }
        // queryState checks the parsed JSON and merges it before onFinal flushes
        // the last snapshot. Worker IPC is ordered. Freeze that bound at merging.
        if (p.type === 'scan_status' && p.status.phase === 'merging') marks.final = marks.lastSnapshot
        if (p.type === 'state' && p.state?.scene.location === 'Probe station') {
          assert.equal(p.settings.scanTimeoutSeconds, seconds); mark('journal')
        }
        if (p.type === 'scan_status' && p.status.phase === 'idle') {
          assert.equal(p.status.outcome, 'completed'); done.resolve()
        }
        if (p.type === 'error') throw Error(p.message)
        return
      }
      default: throw Error(`Unexpected worker message: ${m.type}`)
    }
  }
  const timer = setTimeout(() => done.reject(Error('Probe watchdog expired')), 10000)
  try {
    const entry = buffered ? pathToFileURL(resolve('buffered.mjs')).href : manifest.entry_backend
    worker.send({type: 'init', manifest: {...manifest, entry_backend: entry}, storagePath: process.cwd(), host: {descriptorVersion: 1,
      lumiverseVersion: '1.3.0', capabilities: {}, extensionInstallationId: 'probe'}})
    await done.promise
    assert.equal(requests, 1); assert.equal(writes, 1)
    let last = -Infinity
    for (const key of ['start','rpc','firstByte','answer','terminal','final','write','journal']) {
      assert.ok(marks[key] >= last, `Missing or out-of-order ${key}`); last = marks[key]
    }
    assert.ok(marks.preview >= marks.answer && marks.preview <= marks.journal)
    if (!buffered) assert.ok(marks.endSent <= marks.terminal)
    if (hold) assert.ok(marks.preview < marks.endSent, 'No preview before [DONE]/EOF')
    return [buffered ? route : `${route}Stream`, seconds, hold, ...
      ['rpc','firstByte','answer','preview','endSent','terminal','final','write','journal'].map(k =>
        marks[k] === undefined ? '-' : Math.round(marks[k] - marks.start))].join(',')
  } finally { clearTimeout(timer); worker.kill(); await worker.exited; host.messageGenerations.dispose() }
}
try {
  const results = []
  for (const hold of [0, 400]) for (const seconds of [90, 600]) for (const route of ['raw','quiet'])
    results.push(await run(route, seconds, hold))
  for (const route of ['raw','quiet']) results.push(await run(route, 600, 0, true))
  console.log('route,timeout_s,hold_ms,rpc,firstByte,answer,preview,endSent,terminal,final,write,journal')
  console.log(results.join('\n'))
} finally { await server.stop(true); closeDatabase() }
// Imported app modules own process-wide maintenance timers. This dedicated CLI
// process has no more work once its workers, database and server have closed.
process.exit(0)
