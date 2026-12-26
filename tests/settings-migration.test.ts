// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import type {SpindleAPI} from 'lumiverse-spindle-types'
import {accountSettings} from '../src/backend/settings-migration'

test('migrate safe preferences only; never transfer paid consent or another account’s profile or model',async()=>{
  const stored=new Map<string,unknown>()
  const api={permissions:{has:()=>true},connections:{list:async(uid:string)=>uid==='owner'?[{id:'text'}]:[]},imageGen:{getConnection:async(id:string,uid:string)=>uid==='owner'&&id==='image'?{id}:null},userStorage:{exists:async(_:string,uid:string)=>stored.has(uid),getJson:async(_:string,o:{userId:string})=>stored.get(o.userId),setJson:async(_:string,s:unknown,o:{userId:string})=>{stored.set(o.userId,s)}}} as unknown as SpindleAPI
  const shared={enabled:true,autoInject:true,scenePulseMode:'nudge',connectionId:'text',model:'private-text',scanEvery:3,imageGen:{connectionId:'image',model:'private-image',enhancePrompt:true},reference:{id:'private'},automation:{enabled:true}}
  const owner=await accountSettings(api,'owner',shared)
  expect(owner).toMatchObject({scanTimeoutSeconds:90,enabled:false,autoInject:false,connectionId:'text',model:'private-text',scanEvery:3,imageGen:{connectionId:'image',model:'private-image',enhancePrompt:false}})
  const other=await accountSettings(api,'other',shared);expect(other).toMatchObject({enabled:false,scenePulseMode:'off',connectionId:null,model:'',imageGen:{connectionId:null,model:'',enhancePrompt:false}})
  expect(JSON.stringify(other)).not.toContain('private');expect(other).not.toHaveProperty('automation');expect(other).not.toHaveProperty('reference')
  stored.set('owner',{...owner,enabled:true,scanTimeoutSeconds:300})
  expect(await accountSettings(api,'owner',{})).toMatchObject({enabled:true,scanTimeoutSeconds:300})
  expect(await accountSettings(api,'new',null)).toMatchObject({enabled:true,scenePulseMode:'off',scanTimeoutSeconds:90})
  expect((await accountSettings(api,'other',null)).scanTimeoutSeconds).toBe(90)
  for (const [input,seconds] of [[undefined,90],[null,90],['',90],['bad',90],[Infinity,90],[NaN,90],[-5,15],[901,900]] as const) {
    stored.set('old',{scanTimeoutSeconds:input})
    expect((await accountSettings(api,'old',null)).scanTimeoutSeconds).toBe(seconds)
  }
})
