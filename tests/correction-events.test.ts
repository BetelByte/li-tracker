// @ts-ignore Bun supplies its test runner.
import { expect, test } from 'bun:test'
import { correctionExpected, type CorrectionCommand } from '../src/corrections'
import { emptyState, type BackendMessage, type FrontendMessage, type TrackerState } from '../src/shared'

test('a delayed side scan cannot overwrite a manual edit or restore a removed entry', async () => {
  const owner = 'owner', chatId = 'journal', key = `${owner}:chats/${chatId}.json`
  const seed = emptyState(chatId)
  seed.stats = [{id:'energy',label:'Energy',value:2}, {id:'luck',label:'Luck',value:4}]
  seed.npcs=[{id:'phantom',name:'Phantom',role:'visitor',description:'',status:'',firstSeen:''}]
  const records = new Map<string,unknown>([[key,seed], [`${owner}:settings.json`,{scanMode:'sidecar'}]])
  const macros = new Map<string,(ctx:{chatId:string})=>string>()
  const messages: {uid:string; message:BackendMessage}[] = []
  let frontend!: (message:FrontendMessage, uid:string)=>void
  let published: TrackerState | null = null
  let calls = 0, idle = 0
  const gate = Promise.withResolvers<void>()
  const api = {
    permissions:{has:(p:string)=>['generation','chats','chat_mutation'].includes(p), onChanged:()=>{}},
    log:{warn:()=>{}, info:()=>{}}, on:()=>()=>{},
    registerMacro:(m:{name:string; handler:(ctx:{chatId:string})=>string})=>macros.set(m.name,m.handler),
    storage:{getJson:async()=>null},
    userStorage:{
      exists:async(path:string,uid:string)=>records.has(`${uid}:${path}`),
      getJson:async(path:string,{userId}:{userId:string})=>structuredClone(records.get(`${userId}:${path}`)),
      setJson:async(path:string,value:unknown,{userId}:{userId:string})=>{ records.set(`${userId}:${path}`,structuredClone(value)) },
    },
    chats:{getActive:async(uid:string)=>({id:uid===owner ? chatId : 'guest-chat'}),
      get:async(id:string,uid:string)=>id===(uid===owner ? chatId : 'guest-chat') ? {id} : null},
    chat:{getMessages:async(chat_id:string)=>[{chat_id,id:'start',role:'user',index_in_chat:0,content:'I wait on the pier.'},
      {chat_id,id:'turn',role:'assistant',index_in_chat:1,content:'The ferry docks.'}]},
    connections:{list:async()=>[{id:'mock',model:'mock',is_default:true}]},
    generate:{quiet:async()=>{
      calls++
      await gate.promise
      return {content:JSON.stringify({stats:seed.stats,npcs:seed.npcs,scene:{location:'Ferry dock',weather:'Mist'}})}
    }},
    onFrontendMessage:(cb:typeof frontend)=>{ frontend=cb },
    sendToFrontend:(message:BackendMessage,uid:string)=>{
      messages.push({uid,message:structuredClone(message)})
      if (uid!==owner) return
      if (message.type==='state' && message.chatId===chatId) published=structuredClone(message.state)
      if (message.type==='scan_status' && message.status.chatId===chatId && message.status.phase==='idle') idle++
    },
  }
  async function until(label:string, ready:()=>boolean) {
    const end=Date.now()+2000
    while (!ready()) {
      if (Date.now()>=end) throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(messages.at(-1)?.message)}`)
      await new Promise(r=>setTimeout(r,5))
    }
  }
  const state = () => published!
  const macro = () => macros.get('li_stats')!({chatId})
  function checkCorrections(s:TrackerState) {
    expect(s.npcs).toEqual([])
    expect(s.scene.location).toBe('Public square')
    expect(macros.get('li_brief')!({chatId})).toContain('Place: Public square')
    expect(messages.findLast(m=>m.uid===owner && m.message.type==='state')?.message).toMatchObject({writerBrief:expect.stringContaining('Place: Public square')})
    expect(s.stats.map(({id,label,value})=>({id,label,value}))).toEqual([{id:'energy',label:'Energy',value:9}])
    for (const [id,mode] of [['energy','locked'],['luck','removed']]) {
      expect(s.corrections?.find(r=>r.section==='stats' && r.id===id)?.mode).toBe(mode)
    }
  }
  async function denied(cmd:CorrectionCommand, uid=owner) {
    const start=messages.length, before=structuredClone(records)
    frontend(cmd,uid)
    await until('correction denial',()=>messages.slice(start).some(m=>m.uid===uid && m.message.type==='correction_error'))
    expect([...records]).toEqual([...before])
  }

  const original=Object.getOwnPropertyDescriptor(globalThis,'spindle')
  Object.assign(globalThis,{spindle:api})
  try {
    // A distinct Bun module key runs registration here without caching the illustration test's entry point.
    const entry='../src/backend.ts?correction-events'
    await import(entry)
    frontend({type:'get_state'},owner)
    await until('initial owner state',()=>!!published)
    const edit:CorrectionCommand={type:'correct_entry',chatId,section:'stats',id:'energy',op:'edit',
      expected:correctionExpected(state(),'stats','energy'),changes:{value:9}}
    const remove:CorrectionCommand={type:'correct_entry',chatId,section:'stats',id:'luck',op:'remove',
      expected:correctionExpected(state(),'stats','luck')}

    frontend({type:'rescan'},owner)
    await until('pending side request',()=>calls===1)
    try {
      frontend(edit,owner)
      await until('published edit',()=>state().stats.find(s=>s.id==='energy')?.value===9)
      frontend(remove,owner)
      await until('published removal',()=>!state().stats.some(s=>s.id==='luck'))
      frontend({type:'correct_entry',chatId,section:'npcs',id:'phantom',op:'remove',expected:correctionExpected(state(),'npcs','phantom')},owner)
      await until('phantom removed',()=>!state().npcs.length)
      frontend({type:'correct_entry',chatId,section:'scene',id:'scene',op:'edit',expected:correctionExpected(state(),'scene','scene'),changes:{location:'Public square'}},owner)
      await until('corrected scene published',()=>state().scene.location==='Public square')
      checkCorrections(state())
      expect(macro()).toContain('Energy: 9')
      expect(macro()).not.toContain('Luck')
    } finally {
      gate.resolve()
      await until('delayed scan completion',()=>idle>0)
    }
    checkCorrections(state())
    // The backend may discard the in-flight response. A fresh scan must still apply unrelated facts.
    const completed=idle
    frontend({type:'rescan'},owner)
    await until('fresh scan completion',()=>idle>completed && calls>=2)
    expect(state().scene.weather).toBe('Mist')
    expect(state().scan.error).toBeNull()
    checkCorrections(state())
    checkCorrections(records.get(key) as TrackerState)
    expect(macro()).toContain('Energy: 9')
    expect(macro()).not.toContain('Luck')

    await denied({...edit,changes:{value:1}}) // Old token, correct chat.
    const current={...edit,expected:correctionExpected(state(),'stats','energy'),changes:{value:1}}
    await denied({...current,chatId:'guest-chat'})
    await denied(current,'guest')
    checkCorrections(state())
  } finally {
    if (original) Object.defineProperty(globalThis,'spindle',original)
    else Reflect.deleteProperty(globalThis,'spindle')
  }
})
