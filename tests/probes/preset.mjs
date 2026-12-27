// Only run via preset.sh. All host imports resolve inside its disposable tree.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mock } from 'bun:test'
let fetches = 0
globalThis.fetch = () => { fetches++; throw Error('Network disabled') }
mock.module('sharp', () => ({default: Object.assign(() => { throw Error('Images disabled') }, {concurrency() {}, cache() {}})}))
const { WorkerHost } = await import('./src/spindle/worker-host')
const { initMacros } = await import('./src/macros')
const { initDatabase, closeDatabase } = await import('./src/db/connection')
const { createCharacter } = await import('./src/services/characters.service')
const { createChat, createMessage } = await import('./src/services/chats.service')
const { createConnection } = await import('./src/services/connections.service')
const { createPreset } = await import('./src/services/presets.service')
const { dryRunGeneration, stopGenerationSweep } = await import('./src/services/generate.service')
const published = await Bun.file('published.json').json()
const db = initDatabase(':memory:')
db.run('PRAGMA foreign_keys = OFF'); db.run(await Bun.file('src/db/baseline.sql').text())
initMacros()
const user = 'fixture-user', place = 'Fixture wharf', hidden = 'Fixture secret', saved = 'Look at the pier.'
const character = createCharacter(user, {name:'Guide'})
const chat = createChat(user, {character_id:character.id}).id
const row = createMessage(chat, {is_user:true, name:'Player', content:saved}, user)
const connection = await createConnection(user, {name:'offline', model:'fixture', provider:'custom', api_url:'https://unused.invalid'})
const perms = ['chats','chat_mutation','generation','interceptor']
// Observe the context at the tracker callback, after worker-runtime rebuilds it.
// Forward the exact context and return value. Do not construct a macro context here.
await Bun.write('entry.mjs', `const register = spindle.registerMacro.bind(spindle);
spindle.registerMacro = def => register({...def, handler(ctx) {
  spindle.log.info('HANDLER ' + JSON.stringify([def.name, ctx.chatId, ctx.env.chat.id,
    ctx.env.extra.userId, ctx.userId ?? null, ctx.env.variables.chat instanceof Map]));
  return def.handler(ctx);
}});
await import('./tracker.mjs');`)
const manifest = {identifier:'probe', name:'Probe', permissions:perms, entry_backend:pathToFileURL(resolve('entry.mjs')).href}
const host = new WorkerHost('probe', manifest, {id:'probe', identifier:'probe', metadata:{install_scope:'user', installed_by_user_id:user}})
host.hasPermission = p => perms.includes(p)
const choice='I publicly promise to pay the ferry fare.', thread='Midnight cargo exchange'
const records = new Map([['settings.json', JSON.stringify({promptOutput:'brief', autoInject:true, cyoa:{enabled:true}})],
  [`chats/${chat}.json`, JSON.stringify({scene:{location:place}, secrets:[{holder:'Guide',topic:hidden}], plots:[{title:thread,detail:'Unrevealed',unlock:'Inspect the hold'}], ledger:{majorChoices:[{id:'choice',at:10,messageId:'card',choice}]},cyoa:{lastMajor:choice}})]])
