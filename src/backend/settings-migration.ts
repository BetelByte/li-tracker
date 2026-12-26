import type { SpindleAPI } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, type Settings } from '../shared'
import { settingsPatch } from './state'

/** An old installation-wide file has no owner. Never copy a recipient, model override or paid consent on trust. */
export async function accountSettings(api:SpindleAPI,uid:string,legacy:unknown):Promise<Settings> {
  const path='settings.json'
  if (await api.userStorage.exists(path,uid)) return settingsPatch(DEFAULT_SETTINGS,await api.userStorage.getJson(path,{userId:uid}))
  if (!legacy || typeof legacy!=='object' || !Object.keys(legacy).length) return settingsPatch(DEFAULT_SETTINGS,{})
  const old=settingsPatch(DEFAULT_SETTINGS,legacy)
  const [text,image]=await Promise.all([
    old.connectionId && api.permissions.has('generation') ? api.connections.list(uid).then(list=>list.some(c=>c.id===old.connectionId)).catch(()=>false) : false,
    old.imageGen.connectionId && api.permissions.has('image_gen') ? api.imageGen.getConnection(old.imageGen.connectionId,uid).then(c=>c?.id===old.imageGen.connectionId).catch(()=>false) : false,
  ])
  const next:Settings={...old,enabled:false,autoInject:false,scenePulseMode:'off',connectionId:text ? old.connectionId : null,model:text ? old.model : '',imageGen:{...old.imageGen,connectionId:image ? old.imageGen.connectionId : null,model:image ? old.imageGen.model : '',enhancePrompt:false}}
  await api.userStorage.setJson(path,next,{userId:uid});return next
}
