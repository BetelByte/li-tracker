import type { SpindleAPI } from 'lumiverse-spindle-types'
import { DEFAULT_SETTINGS, type Settings } from '../shared'
import { settingsPatch } from './state'

/** An old installation-wide file has no owner. Never copy a recipient, model override or paid consent on trust. */
export async function accountSettings(api:SpindleAPI,uid:string,legacy:unknown):Promise<Settings> {
  const path='settings.json'
  if (await api.userStorage.exists(path,uid)) return settingsPatch(DEFAULT_SETTINGS,await api.userStorage.getJson(path,{userId:uid}))
  if (!legacy || typeof legacy!=='object' || !Object.keys(legacy).length) return settingsPatch(DEFAULT_SETTINGS,{})
  const old=settingsPatch(DEFAULT_SETTINGS,legacy)
  const text = old.connectionId && api.permissions.has('generation') && await api.connections.list(uid).then(list=>list.some(c=>c.id===old.connectionId)).catch(()=>false)
  const next:Settings={...old,enabled:false,autoInject:false,scenePulseMode:'off',connectionId:text ? old.connectionId : null,model:text ? old.model : ''}
  await api.userStorage.setJson(path,next,{userId:uid});return next
}

// A preferences edit must not erase retired fields already saved by this account.
// Only the validated Settings projection is used at runtime or sent to the drawer.
export async function saveAccountSettings(api:SpindleAPI,uid:string,next:Settings) {
  const path='settings.json'
  const previous=await api.userStorage.getJson<Record<string,unknown>>(path,{userId:uid,fallback:{}})
  await api.userStorage.setJson(path,{...previous,...next},{userId:uid})
}