const warm = Promise.withResolvers(), fatal = Promise.withResolvers()
let settingsAck
let before, calls, state
const worker = Bun.spawn([process.execPath, '--no-install', '--no-env-file', 'src/spindle/worker-runtime.ts'], {
  stdout:'ignore', stderr:'inherit', ipc(m) { Promise.resolve().then(() => handle(m)).catch(fatal.reject) },
  onExit() { fatal.reject(Error('Worker exited')) },
})
host.runtime = {mode:'process', postMessage(m) {
  if (m.type === 'intercept_request') { assert.equal(before, undefined); before = m }
  worker.send(m)
}}
function handle(m) {
  const reply = result => worker.send({type:'response', requestId:m.requestId, result})
  switch (m.type) {
    case 'register_macro': case 'register_interceptor': case 'macro_result': case 'intercept_result': return host.handleMessage(m)
    case 'subscribe_event': case 'register_frontend_runtime_capability': return
    case 'permissions_get_granted': return reply(perms)
    case 'storage_read': return reply('null')
    case 'user_storage_exists': return reply(records.has(m.path))
    case 'user_storage_read': assert.ok(records.has(m.path)); return reply(records.get(m.path))
    case 'user_storage_write': assert.equal(m.path,'settings.json'); records.set(m.path,m.data); return reply(true)
    case 'chats_get': return reply({id:chat})
    case 'chat_get_messages': return reply([{...row, role:'user'}])
    case 'log':
      assert.ok(!['error','warn'].includes(m.level), m.message)
      if (m.message.startsWith('HANDLER ')) calls.push(JSON.parse(m.message.slice(8)))
      if (m.message === '__worker_ready__') worker.send({type:'event', event:'CHAT_SWITCHED', payload:{chatId:chat}, userId:user})
      return
    case 'frontend_message':
      if (m.payload.type === 'error') throw Error(m.payload.message)
      if (m.payload.type === 'state' && m.payload.chatId === chat && !m.payload.waitingForFirstMessage) {
        state = m.payload; warm.resolve(); settingsAck?.resolve()
      }
      return
    default: throw Error(`Unexpected worker RPC: ${m.type}`)
  }
}
const brief = 'LI-TRACKER WRITER BRIEF', card = 'CYOA choices —'
const count = (text, needle) => text.split(needle).length - 1
async function run() {
  worker.send({type:'init', manifest, storagePath:process.cwd(), host:{descriptorVersion:1,lumiverseVersion:'1.3.0',capabilities:{},extensionInstallationId:'probe'}})
  await warm.promise
  assert.ok(state.writerBrief.includes(place)); assert.ok(!state.writerBrief.includes(hidden))
  assert.ok(state.settings.autoInject)
  for (const format of ['brief','full']) for (const auto of [true,false]) {
    settingsAck=Promise.withResolvers()
    host.sendFrontendMessage({type:'save_settings',settings:{autoInject:auto,promptOutput:format}},user,'probe')
    await settingsAck.promise
    assert.equal(state.settings.promptOutput,format); assert.equal(state.settings.autoInject,auto)
    for (const detail of ['full','compact','off']) await placement(auto,detail,format)
  }
  assert.equal(fetches,0)
}
async function placement(auto,detail,format) {
    const variables = structuredClone(published.promptVariables)
    variables['blk-li-state'].li_detail = detail
    const preset = createPreset(user, {name:published.name, provider:'loom', prompt_order:published.blocks,
      metadata:{promptVariables:variables}, parameters:{samplerOverrides:published.samplerOverrides,customBody:published.customBody},
      prompts:{promptBehavior:published.promptBehavior,completionSettings:published.completionSettings,advancedSettings:published.advancedSettings}})
    before = undefined; calls = []
    const result = await dryRunGeneration({userId:user, chat_id:chat, connection_id:connection.id, preset_id:preset.id, force_preset_id:true, include_request_messages:true})
    const after = result.request_messages, text = after.map(m=>m.content).join('\n'), pre = before.messages.map(m=>m.content).join('\n')
    const names = [...new Set(calls.map(c=>c[0]))].sort()
    console.log(`format=${format} auto=${auto} detail=${detail}`, 'handlers:', names.join(','), 'brief before/after:',count(pre,brief),count(text,brief),'cards:',count(pre,card),count(text,card))
    const fields = detail==='full' ? ['li_tracker'] : detail==='compact' ? ['li_scene','li_relationships','li_secrets','li_ledger'] : []
    assert.deepEqual(names,['li_on','li_cyoa',...fields].sort())
    for (const [, ...context] of calls) assert.deepEqual(context,[chat,chat,user,null,true])
    assert.equal(before.context.chatId,chat); assert.equal(before.context.userId,user); assert.equal(before.context.dryRun,true)
    const marker=format==='brief' ? brief : 'LI-TRACKER STATE', cue=state.plotCue
    assert.ok(cue.includes(choice)); assert.ok(!cue.includes(thread) && !cue.includes(hidden))
    assert.equal(count(pre,marker),Number(detail==='full')); assert.equal(count(text,marker),Number(auto || detail==='full'))
    assert.equal(count(text,cue),Number(auto || detail==='full')); assert.equal(count(text,place),Number(auto || detail==='full' || format==='full' && detail==='compact'))
    assert.equal(count(text,hidden),Number(format==='full' && (auto || detail!=='off')))
    assert.equal(count(text,thread),Number(format==='full' && (auto || detail==='full')))
    assert.equal(count(pre,card),1); assert.equal(count(text,card),1)
    const placed = after.findIndex(m=>m.content.includes(marker)), history = after.findIndex(m=>m.content===saved)
    assert.ok(history >= 0); assert.ok(!text.includes('{{li_'))
    if (placed === -1) return
    assert.ok(placed < history); assert.equal(after[placed].role,'system')
    assert.ok(after[placed].content.includes(cue))
    if (format==='brief') assert.ok(after[placed].content.includes(state.writerBrief))
    if (detail === 'full') assert.ok(after[placed].content.includes('Li-Tracker canon:'))
    else { assert.equal(placed,history-1); if (format==='brief') assert.equal(after[placed].content,state.writerBrief) }
}
const watchdog = setTimeout(()=>fatal.reject(Error('Probe watchdog expired')),30000)
let code=0
try { await Promise.race([fatal.promise,run()]) } catch(e) { console.error(e); code=1 }
finally { clearTimeout(watchdog); worker.kill(); await worker.exited; host.messageGenerations.dispose(); stopGenerationSweep(); closeDatabase() }
process.exit(code)
