import type { TrackerState, Settings } from './shared'

/** Never include the API URL path, credentials, profile parameters or image bytes in frontend state. */
export interface ImageProfileBinding { id:string; label:string; provider:string; model:string; origin:string; revision:string }
export interface ImageAssetChoice { id:string; label:string }
export interface GalleryItem {
  id:string; url:string; prompt:string
  source?:{messageId:string;swipeId:number;revision:string}
  kind?:'auto'|'manual'
}
export interface IllustrationView {
  enabled:boolean; every:number; used:number; last:string
  profile:ImageProfileBinding|null; reference:ImageAssetChoice|null
  gallery:GalleryItem[]
  choices?:ImageAssetChoice[]; readiness?:string
}
export interface IllustrationControl {
  type:'illustration_control'; chatId:string; action:'bind'|'pause'|'enable'|'reset'|'reference'|'choices'|'interval'
  connectionId?:string; revision?:string; every?:number; imageId?:string
}
export const AUTO_CAP = 5, COOLDOWN_MS = 5 * 60_000

export function visualScopeReduced(old: Settings, next: Settings) {
  return old.enabled && (!next.enabled || (['scene','weather','outfits'] as const).some(k => old.trackers[k] && !next.trackers[k]))
}

/** FNV-1a-128 over the exact UTF-8 bytes. A revision marker, NOT authentication.
 * Use one algorithm everywhere, including HTTP LAN browsers without SubtleCrypto. */
export async function contentRevision(content:string):Promise<string> {
  let hash = 0x6c62272e07bb014262b821756295c58dn
  for (const byte of new TextEncoder().encode(content)) {
    hash = BigInt.asUintN(128,(hash ^ BigInt(byte)) * 0x1000000000000000000013bn)
  }
  return `fnv128:${hash.toString(16).padStart(32,'0')}`
}

