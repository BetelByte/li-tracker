/**
 * Li-Tracker — shared contract between the backend module (Bun runtime) and the
 * frontend module (browser). Both bundles import this file; keep it dependency-free.
 *
 * Section overview
 *  - TrackerState : the per-chat story state the side LLM maintains
 *  - Settings     : user settings (drawer tab)
 *  - Macros       : macro names the preset can use (push model)
 *  - Messages     : frontend <-> backend message types
 */

/* ------------------------------------------------------------------ */
/* Tracker state                                                       */
/* ------------------------------------------------------------------ */

import type { CorrectionCommand, CorrectionRule } from './corrections'
import type { ImageProfileBinding, IllustrationView, IllustrationControl } from './illustrations'

export const STATE_VERSION = 1 as const

export type WeatherKind =
  | 'clear'
  | 'partly'
  | 'cloudy'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'fog'
  | 'wind'
  | 'heat'
  | 'cold'

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night' | 'unknown'

export type Tension = 'low' | 'medium' | 'high'

export interface Scene {
  /** Free text, e.g. "Tuesday, 14 March 1887 · 9:40 pm" */
  datetime: string
  location: string
  weather: string
  weatherKind: WeatherKind
  timeOfDay: TimeOfDay
}

export interface Outfit {
  id: string
  character: string
  /** One-word style label, e.g. "formal" */
  look: string
  /** What they are wearing right now: garments, fit, condition */
  description: string
}

export interface Relationship {
  id: string
  from: string
  to: string
  stage: string
  /** 0–100 */
  bond: number
  /** 0–100 */
  trust: number
  /** 0–100 */
  arousal: number
  mood: string
  tension: Tension
  /** What changed recently */
  note: string
  /** Last ~12 bond values (oldest first) for sparklines */
  history: number[]
}

export interface Secret {
  id: string
  holder: string
  topic: string
  knows: string[]
  unaware: string[]
  detail: string
  revealed: boolean
}

export interface Stat {
  id: string
  label: string
  value: string | number
  /** When set with a numeric value, renders as a bar */
  max?: number
  icon?: string
  group?: string
}

export interface Npc {
  id: string
  name: string
  role: string
  description: string
  status: string
  firstSeen: string
}

export interface Plot {
  id: string
  title: string
  detail: string
  /** The concrete thing that exposes it */
  unlock: string
  /** 0–100 */
  progress: number
  revealed: boolean
}

export interface Motive {
  id: string
  who: string
  wants: string
  why: string
  status: string
}

export interface MajorChoice {
  id: string
  choice: string
  /** epoch ms */
  at: number
  messageId?: string
}

export interface Ledger {
  flags: Record<string, string | number | boolean>
  majorChoices: MajorChoice[]
  revealedPlots: string[]
}

export interface StagedPick {
  title: string
  cost: number
}

export interface ScanInfo {
  /** epoch ms of the last successful scan; 0 = never */
  lastAt: number
  durationMs: number
  model: string
  error: string | null
  /** true when the last scan re-read the whole chat instead of the tail */
  full: boolean
  /** how many chat messages the last scan saw */
  messages: number
}

export interface TrackerState {
  version: typeof STATE_VERSION
  chatId: string
  /** epoch ms */
  updatedAt: number
  /** chat message count at the time of the last scan */
  messageCount: number
  /** User corrections apply only to this extension-owned chat record. Not model input. */
  corrections?: CorrectionRule[]
  scan: ScanInfo
  scene: Scene
  outfits: Outfit[]
  relationships: Relationship[]
  secrets: Secret[]
  /** {{char}} / protagonist stats */
  stats: Stat[]
  /** {{user}} persona stats */
  personaStats: Stat[]
  npcs: Npc[]
  plots: Plot[]
  motives: Motive[]
  ledger: Ledger
  cyoa: {
    staged: StagedPick[]
    lastMajor: string | null
  }
}

