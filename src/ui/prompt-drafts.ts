export type PromptOrigin = 'manual'|'derived'
export class PromptDrafts {
  private entries = new Map<string,{text:string;origin:PromptOrigin}>()
  revision = 0
  get(chat:string|null) {return chat ? this.entries.get(chat)?.text : undefined}
  set(chat:string,text:string,origin:PromptOrigin='manual') {this.revision++;this.entries.set(chat,{text,origin})}
  enhanced(chat:string,revision:number,text:string) {if (revision===this.revision) this.set(chat,text,'derived')}
  reduceScope() {this.revision++;for (const [chat,draft] of this.entries) if(draft.origin==='derived') this.entries.delete(chat)}
  clear() {this.revision++;this.entries.clear()}
}
