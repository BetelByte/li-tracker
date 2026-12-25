// Local browser regression harness. No API, account, provider, or DB is used.
// bun build preview/dock-check.ts --outfile preview/dock-check.js --target browser
// Serve preview/ over localhost and open dock-check.html. See #result.
import type { SpindleFrontendContext, SpindleDrawerTabHandle } from 'lumiverse-spindle-types'
import { mountChatDock } from '../src/ui/chat-dock'
import { mountLauncher } from '../src/ui/launcher'
import { mountMessages } from '../src/ui/messages'
import { DEFAULT_SETTINGS, type FrontendMessage, type StagedPick } from '../src/shared'
import css from '../src/styles.css' with {type:'text'}
import dockCss from '../src/ui/chat-dock.css' with {type:'text'}
const style=document.createElement('style');style.textContent=css+dockCss;document.head.append(style)
const report=document.querySelector('#result')!, tick=()=>new Promise<void>(r=>setTimeout(r,0)), log:string[]=[]
function assert(value:unknown,label:string) { if(!value) throw Error(label); log.push('PASS '+label) }
async function run(){
  const ui=new EventTarget(), events=new EventTarget(), handlers=new Map<string,(p:unknown)=>void>()
  const listen=(t:EventTarget,key:string,f:(p:unknown)=>void)=>{const h=(e:Event)=>f((e as CustomEvent).detail);t.addEventListener(key,h);return ()=>t.removeEventListener(key,h)}
  const emit=(key:string,detail:unknown={})=>events.dispatchEvent(new CustomEvent(key,{detail}))
  const settings=structuredClone(DEFAULT_SETTINGS);settings.cyoa.enabled=true
  let chat='dock-test-'+Date.now(), latest='a1', keys=false, opens=0, overview=0, visible=true, draft='', sends=0, resolveSend:()=>void=()=>{}, staged:StagedPick[]=[], action=()=>{}
  const selectedKey=`li-tracker:pick:${chat}:a1`
  const commands:FrontendMessage[]=[], bubble=document.querySelector('#bubble')!, holder=document.querySelector('#dock')!
  const ctx={getActiveChat:()=>({chatId:chat}),ui:{mount:()=>holder,registerInputBarAction:()=>({onClick:(fn:()=>void)=>{action=fn;return ()=>{}},destroy:()=>{}}),events:{getKeyboardState:()=>({visible:keys}),getDrawerState:()=>({open:false}),onKeyboardChange:(f:()=>void)=>listen(ui,'keys',f)}},events:{on:(n:string,f:(p:unknown)=>void)=>listen(events,n,f)},messages:{getLatestMessageId:()=>latest,registerTagInterceptor:({tagName}:{tagName:string},f:(p:unknown)=>void)=>{handlers.set(tagName,f);return ()=>handlers.delete(tagName)}},dom:{listMessageElements:()=>visible?[{messageId:latest,element:bubble}]:[],inject:(el:HTMLElement)=>el.appendChild(document.createElement('div')),uninject:(el:HTMLElement)=>el.remove()},composer:{getState:()=>({mounted:true,chatId:chat,text:draft}),setText:(s:string)=>{draft=s},send:()=>{sends++;return new Promise<void>(r=>{resolveSend=r})}}} as unknown as SpindleFrontendContext
  const tab={root:document.querySelector('#drawer'),activate:()=>opens++} as unknown as SpindleDrawerTabHandle
  const dock=mountChatDock(ctx)!, start=()=>mountLauncher(ctx,tab,()=>{},dock.compass,()=>overview++)
  const compass=()=>dock.compass.querySelector('button')!, chip=()=>dock.choices.querySelector<HTMLButtonElement>('.lit-choices-chip'), tray=()=>dock.choices.querySelector<HTMLElement>('.lit-choices-tray')
  const btn=(el:Element,text:string)=>[...el.querySelectorAll('button')].find(v=>v.textContent?.includes(text))!
  const key='li-tracker:journal-compass-position', enabled='li-tracker:journal-launcher'; localStorage.removeItem(key);localStorage.removeItem(enabled)
  let launcher=start();let messages:ReturnType<typeof mountMessages>|undefined
  try {
    // Untrusted DOM events do not allocate a real pointer on the OS.
    compass().setPointerCapture=()=>{}
    const gesture=(dx:number,dy:number,type:'touch'|'mouse')=>{
      const target=compass(), rect=target.getBoundingClientRect()
      for(const [name,x,y] of [['pointerdown',0,0],['pointermove',dx,dy],['pointerup',dx,dy]] as const)target.dispatchEvent(new PointerEvent(name,{bubbles:true,isPrimary:true,pointerType:type,pointerId:1,button:0,clientX:rect.left+20+x,clientY:rect.top+20+y}))
      target.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))
    }
    gesture(2,2,'touch');assert(opens===1 && overview===1,'Tap opens the host tab and selects Overview')
    gesture(10000,-10000,'touch');assert(opens===1 && JSON.parse(localStorage.getItem(key)!).x===1,'Touch drag clamps and does not open')
    const before=compass().getBoundingClientRect();launcher.destroy();launcher=start();assert(Math.abs(compass().getBoundingClientRect().left-before.left)<1,'Position survives remount')
    const wide=holder.getBoundingClientRect().width; (holder as HTMLElement).style.right='30%';window.dispatchEvent(new Event('resize'));assert(holder.getBoundingClientRect().width<wide && compass().getBoundingClientRect().right<=holder.getBoundingClientRect().right+1,'Resize clamps to chat width')
    compass().setPointerCapture=()=>{};gesture(-30,20,'mouse');assert(opens===1,'Mouse drag does not open');compass().dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}));assert(JSON.parse(localStorage.getItem(key)!).x===0 && JSON.parse(localStorage.getItem(key)!).y===1,'Home restores the default')
    launcher.setEnabled(false);assert(!compass(),'Launcher setting hides compass');action();assert(opens===2 && overview===2,'Extras works when compass is off');launcher.setEnabled(true)
    keys=true;ui.dispatchEvent(new Event('keys'));assert(!compass(),'Keyboard hides compass');keys=false;ui.dispatchEvent(new Event('keys'))
    messages=mountMessages(ctx,()=>({chatId:chat,settings,staged,canSend:true}),m=>{commands.push(m);return true},dock.choices)
    const card=(tag:string,content:string)=>handlers.get(tag)?.({messageId:latest,chatId:chat,tagName:tag,content})
    card('cyoa-major','<mchoice>Open the letter</mchoice>');await tick();assert(chip() && !tray() && !dock.choices.textContent?.includes('letter'),'Choices chip does not disclose options')
    chip()!.click();await tick();assert(tray()?.textContent?.includes('letter'),'Chip opens nonmodal tray');btn(tray()!,'Close choices').click();await tick();assert(!tray() && chip(),'Dismiss leaves a reopen control');chip()!.click();await tick()
    btn(tray()!,'Open the letter').click();await tick();draft='Keep me';btn(tray()!,'Send choice').click();await tick();assert(sends===0 && draft==='Keep me','Confirm protects existing draft')
    draft='';btn(bubble,'Send choice').click();btn(tray()!,'Send choice').click();await tick();assert(sends===1 && commands.length===0,'Both views share one pending send');resolveSend();await tick();assert(commands.filter(m=>m.type==='record_major').length===1 && !chip(),'Successful send records exactly one major choice')
    latest='a2';card('cyoa-multi','<option cost="2">Buy a lamp</option><option cost="2">Hire a guide</option>');await tick();chip()!.click();await tick();btn(tray()!,'Buy a lamp').click();btn(bubble,'Buy a lamp').click();assert(commands.filter(m=>m.type==='stage_pick').length===1,'Both views share one pending stage action');staged=[{title:'Buy a lamp',cost:2}];messages.refresh();await tick();assert(btn(tray()!,'Hire a guide').disabled && btn(tray()!,'Buy a lamp').getAttribute('aria-pressed')==='true','Budget and staged state match')
    emit('MESSAGE_SWIPED',{chatId:chat,message:{id:latest,is_user:false,content:'<dashboard><cyoa><choice>Private text</choice></cyoa></dashboard>'}});await tick();assert(!chip(),'Swipe removes stale choices and excludes private text')
    emit('MESSAGE_EDITED',{chatId:chat,message:{id:latest,is_user:false,content:'<cyoa><choice>Look up</choice></cyoa>'}});await tick();assert(chip() && !tray(),'Edited card starts collapsed');visible=false;messages.refresh();await tick();assert(chip(),'Virtualized latest message keeps chip');emit('MESSAGE_SENT',{message:{id:'user',is_user:true,content:'Next turn'}});await tick();assert(!chip(),'New user turn removes old choices before the store updates');latest='user'
    latest='a3';card('cyoa','<choice>Listen</choice>');await tick();emit('GENERATION_STARTED',{generationType:'swipe'});await tick();assert(!chip(),'No tray during generation');emit('GENERATION_ENDED',{generationType:'swipe'});await tick();settings.cyoa.enabled=false;messages.refresh();await tick();assert(!chip(),'Disabled CYOA removes chip');settings.cyoa.enabled=true;messages.refresh();await tick();chat='b';latest='b1';emit('CHAT_SWITCHED');await tick();assert(!chip(),'Chat switch clears tray')
  } finally {messages?.destroy();launcher.destroy();dock.destroy();localStorage.removeItem(key);localStorage.removeItem(enabled);localStorage.removeItem(selectedKey)}
  assert(holder.childElementCount===0 && handlers.size===0,'Teardown removes widgets and interceptors')
}
run().then(()=>{report.textContent=log.join('\n')+'\nALL CHECKS PASSED'}).catch(error=>{report.textContent=log.join('\n')+'\nFAIL: '+error;console.error(error)})