// Reject entire values, not just suspicious substrings and their separators.
const unsafe = /[<>{}\[\]`=\\/@#|_]|(?:\b[a-z][\w+.-]*:)(?!\d)|\bwww\.|[\p{L}\d]\.[\p{L}\d]|\b(?:sk|pk)-\S+|\b[\w+-]{24,}|\b(?:thoughts?|thinks?|thinking|thought|secret\w*|private|hidden|unrevealed|remember\w*|imagin\w*|knows?|knew|wish\w*|wonder\w*|metadata|password|token|credential\w*|api\s*key|endpoint|bearer)\b/iu
const field = (s:string) => typeof s === 'string' && s.length <= 240 && !unsafe.test(s) ? s.replace(/\s+/g,' ').trim() : ''

type VisibleScene = Partial<Record<'datetime'|'location'|'weather',string>>
// Only accept closed, plain direct children of an exact top-level <scene>.
// A nested tag invalidates its containing value. Stop on ambiguous syntax.
function visibleTurn(text:string) {
  const stack:string[] = [], prose:string[] = []
  let scene:VisibleScene = {}, pending:VisibleScene|undefined, leafStart = -1, cursor = 0
  const input = text.slice(0,12000)
  for (const tag of input.matchAll(/<(\/?)([\w-]+)(?:\s+[^<>]*?)?\s*(\/?)>/g)) {
    const gap = input.slice(cursor,tag.index)
    if (/[<>]/.test(gap)) return {scene,prose}
    if (!stack.length) {
      // Do not interpret example markup inside quotes, code, JSON or metadata.
      const stop = gap.search(/[{}\[\]`"“”]|(?:^|\n)\s*(?:[\w -]+:|---|~~~)/u)
      prose.push(stop < 0 ? gap : gap.slice(0,stop))
      if (stop >= 0) return {scene,prose}
    }
    const [raw,close,name,self] = tag, end = tag.index! + raw.length
    if (close) {
      if (stack.pop() !== name || raw !== `</${name}>`) return {scene,prose}
      if (pending && leafStart >= 0 && stack.length === 1 && (name === 'location' || name === 'datetime' || name === 'weather')) {
        pending[name] = field(input.slice(leafStart,tag.index))
      }
      if (pending && !stack.length) { scene = pending; pending = undefined }
      leafStart = -1
    } else {
      leafStart = pending && stack.length === 1 && raw === `<${name}>` ? end : -1
      if (!stack.length && raw === '<scene>') pending = {}
      if (!self) stack.push(name)
    }
    cursor = end
  }
  if (!stack.length) prose.push(input.slice(cursor).split(/[<>{}\[\]`"“”]|(?:^|\n)\s*(?:[\w -]+:|---|~~~)/u,1)[0])
  return {scene,prose}
}

const verb = /^(?:walk(?:s|ed)?|runs?|ran|stepped|steps?|stands?|stood|sits?|sat|kneels?|knelt|turn(?:s|ed)?|rais(?:e[sd]?)|lift(?:s|ed)?|open(?:s|ed)?|clos(?:e[sd]?)|holds?|held|carr(?:y|ies|ied)|wav(?:e[sd]?)|reach(?:es|ed)?|lean(?:s|ed)?|point(?:s|ed)?|cross(?:es|ed)?|pull(?:s|ed)?|push(?:es|ed)?|pick(?:s|ed)?|look(?:s|ed)?|smil(?:e[sd]?)|nod(?:s|ded)?|jump(?:s|ed)?|set[s]?|plac(?:e[sd]?)|draws?|drew|takes?|took|grasp(?:s|ed)?|grip(?:s|ped)?|climb(?:s|ed)?|slides?|slid|brush(?:es|ed)?)$/i
const modifier = /^(?:a|an|the|her|his|their|one|both|towards?|at|on|to|into|onto|through|across|with|by|over|under|beside|from|against|of|above|around|past|along|behind|between|red|blue|green|golden|wooden|silver|brass|copper|glass|dark|bright|small|large|tall|heavy|long|old|rusty|worn|wet|open|stone|iron|leather|paper|flickering|glowing|black|white|narrow|wide|cracked|folded)$/i
const terminal = /^(?:up|down|out|forward|back|left|right|away|slowly|carefully|quietly|hands?|arms?|head|eyes?|doors?|windows?|table|chair|bridge|street|lantern|torch|cup|book|map|bag|coat|hat|umbrella|sword|key|platform|stairs|steps|gate|archway|railing|counter|shelf|shoulder|face|fingers?|lamp|floor|wall|ground|path|basket|bottle|letter|box|rope|ladder|curtain|bench|water|river|crowd|light|rain|mist|fog|sky|horizon|station|courtyard|cloak|hood|scarf|boots|balcony|doorway|candle|tray|blade|camera|telescope|flowers?)$/i
const standalone = /^(?:walk|run|ran|step|stand|stood|sit|sat|kneel|knelt|turn|wave|lean|smil|nod|jump|look|climb)/i

function currentAction(prose:string[]) {
  let result:{actor:string;line:string}|undefined
  for (const paragraph of prose) for (const sentence of paragraph.split(/(?<=[.!?])\s+|\n+/)) {
    const line = sentence.trim().replace(/^\*+|\*+$/g,'')
    if (unsafe.test(line)) continue
    const m = /^([\p{Lu}][\p{L}'’-]{0,30}(?: [\p{Lu}][\p{L}'’-]{0,30}){0,3}) (?:(slowly|carefully|quietly|gently|quickly) )?([a-z]+)\b(.*)$/u.exec(line)
    if (!m || !verb.test(m[3])) continue
    const words = m[4].trimStart().match(/^[a-zA-Z]+(?: [a-zA-Z]+)*/)?.[0].split(' ') ?? []
    let complete = 0
    for (let i=0;i<Math.min(words.length,24);i++) {
      if (terminal.test(words[i])) complete=i+1
      else if (!modifier.test(words[i])) break
    }
    if (complete || standalone.test(m[3])) result={actor:m[1],line:[m[1],m[2],m[3],...words.slice(0,complete)].filter(Boolean).join(' ')}
  }
  return result
}

/** Never traverse the ledger, cast history, or private fields. */
export function scenePrompt({scene,outfits}:Pick<TrackerState,'scene'|'outfits'>,settings:Settings,turnText?:string):string {
  if (!settings.enabled) return ''
  const t = settings.trackers
  if (turnText === undefined) {
    const part = (label:string,s:string) => field(s) && `${label}: ${field(s)}`
    return [t.scene && part('Setting',scene.location),t.scene && part('Time',scene.datetime),t.weather && part('Weather',scene.weather),
      ...(t.outfits ? outfits.slice(0,6) : []).map(o => field(o.character) && field(o.description) && `${field(o.character)} wears ${field(o.description)}`)]
      .filter(Boolean).join('. ').slice(0,1600)
  }
  const turn = visibleTurn(turnText), action = currentAction(turn.prose)
  const fact = (k:keyof VisibleScene) => turn.scene[k] ?? field(scene[k])
  const location = t.scene && fact('location'), time = t.scene && fact('datetime'), weather = t.weather && fact('weather')
  const outfit = t.outfits && action && outfits.find(o => field(o.character).toLowerCase() === action.actor.toLowerCase())
  const context = [location,time,weather].filter(Boolean).join(' · ')
  if (!action && !context) return ''
  return [`Illustrate a single moment${context ? ` (${context})` : ''}${action ? `: ${action.line}` : ''}.`,
    outfit && field(outfit.description) && `Clothing for ${action!.actor}: ${field(outfit.description)}.`].filter(Boolean).join(' ')
}
