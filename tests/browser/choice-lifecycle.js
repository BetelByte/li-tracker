import { mountMessages } from '../../src/ui/messages'
import { mountInlineImages } from '../../src/ui/inline-images'
import { contentRevision } from '../../src/illustrations'
import { DEFAULT_SETTINGS } from '../../src/shared'

// These payloads mirror Lumiverse 1.3 image-gen.service.ts, chats.service.ts,
// and the composer bridge. No image service, database, or account is needed.
export async function testChoiceLifecycle() {
  const tick=()=>new Promise(r=>queueMicrotask(r))
  const assert=(ok,why)=>{if(!ok) throw Error(why)}
  const listeners=new Map(), tags=new Map(), box=document.createElement('div'), dock=document.createElement('div')
  const image=document.createElement('div'); image.dataset.feature='reply-image'; box.append(image)
  let chat=`choice-fixture-${innerWidth}`, text='', calls=0, ledger=0, result='noop', decorator, release, mounted, finish, staged=[]
  const reply={id:'story',chat_id:chat,index_in_chat:0,is_user:false,swipe_id:0,content:'At the station. <cyoa-major><mchoice>Enter</mchoice></cyoa-major><cyoa-multi><option cost="2">Pack food</option><option cost="2">Pack water</option></cyoa-multi>'}
  const photo={id:'picture',chat_id:chat,index_in_chat:1,is_user:false,swipe_id:0,content:'',extra:{image_gen:{mode:'raw'},attachments:[{type:'image',image_id:'pic'}]}}
  let gallery=[]
  const item={id:'scene-image',source:{messageId:reply.id,swipeId:0,revision:await contentRevision(reply.content)}}
  const rows=[reply], events=(n,p)=>listeners.get(n)?.forEach(fn=>fn({chatId:chat,...p}))
  const ctx={getActiveChat:()=>({chatId:chat}),dom:{getMessageId:()=>reply.id},
    messages:{getLatestMessageId:()=>rows.at(-1)?.id,getMessageIdAtIndex:i=>rows.at(i)?.id??null,listMessageIds:()=>rows.map(m=>m.id),getRecent:n=>rows.slice(-n),get:async id=>rows.find(m=>m.id===id),registerTagInterceptor:({tagName},fn)=>{tags.set(tagName,fn);return ()=>tags.delete(tagName)}},
    composer:{getState:()=>({mounted:true,chatId:chat,text}),setText:v=>{text=v},send:async()=>{calls++;if(result==='busy')throw Error('COMPOSER_BUSY');if(result==='send')await new Promise(r=>{finish=r})}},
    ui:{registerDomDecorator:o=>{decorator=o;return ()=>release?.()}},events:{on:(n,fn)=>{const callbacks=listeners.get(n)??new Set();listeners.set(n,callbacks);callbacks.add(fn);return ()=>callbacks.delete(fn)}}}
  const remount=()=>{release?.();mounted?.remove();mounted=box.appendChild(document.createElement('div'));release=decorator.render(mounted)}
  const inline=mountInlineImages(ctx,()=>({chatId:chat,images:chat===reply.chat_id?gallery:[]}))
  const view=mountMessages(ctx,()=>({settings:{...DEFAULT_SETTINGS,enabled:true,cyoa:{enabled:true,major:true}},staged,canSend:true,chatId:chat}),m=>{if(m.type==='record_major')ledger++;if(m.type==='stage_pick')staged=m.add?[...staged,m.pick]:[];return true},dock,inline.attach)
  const button=(root)=>root.querySelector('.major .lit-choice'), confirm=root=>root.querySelector('.lit-send-actions button'), open=()=>dock.querySelector('.lit-choices-chip')?.click()
  let checkpoint=0
  const both=()=>{checkpoint++;assert([box,dock].every(root=>button(root)&&!button(root).disabled),`both pickers must stay available for the latest story (check ${checkpoint})`)}
  const noPick=()=>assert(!box.querySelector('.picked,.lit-cyoa-done') && ledger===0,'only a committed user turn can consume a choice')
  try {
    remount();events('MESSAGE_SENT',{message:reply});await tick();open();await tick();both();noPick()
    events('IMAGE_GEN_PROGRESS',{assetId:'job'});events('IMAGE_UPLOADED',{image:{id:'pic',owner_chat_id:chat}});view.refresh();await tick();both()
    // Native ImageGen can append an empty assistant attachment bubble. Its
    // socket event can arrive before the store receives the row.
    events('MESSAGE_SENT',{message:photo});await tick();both();rows.push(photo);view.refresh();await tick();both()
    button(dock).click();await tick();assert(confirm(box),'inline must show the floating confirmation')
    gallery=[item];inline.refresh();await tick();await tick();
    const placed=()=>box.querySelector('.lit-card-slot + .lit-image-slot img[data-result-id="scene-image"]')
    assert(placed() && confirm(box) && confirm(dock) && !ledger,'saved result displaced an undecided CYOA')
    rows[0]={...reply,extra:photo.extra};events('MESSAGE_EDITED',{message:rows[0]});events('IMAGE_GEN_COMPLETE',{assetId:'job'});remount();await tick();both()
    assert(confirm(box)&&confirm(dock)&&box.contains(image),'attachment edit or remount removed a sibling or choice confirmation')
    text='my draft';confirm(box).click();await tick();assert(calls===0 && text==='my draft','must preserve a draft');text=''
    result='noop';confirm(dock).click();await tick();await tick();noPick();both();assert(text==='' && calls===1,'uncommitted send must restore the draft')
    button(box).click();await tick();result='busy';confirm(box).click();await tick();await tick();noPick();both()
    events('GENERATION_STARTED',{generationId:'g',generationType:'normal'});await tick();assert(button(box).disabled && !button(dock),'text generation must block picking')
    events('IMAGE_GEN_ERROR',{assetId:'job2'});view.refresh();await tick();assert(button(box).disabled,'image error must not clear text busy')
    events('GENERATION_ENDED',{generationId:'g',generationType:'normal'});await tick();open();await tick();both()
    const multi=box.querySelectorAll('.multi .lit-choice');multi[0].click();await tick();assert(staged.length===1 && multi[1].disabled,'enforce the shared three-point budget')
    events('IMAGE_GEN_ERROR',{assetId:'job3'});view.refresh();await tick();assert(staged.length===1 && multi[1].disabled,'image events must not consume staged actions')
    result='send';button(box).click();await tick();confirm(dock).click();confirm(box).click();await tick();assert(calls===3,'both confirmations must share one send lock')
    const user={id:'chosen',chat_id:chat,index_in_chat:2,is_user:true,content:'Enter'};rows.push(user);text='';events('MESSAGE_SENT',{message:user});finish();await tick();await tick()
    assert(ledger===1 && box.querySelector('.picked') && button(box).disabled && !button(dock),'committed major choice must lock once in both surfaces')
    events('MESSAGE_EDITED',{message:rows[0]});events('IMAGE_GEN_COMPLETE',{assetId:'late'});remount();await tick();assert(ledger===1 && box.querySelector('.picked') && button(box).disabled,'late image must not reopen a sent choice')
    rows.pop();events('MESSAGE_DELETED',{messageId:user.id});rows[0]={...reply,swipe_id:1,content:reply.content.replace('Enter','Wait')};events('MESSAGE_SWIPED',{message:rows[0]});await tick();open();await tick();both();assert(button(box).textContent.includes('Wait') && !box.querySelector('.picked'),'regenerated swipe inherited old selection')
    tags.get('cyoa-major')({messageId:reply.id,chatId:chat,tagName:'cyoa-major',content:'<mchoice>Obsolete</mchoice>'});await tick()
    assert(button(box).textContent.includes('Wait'),'stale tag delivery replaced the active swipe')
    const alternate=rows[0];chat='elsewhere';rows.length=0;events('CHAT_SWITCHED',{});events('MESSAGE_EDITED',{chatId:reply.chat_id,message:reply});await tick();assert(!placed()&&!button(box)&&!button(dock),'late result or source edit crossed chat boundary')
    // Return after image completion, with only the store projection available.
    chat=reply.chat_id;rows.push(alternate,photo);events('CHAT_SWITCHED',{});await tick();open();await tick();both()
    assert(button(box).textContent.includes('Wait'),'failed to recover the active story behind an image')
    rows[0]={...rows[0],content:'No choices.'};events('MESSAGE_EDITED',{message:rows[0]});await tick();assert(!button(box)&&!button(dock),'edited story kept obsolete choices')
    rows[0]=reply;events('MESSAGE_SWIPED',{message:reply});await tick();assert(box.querySelector('.picked') && !button(dock),'return to the actual selected swipe must restore its sent state')
  } finally {inline.destroy();view.destroy();assert(box.contains(image),'teardown removed the illustration root')}
}
