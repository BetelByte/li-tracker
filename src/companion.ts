/** The companion has its own transport and storage. No RP, scan, or writer types. */
export const SLUUSHI_LIMITS = {tail:16, evidenceChars:8000, perTurn:1200, question:1200, reply:3000, history:40, followup:4} as const
export type SluushiLine = {role:'you'|'sluushi'|'local'; text:string; receipt?:string}
export type SluushiView = {lines:SluushiLine[]; commentary:boolean; connection:string; model:string; canAsk:boolean; canStory?:boolean}
export type SluushiRequest = {type:'sluushi'; chatId:string; requestId:string} & (
  | {action:'open'|'clear'|'cancel'} | {action:'commentary'; enabled:boolean} | {action:'ask'; question:string; includeStory:boolean}
)
export type SluushiResponse = {type:'sluushi_view'; requestId:string; chatId:string; view?:SluushiView; error?:string}
