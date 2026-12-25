import type { TrackerState } from './shared'

/** Never include the API URL path, credentials, profile parameters or image bytes in frontend state. */
export interface ImageProfileBinding { id:string; label:string; provider:string; model:string; origin:string; revision:string }
export interface ImageAssetChoice { id:string; label:string }
export interface IllustrationView {
  enabled:boolean; every:number; used:number; last:string
  profile:ImageProfileBinding|null; reference:ImageAssetChoice|null
  gallery:{id:string;url:string;prompt:string}[]
  choices?:ImageAssetChoice[]
}
export interface IllustrationControl {
  type:'illustration_control'; chatId:string; action:'bind'|'pause'|'enable'|'reset'|'reference'|'choices'|'interval'
  connectionId?:string; revision?:string; every?:number; imageId?:string
}
export const AUTO_CAP = 5, COOLDOWN_MS = 5 * 60_000

/** An allowlist, not a redacted tracker dump. Never traverse the ledger, cast history, or private fields. */
export function scenePrompt({scene,outfits}:Pick<TrackerState,'scene'|'outfits'>):string {
  const field = (s:string) => s && !/[<>]/.test(s) ? s.replace(/\s+/g,' ').trim().slice(0,240) : ''
  const part = (label:string,s:string) => field(s) && `${label}: ${field(s)}`
  return [part('Setting',scene.location),part('Time',scene.datetime),part('Weather',scene.weather),
    ...outfits.slice(0,6).map(o => field(o.character) && field(o.description) && `${field(o.character)} wears ${field(o.description)}`)]
    .filter(Boolean).join('. ').slice(0,1600)
}
