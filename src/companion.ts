/** The companion has its own transport and storage. No RP, scan, or writer types. */
export const SLUUSHI_LIMITS = {tail:16, recentMax:100, evidenceChars:262144, question:1200, reply:3000, history:40, followup:4, outputTokens:500, maxBudget:8192} as const
export type SluushiScope = 'none'|'recent'|'full'
export type SluushiContext = {userTurns:number; assistantTurns:number; fits:boolean; note:string}
export type SluushiLine = {role:'you'|'sluushi'|'local'; text:string; receipt?:string}
export type SluushiView = {lines:SluushiLine[]; commentary:boolean; connection:string; model:string; canAsk:boolean; canStory?:boolean; scope:SluushiScope; recentCount:number; context:SluushiContext}
export type SluushiRequest = {type:'sluushi'; chatId:string; requestId:string} & (
  | {action:'open'|'clear'|'cancel'} | {action:'commentary'; enabled:boolean}
  | {action:'context';scope:SluushiScope;recentCount:number}
  | {action:'ask'; question:string; includeStory:boolean; scope?:SluushiScope; recentCount?:number}
)
export type SluushiResponse = {type:'sluushi_view'; requestId:string; chatId:string; view?:SluushiView; error?:string}
