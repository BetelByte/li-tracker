import type { ScenePulsePace } from '../shared'

export const pulseMarker = 'Private scene direction (do not quote):'
export function isPulsePace(value:unknown):value is ScenePulsePace {
  return value==='auto' || value==='hold' || value==='advance' || value==='neutral'
}
export function paceDirection(pace:ScenePulsePace, detected:string|null, requested:boolean) {
  if (pace==='hold') return 'Stay with the current moment. Show one immediate detail without moving the scene forward.'
  if (pace==='advance') return 'Move the scene forward by one small, observable consequence of an action already taken. Leave the player’s decision open.'
  return requested ? PULSE_SUGGESTION : pace==='auto' ? detected : null
}
export function paceNote(direction:string) {
  return `${pulseMarker} ${direction} Follow the player’s pace and limits; do not invent a threat or secret.`
}

export type PulseMessage = {readonly role: string; readonly content: string}
export type PulseAssessment = {band: 'learning' | 'steady' | 'repeating'; reason: string; suggestion: string | null}
type UserFeature = {readonly role: 'user'; readonly length: number; readonly neutral: boolean; readonly asksForMore: boolean; readonly requestedPace: boolean}
type AssistantFeature = {readonly role: 'assistant'; readonly offersChoice: boolean; readonly question?: number; readonly anchors: readonly number[]}
export type PulseFeature = UserFeature | AssistantFeature | {readonly role: 'ignored' | 'gap'}
type Turn = {user: UserFeature; assistant: AssistantFeature}

export const PULSE_WINDOW_ROWS = 24
export const PULSE_SUGGESTION = 'Show one small consequence of an action already taken, leaving the player’s response open.'
const recent = 3, maxTurns = 8, maxChars = 4096, maxAnchors = 32
const learning = (): PulseAssessment => ({band: 'learning', reason: 'Not enough recent exchanges to compare yet.', suggestion: null})
const steady = (reason = 'No clear repeated pattern in the recent exchanges.'): PulseAssessment => ({band: 'steady', reason, suggestion: null})

