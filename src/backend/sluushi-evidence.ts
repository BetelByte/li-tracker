import { SLUUSHI_LIMITS as limits } from '../companion'
import { storyRole } from './turn-gate'

type PublicTurn = {turn:number; role:'assistant'|'user'; speaker:string; text:string}
const record = (v:unknown):v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const index = (v:unknown):v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v < Number.MAX_SAFE_INTEGER
const maxInput = limits.evidenceChars * limits.tail

// Host interceptors can register arbitrary XML names. Even familiar HTML can
// be a styled thought box or a card. Never unwrap a tag to obtain evidence.
// Use sticky tokens so a malformed opener cannot be skipped by a later match.
const openTag = /<([a-z][\w.:-]*)(?:\s+[a-z_:][\w.:-]*(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s"'`=<>/]+))?)*\s*(\/?)>/iy
const closeTag = /<\/([a-z][\w.:-]*)\s*>/iy
const squareTag = /(\[\[?)\s*(\/\s*)?([a-z][\w:-]*)\s*(\]\]?)/iy
const arrayStart = /\[\s*(?=["{\[\]\d-])/y
const citation = /\[turn [1-9]\d{0,15}\]/iy
const voiceCue = /^(?:angry|calm|chuckling|confident|confused|delighted|embarrassed|excited|gasping|groaning|happy|hesitant|laughing|nervous|panting|sad|sarcastic|satisfied|screaming|shouting|sighing|sleepy|snoring|sobbing|surprised|whispering|yawning)$/i
function token(re:RegExp, raw:string, i:number) { re.lastIndex = i; return re.exec(raw) }

// Outside wrappers, these forms can carry executable macros, Markdown UI,
// spoilers, encoded markup or structured data. Do not evaluate or decode any.
const ambiguous = /[{}\\`]|\|\||%%|~~~|&(?:#|[a-z][a-z0-9]+;|(?:lt|gt|amp)\b)|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069]|\b(?:(?:javascript|vbscript):|data:[^\s,]*,)/i
// Reject the entire passage, not just the label: a tracker value can continue
// on arbitrary subsequent lines. Match field syntax, not words in dialogue.
const field = /(?:^|[;|,])[ \t#*_"'\-]*(?:tracker|scene|place|time|location|date\s*time|time\s*of\s*day|weather|outfits?|relationships?(?:\s*\([^\n)]*\))?|secrets?|(?:hidden[ _-]?)?plots?|motives?|intents?|wants|why|knows|unaware|holder|unlock|revealed|who|topic|detail|progress|ledger|flags|npcs?|(?:character[ _-]?|persona[ _-]?)?stats|bond|trust|arousal|mood|tension|cyoa|metadata|persona|scenario|first_mes|mes_example|personality|description)["'*_ \t]*[:=]/im
const thoughtHeading = /^[ \t#*_"'\-]*(?:analysis|reasoning|thinking|chain of thought|(?:private |internal |hidden |inner )?thoughts?)["'*_ \t]*(?:[:=]|$)/im
const privateField = /\b(?:(?:hidden|true|private)[ _-]?(?:motives?|plots?|thoughts?)|spindle_metadata|reasoningBySwipe|personaStats|revealedPlots|majorChoices|stagedPicks?)[*_"' \t]*[:=]/i
const injected = /\b(?:LI-TRACKER (?:STATE|WRITER BRIEF)|Private Li-Tracker note|Private scene direction|li_(?:tracker|state_json|motives|secrets|plots))\b/i

// Host tags with a :modifier can close with either the full or base name.
function matchesClose(open:string|undefined, close:string) {
  return open === close || open?.split(':',1)[0] === close
}

function prose(raw:string, answer:boolean):string {
  if (typeof raw !== 'string' || !raw || raw.length > maxInput) return ''
  const stack:string[] = [], pieces:string[] = []
  let start = 0
  for (let i = 0; i < raw.length;) {
    const c = raw[i]
    if (!'<[]>'.includes(c)) { i++; continue }
    if (!stack.length) pieces.push(raw.slice(start,i))
    let end:number
    if (raw.startsWith('<!--',i)) {
      const close = raw.indexOf('-->',i+4)
      // Delimiters inside a comment can open an interceptor outside the
      // comment in the host's raw-text pass. Do not mix the two grammars.
      if (close < 0 || raw.indexOf('--',i+4) !== close || /[<>\[\]{}]|\b(?:start|end|begin|stop)\b|_(?:start|end)\b/i.test(raw.slice(i+4,close))) return ''
      end = close+3
    } else if (c === '<' || c === '>') {
      const close = token(closeTag,raw,i), open = close ? null : token(openTag,raw,i)
      if (close) {
        if (!matchesClose(stack.pop(),'<'+close[1].toLowerCase())) return ''
        end = closeTag.lastIndex
      } else if (open) {
        const name = open[1].toLowerCase()
        if (!open[2] && name !== 'br' && name !== 'hr' && name !== 'img') stack.push('<'+name)
        end = openTag.lastIndex
      } else if (/\d\s*$/.test(raw.slice(Math.max(0,i-4),i)) && /^\s*\d/.test(raw.slice(i+1,i+5))) {
        if (!stack.length) pieces.push(c)
        start = ++i; continue
      } else return ''
    } else {
      if (answer && token(citation,raw,i)) {
        end = citation.lastIndex
        if (raw[end] === '(' || raw[end] === ':') return ''
        if (!stack.length) pieces.push(raw.slice(i,end))
        start = i = end; continue
      }
      const tag = token(squareTag,raw,i)
      if (tag && tag[1].length === tag[4].length) {
        const name = tag[3].toLowerCase(), key = tag[1]+name
        end = squareTag.lastIndex
        if (tag[2]) { if (!matchesClose(stack.pop(),key)) return '' }
        else if (!(tag[1] === '[' && voiceCue.test(name))) stack.push(key)
      } else if (stack.length && c === '[' && token(arrayStart,raw,i)) {
        // Tracker JSON can nest arrays inside an XML wrapper. Track their
        // boundaries too; a closing XML tag must not cross an open bracket.
        stack.push('array'); end = i+1
      } else if (c === ']' && stack.at(-1) === 'array') {
        stack.pop(); end = i+1
      } else return ''
      // Do not detach a Markdown link label from its private URL or title.
      if (raw[end] === '(' || raw[end] === ':') return ''
    }
    if (!stack.length) pieces.push(' ')
    start = i = end
  }
  if (stack.length) return ''
  pieces.push(raw.slice(start))
  const text = pieces.join('').replace(/\r\n?/g,'\n').trim()
  // A saved tracker field is not evidence. The same label in an answer can
  // organize an ordinary explanation (e.g. “Knows: ... [turn 1].”).
  if (ambiguous.test(text) || thoughtHeading.test(text) || privateField.test(text) || injected.test(text) ||
      (!answer && (field.test(text) || /\bmotives?["'*_ \t]*[:=]/i.test(text)))) return ''
  return text.replace(/[\t ]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n')
}

function clip(text:string, cap:number) {
  return text.slice(0,cap).replace(/[\ud800-\udbff]$/,'').trimEnd()
}
export function answerText(raw:string):string { return clip(prose(raw,true),limits.reply) }

/** WorkerHost.getMessages returns the selected saved swipe in `content`.
 * `extra` is required for visibility/role checks only. Never use an alternate
 * swipe, a draft, a reasoning field, a render result, or a metadata fallback. */
export function publicTurns(chatId:string, rows:unknown[]):PublicTurn[] {
  if (typeof chatId !== 'string' || !chatId.trim() || !Array.isArray(rows)) return []
  const tail = rows.slice(-limits.tail).filter(record).filter(r => r.chat_id === chatId)
  const out:PublicTurn[] = []
  let size = 2 // JSON array delimiters
  for (const r of tail.reverse()) {
    const n = r.index_in_chat
    if (!index(n) || typeof r.id !== 'string' || !r.id.trim() || typeof r.is_user !== 'boolean' ||
        !record(r.extra) || typeof r.content !== 'string' || r.content.length > maxInput ||
        tail.filter(other => other.id === r.id || other.index_in_chat === n).length !== 1) continue
    const role = storyRole(r)
    if (!role || r.content.trim() === '(attached)') continue
    const name = typeof r.name === 'string' ? r.name.trim() : ''
    const speaker = /^[\p{L}\p{M}\p{N} .'’_-]{1,80}$/u.test(name) ? name : role
    const text = clip(prose(r.content,false),limits.perTurn)
    if (!text) continue
    const turn = {turn:n+1,role,speaker,text}, cost = JSON.stringify(turn).length + (out.length ? 1 : 0)
    if (size+cost > limits.evidenceChars) break
    size += cost; out.push(turn)
  }
  return out.sort((a,b) => a.turn-b.turn)
}