export function emptyState(chatId: string): TrackerState {
  return {
    version: STATE_VERSION,
    chatId,
    updatedAt: 0,
    messageCount: 0,
    scan: { lastAt: 0, durationMs: 0, model: '', error: null, full: false, messages: 0 },
    scene: { datetime: '', location: '', weather: '', weatherKind: 'clear', timeOfDay: 'unknown' },
    outfits: [],
    relationships: [],
    secrets: [],
    stats: [],
    personaStats: [],
    npcs: [],
    plots: [],
    motives: [],
    ledger: { flags: {}, majorChoices: [], revealedPlots: [] },
    cyoa: { staged: [], lastMajor: null },
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export type ScanMode = 'sidecar' | 'harvest' | 'both'
export type CyoaStyle = 'single' | 'multi'
export type CyoaFlavor = 'generic' | 'rpg' | 'dating' | 'vn'

export interface TrackerToggles {
  scene: boolean
  weather: boolean
  outfits: boolean
  relationships: boolean
  secrets: boolean
  stats: boolean
  personaStats: boolean
  npcs: boolean
  plots: boolean
  motives: boolean
  ledger: boolean
}

export interface ImageGenSettings {
  /** null = the user's default image connection */
  connectionId: string | null
  model: string
  size: string
  quality: string
  style: string
  count: number
  /** Let the side LLM expand the prompt from the tracker state */
  enhancePrompt: boolean
}

export const SCAN_TIMEOUT_SECONDS = { min:15, max:900, default:90 } as const

export interface Settings {
  /** Master switch. Off = no scans, macros return "", no injection. */
  enabled: boolean
  /** LLM connection profile for scans. null = the user's active connection. */
  connectionId: string | null
  /** Model id override. Empty = the connection's own model. */
  model: string
  /**
   * sidecar = side LLM reads the chat · harvest = parse tags the RP model already
   * emitted (<dashboard>, <scene>, <json>, <hiddenplots>) · both = harvest first, sidecar fill-in.
   */
  scanMode: ScanMode
  /** How many recent messages the side LLM sees */
  scanDepth: number
  /** Scan after every N assistant replies (1 = every reply) */
  scanEvery: number
  /** Re-scan when a message is edited or a swipe is chosen */
  scanOnEdit: boolean
  /** Full re-read every N scans (0 = never, incremental only) */
  fullRescanEvery: number
  /** Elapsed time per side-model scan request, including streamed output */
  scanTimeoutSeconds: number
  /** Soft token budget for the chat context sent to the side LLM */
  tokenBudget: number
  /** Debug logging to the server console */
  debug: boolean

  trackers: TrackerToggles
  /** Hide unrevealed secrets and hidden plots behind a "spoiler" tap */
  spoilerGuard: boolean

  cyoa: {
    enabled: boolean
    style: CyoaStyle
    /** 2–4 choices for single cards */
    count: number
    flavor: CyoaFlavor
    /** Allow heavy Crossroads cards whose choice is saved to the ledger */
    major: boolean
  }

  /** Select the tracker data supplied to the reply. Does not change the journal or scans. */
  promptOutput: 'full' | 'brief'
  scenePulseMode: 'off' | 'observe' | 'nudge'
  /** Inject the state block with the interceptor even when the preset has no macro */
  autoInject: boolean
  /** Depth from the end of chat history for auto-injection (0 = before history) */
  injectDepth: number

  /** Floating weather widget */
  weatherWidget: boolean

  imageGen: ImageGenSettings
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  connectionId: null,
  model: '',
  scanMode: 'both',
  scanDepth: 24,
  scanEvery: 1,
  scanOnEdit: true,
  fullRescanEvery: 10,
  scanTimeoutSeconds: SCAN_TIMEOUT_SECONDS.default,
  tokenBudget: 6000,
  debug: false,
  trackers: {
    scene: true,
    weather: true,
    outfits: true,
    relationships: true,
    secrets: true,
    stats: true,
    personaStats: true,
    npcs: true,
    plots: true,
    motives: true,
    ledger: true,
  },
  spoilerGuard: true,
  cyoa: { enabled: false, style: 'single', count: 3, flavor: 'generic', major: true },
  promptOutput: 'full',
  scenePulseMode: 'off',
  autoInject: true,
  injectDepth: 0,
  weatherWidget: false,
  imageGen: {
    connectionId: null,
    model: '',
    size: '1024x1024',
    quality: 'standard',
    style: 'vivid',
    count: 1,
    enhancePrompt: true,
  },
}

/* ------------------------------------------------------------------ */
/* Macros (push model) — the names the companion preset uses           */
/* ------------------------------------------------------------------ */

/** All macros resolve to plain text. Empty string when disabled or unavailable. */
export const MACROS = {
  /** "1" when tracking is active for this chat, else "0" — for {{if::{{li_on}}} gates */
  on: 'li_on',
  /** Selected reply output: full journal by default, or the writer brief */
  tracker: 'li_tracker',
  brief: 'li_brief',
  scene: 'li_scene',
  weather: 'li_weather',
  outfits: 'li_outfits',
  relationships: 'li_relationships',
  secrets: 'li_secrets',
  stats: 'li_stats',
  persona: 'li_persona',
  npcs: 'li_npcs',
  plots: 'li_plots',
  motives: 'li_motives',
  ledger: 'li_ledger',
  /** Raw JSON of the state (Game mode) */
  stateJson: 'li_state_json',
  /** CYOA instructions for the model; empty when CYOA is off */
  cyoa: 'li_cyoa',
  /** "1" when the chat is a tracked chat and the sidecar has run at least once */
  ready: 'li_ready',
} as const

export type MacroName = (typeof MACROS)[keyof typeof MACROS]

/* ------------------------------------------------------------------ */
/* Frontend <-> backend messages                                       */
/* ------------------------------------------------------------------ */

export interface ConnectionOption {
  id: string
  label: string
  provider?: string
  isDefault?: boolean
}

export interface ImageConnectionOption {
  id: string
  label: string
  provider?: string
  models: string[]
  binding?: ImageProfileBinding
  bindingError?:string
  referenceSupport: string|null
}

export interface ModelOption {
  id: string
  label: string
}

export interface OptionsPayload {
  connections: ConnectionOption[]
  imageConnections: ImageConnectionOption[]
  /** Whether the image_gen permission is granted */
  imageGenAvailable: boolean
}

export interface ScanStatus {
  chatId: string
  running: boolean
  phase: 'idle' | 'queued' | 'reading' | 'harvesting' | 'preparing' | 'querying' | 'merging' | 'saving'
  /** Optional for compatibility with status from an older backend. */
  runtimeId?: string
  seq?: number
  jobId?: string
  outcome?: 'completed' | 'stopped' | 'timeout' | 'error' | 'superseded'
  full?: boolean
  batch?: number
  /** Query status only. These fields never contain provider output or identifiers. */
  modelRoute?: 'rawStream' | 'quietStream' | 'raw' | 'quiet'
  answerStarted?: boolean
  startedAt: number
  lastError: string | null
}

/** A transient snapshot for one open viewer. Never include it in state or scan_status. */
export interface ScanPreviewMessage {
  type: 'scan_preview'
  chatId: string
  jobId: string
  watchId: string
  seq: number
  batch: number
  mode: 'waiting' | 'stream' | 'buffered'
  text: string
  truncated: boolean
}

export interface ScenePulseView {
  band: 'learning' | 'steady' | 'repeating'
  reason: string
  suggestion: string | null
  delivery: string
}

export type FrontendMessage =
  | { type:'get_scene_pulse' | 'snooze_scene_pulse' | 'request_scene_nudge'; chatId:string }
  | { type: 'scan_preview_watch'; chatId:string; jobId:string; watchId:string; open:boolean }
  | { type: 'get_state'; chatId?:string }
  | { type: 'save_settings'; settings: Partial<Settings> }
  | { type: 'rescan'; chatId?: string; full?: boolean; retryJobId?: string }
  | { type: 'stop_scan'; chatId: string; jobId: string }
  | { type: 'reset_state' }
  | CorrectionCommand
  | { type: 'stage_pick'; pick: StagedPick; add: boolean }
  | { type: 'record_major'; choice: string; messageId?: string }
  | { type: 'list_options' }
  | IllustrationControl
  | { type: 'generate_image'|'enhance_prompt'; chatId:string; requestId:string; prompt:string; profileId?:string; revision?:string; imageId?:string }

export type CorrectionResult = { type: 'correction_result'; chatId: string; requestId: string; error: string | null }
export type BackendMessage =
  | { type:'scene_pulse'; chatId:string; pulse:ScenePulseView }
  | ScanPreviewMessage
  | CorrectionResult
  | {
      type: 'state'
      chatId: string | null
      state: TrackerState | null
      settings: Settings
      writerBrief: string
      permissions: Record<string, boolean>
      studio?: IllustrationView
      studioError?: string
      hasUser: boolean
      waitingForFirstMessage?: boolean
      scanStatus?: ScanStatus | null
    }
  | { type: 'options'; options: OptionsPayload }
  | { type: 'scan_status'; status: ScanStatus }
  | { type: 'enhanced_prompt'; prompt: string; requestId: string }
  | { type: 'image_result'; imageId: string | null; imageUrl: string | null; error: string | null; requestId: string }
  | { type: 'error'; message: string }

/* ------------------------------------------------------------------ */
/* CYOA tags the companion preset emits and this extension renders     */
/* ------------------------------------------------------------------ */

export const CYOA_TAGS = {
  single: 'cyoa',
  multi: 'cyoa-multi',
  major: 'cyoa-major',
} as const