// Match whole replies only. Extra words, action markup, questions and emoji can
// carry a choice or change the tone. Do not strip them to find a match.
const neutral = /^(?:ok(?:ay)?|m+h+m+|h+m+|i see|go on|continue|and then|what next)[.!…]*$/i
const asksForMore = /^(?:what (?:happens (?:next|then)|next)|and then)[.!?？…]*$/i
const slowPace = /\b(?:slow(?:ly|er| down| burn)?|unhurried|linger|no (?:rush|hurry)|not so fast|take (?:our|your|my) time|take (?:it|things) easy|keep (?:this|the|that) pace|stay (?:here|with (?:this|the) moment)|quiet (?:moment|intimacy|time together)|(?:sit|stay) (?:together )?(?:quietly|in silence)|just (?:hold|cuddle|kiss) me)\b/i
const boundary = /\b(?:no|stop|pause|enough|avoid|skip|rather not|do not|don['’]t|not comfortable|boundar(?:y|ies))\b/i
const choice = /\b(?:choose|pick|either|which|option|would you|or)\b|(?:^|\n)\s*(?:[-*]|[a-c1-9][).])\s/im
const questionCue = /[?？]|(?:^|[.!\n])\s*["“']?(?:may i|shall (?:i|we)|(?:do|did|will|can|could|are) you)\b/i

// Only a single, final, open question qualifies. A polar question, a menu, or
// an ordinary acknowledgment of any question is not evidence of a loop.
function openQuestion(s: string) {
  const q = /(?:^|[.!\n])\s*["“']?((?:what|how|where|when|why|who)\b[^.!?？\n]*)[?？]["”']?\s*$/i.exec(s)
  if (!q || /[?？]/.test(s.slice(0, q.index))) return undefined
  const tokens = words(q[1])
  return tokens.length >= 4 ? hash32(tokens.join(' ')) : undefined
}

const hiddenBlock = /^(?:think|thinking|thought|analysis|reasoning|scene|dashboard|hiddenplots|json|tracker|cyoa(?:-multi|-major)?)$/
// Known wrappers can contain nested tags. Unknown top-level markup, broken
// nesting, and ambiguous delimiters produce a gap rather than story evidence.
function storyOnly(content: string) {
  if (!/[<>]/.test(content)) return {text: content.trim(), card: false}
  const stack: string[] = [], visible: string[] = []
  let from = 0, card = false
  for (const tag of content.matchAll(/<(\/?)([\w-]+)(?:\s+[^<>]*?)?\s*(\/?)>/g)) {
    const between = content.slice(from, tag.index)
    if (/[<>]/.test(between)) return null
    const name = tag[2].toLowerCase()
    if (!stack.length) {
      if (!hiddenBlock.test(name) || tag[1]) return null
      visible.push(between)
      card ||= name.startsWith('cyoa')
    }
    if (tag[1]) {
      if (stack.pop() !== name) return null
    } else if (!tag[3]) stack.push(name)
    from = tag.index! + tag[0].length
  }
  const rest = content.slice(from)
  if (stack.length || /[<>]/.test(rest)) return null
  visible.push(rest)
  return {text: visible.join(' ').trim(), card}
}

function words(s: string) {
  return s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

// Hash adjacent word pairs so shared phrasing counts more than a shared topic.
// Keep the smallest distinct hashes for a small, order-independent overlap sample.
function hash32(value: string) {
  let hash = 2166136261
  for (let j = 0; j < value.length; j++) hash = Math.imul(hash ^ value.charCodeAt(j), 16777619)
  return hash >>> 0
}
function anchors(tokens: string[]) {
  const hashes = new Set<number>()
  for (let i = 1; i < tokens.length; i++) {
    const pair = tokens[i-1] + ' ' + tokens[i]
    hashes.add(hash32(pair))
  }
  return [...hashes].sort((a,b) => a-b).slice(0, maxAnchors)
}

/** Extract bounded, text-free features for a transient in-memory window. */
export function pulseFeatures({role, content}: PulseMessage): PulseFeature {
  if (role !== 'user' && role !== 'assistant') return {role: 'ignored'}
  // Do not cross broken exchanges or truncate away a possible boundary.
  if (typeof content !== 'string' || content.length > maxChars) return {role: 'gap'}
  const story = storyOnly(content)
  if (!story?.text || (story.card && role === 'user')) return {role: 'gap'}
  const {text, card} = story
  if (role === 'user') return {role, length: words(text).length, neutral: neutral.test(text), asksForMore: asksForMore.test(text),
    requestedPace: slowPace.test(text) || boundary.test(text)}
  const menu = card || choice.test(text)
  const question = menu ? undefined : openQuestion(text)
  return {role, anchors: anchors(words(text)), offersChoice: menu || questionCue.test(text), ...(question !== undefined && {question})}
}

function similar(a: readonly number[], b: readonly number[]) {
  if (Math.min(a.length, b.length) < 5) return false // Do not score short exchanges of banter.
  const sample = [...new Set([...a, ...b])].sort((x,y) => x-y).slice(0, maxAnchors)
  const common = sample.filter(hash => a.includes(hash) && b.includes(hash)).length
  return common >= 0.6 * sample.length
}

/** Supply features oldest first, through the committed user. No history is retained. */
export function assessPulseFeatures(features: readonly PulseFeature[]): PulseAssessment {
  const end = features.length - 1
  if (features[end]?.role !== 'user') return learning()
  const start = Math.max(0, features.length - PULSE_WINDOW_ROWS)
  const turns: Turn[] = [] // newest first; each user reply with its preceding assistant
  let requestedPace = false
  let reply: UserFeature | undefined
  for (let i = end; i >= start && turns.length < maxTurns; i--) {
    const f = features[i]
    if (f.role === 'ignored') continue
    if (f.role === 'user' && !reply) {
      reply = f
      requestedPace ||= f.requestedPace
    } else if (f.role === 'assistant' && reply) {
      turns.push({user: reply, assistant: f})
      reply = undefined
    } else break
  }
  if (requestedPace) return steady('A recent user reply sets a limit or asks to keep the pace.')
  if (turns.length < recent + 2) return learning()

  const tail = turns.slice(0, recent)
  // Lower median: a single long reply must not set the baseline.
  const history = turns.slice(recent).map(t => t.user.length).sort((a,b) => a-b)
  const baseline = history[Math.floor((history.length - 1) / 2)]
  if (baseline < 4 || tail.some(t => t.user.length > baseline / 2)) return steady()
  const question = tail[0].assistant.question
  const sameQuestion = question !== undefined && tail.every(t => t.assistant.question === question && t.user.asksForMore)
  const sameBeat = tail.every(t => !t.assistant.offersChoice && (t.user.neutral || t.user.asksForMore)) &&
    tail.every((t, i) => tail.slice(i + 1).every(other => similar(t.assistant.anchors, other.assistant.anchors)))
  if (!sameQuestion && !sameBeat) return steady()
  return {band: 'repeating', reason: sameQuestion
    ? 'Three turns end with the same open question. Each user reply asks what happens next and is shorter than usual.'
    : 'Three assistant turns use similar phrasing. Each user reply is a short acknowledgment or continuation, shorter than usual.',
    suggestion: sameQuestion ? 'Replace the repeated question with one observable detail that answers part of it. Leave the player’s decision open.' : PULSE_SUGGESTION}
}

export function assessPulse(messages: readonly PulseMessage[]): PulseAssessment {
  return assessPulseFeatures(messages.slice(-PULSE_WINDOW_ROWS).map(pulseFeatures))
}
