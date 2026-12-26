import {testChoiceLifecycle} from './choice-lifecycle'
import {h,render} from 'preact'
import {Gallery} from '../../src/ui/gallery'
import {mountMessages} from '../../src/ui/messages'
import {DEFAULT_SETTINGS} from '../../src/shared'
import css from '../../src/styles.css' with {type:'text'}
import dockCss from '../../src/ui/chat-dock.css' with {type:'text'}

document.head.appendChild(document.createElement('style')).textContent=css+'\n'+dockCss
const prose='The team walked to the station. They checked the signal and waited for the next train.'
const scene='<datetime>Wednesday morning at half past eleven</datetime><weather>Light rain across the northern district</weather><location>North station near the signal tower</location>'
const longScene=scene.replace('North station near the signal tower','NorthStation'.repeat(12))
const label='NorthEntrance'.repeat(10)
const next=()=>new Promise(resolve=>queueMicrotask(resolve))
const modes=['minimal','bubble']
const results=[]
const assert=(ok,message)=>{if(!ok) throw Error(message)}
async function test(mode) {
  const space=document.querySelector('.space'), dock=document.querySelector('.lit-choices-slot')
  const intercept=new Map(), listeners=new Map(), decorators=new Map()
  let releaseAnchor, latest='reply'
  function row(id,{user=false,anchor=true}={}) {
    releaseAnchor?.()
    const slot=(piece,suffix)=>`<span data-spindle-mount="message_${piece}" data-spindle-scope="message:${id}:${mode}:${suffix}"></span>`
    const avatar='<div class="avatar">●</div>', content=`<div class="prose">${prose}</div>`
    space.innerHTML=`<div class="row" data-message-id="${id}"><span data-spindle-mount="message_context_menu"></span><div class="card ${mode}" data-message-id="${id}" ${user?'style="flex-direction:row-reverse"':''}>
      ${mode==='minimal'?avatar:''}<div class="column"><div class="header">${mode==='bubble'?avatar:''}<b>Operator</b><small>11:30</small>${slot('header','header')}</div>
      ${mode==='minimal'?slot('body_before','body-before')+content:`<div class="content">${slot('body_before','body-before')}${content}</div>`}
      ${anchor?slot('body_after','body-after'):''}<div class="swipe">‹ 1 / 1 ›</div>${slot('footer','footer')}</div><div class="actions">⋯</div></div></div>`
    attach()
  }
  function attach() {
    for(const [mount,options] of decorators) {
      const slot=space.querySelector(`[data-spindle-mount="${mount}"]`); if(!slot) continue
      const root=slot.appendChild(document.createElement('div'))
      const dispose=options.render(root,{root,node:slot,mount,scope:slot.dataset.spindleScope})
      releaseAnchor=()=>{dispose?.();root.remove();releaseAnchor=undefined}
    }
  }
  const ctx={getActiveChat:()=>({chatId:'test'}),composer:{getState:()=>({chatId:'test',mounted:true,text:''})},
    dom:{listMessageElements:()=>Array.from(space.querySelectorAll('[data-message-id]'),element=>({messageId:element.dataset.messageId,element})),
      getMessageId:el=>el.closest('[data-message-id]')?.dataset.messageId??null,
      inject(el){return el.appendChild(document.createElement('div'))},uninject(el){el.remove()}},
    ui:{registerDomDecorator(options){decorators.set(options.mount,options);attach();return ()=>{releaseAnchor?.();decorators.delete(options.mount)}}},
    messages:{registerTagInterceptor({tagName},fn){intercept.set(tagName,fn);return ()=>intercept.delete(tagName)},getLatestMessageId:()=>latest},
    events:{on(name,fn){listeners.set(name,fn);return ()=>listeners.delete(name)}}}
  const settings={...DEFAULT_SETTINGS,enabled:true,cyoa:{enabled:true,major:true}}
  const tag=(tagName,content,opts)=>intercept.get(tagName)({chatId:'test',messageId:latest,tagName,content,...opts})
  const width=()=>space.querySelector('.prose').getBoundingClientRect().width
  const buttons=()=>Array.from(space.querySelectorAll('.lit-choice'))
  row(latest)
  const clean=width(), rect=el=>el.getBoundingClientRect(), q=sel=>space.querySelector(sel)
  const header=rect(q('.header')), actions=rect(q('.actions')), font=getComputedStyle(q('.prose')).fontSize
  let imageSlot, disposals=0
  const view=mountMessages(ctx,()=>({chatId:'test',settings,staged:[],canSend:true}),()=>false,dock,(slot,id)=>{
    assert(id===latest && slot.matches('.lit-image-slot') && slot.previousElementSibling?.matches('.lit-card-slot'),'image did not receive its own sibling root')
    imageSlot=slot;return ()=>{disposals++;imageSlot=null}
  })
  try {
    await next();assert(!q('.lit-msg') && width()===clean,'plain reply changed')
    tag('scene',scene,{isStreaming:true}); await next();assert(!q('.lit-msg'),'card on partial stream')
    tag('scene',scene);await next()
    const tagged=width()
    tag('scene',longScene);await next()
    const unbroken=width();results.push({mode,viewport:innerWidth,clean,tagged,unbroken})
    assert(Math.abs(clean-tagged)<=1 && Math.abs(clean-unbroken)<=1,'scene reduced prose width')
    assert(q('.prose').textContent===prose && getComputedStyle(q('.prose')).fontSize===font,'changed text or font')
    assert(rect(q('.header')).width===header.width && rect(q('.actions')).left===actions.left,'host controls moved')
    tag('cyoa',`<choice>${label}</choice>`);tag('scene',longScene);await next()
    function checkCards() {
      assert(space.querySelectorAll('.lit-msg').length===1 && buttons().length===1,'missing or duplicate cards')
      assert(rect(q('.lit-msg')).top>=rect(q('.prose')).bottom,'card not below prose')
      assert(q('.lit-msg').parentElement.closest('[data-spindle-mount="message_body_after"]'),'wrong placement')
      assert(space.querySelectorAll('.lit-msg-chip').length===3 && q('.lit-choice-text').textContent===label,'lost label')
      for(const el of [q('.card'),q('.column'),q('.lit-msg'),...space.querySelectorAll('.lit-msg-chip,.lit-choice-text')]) {
        assert(el.scrollWidth<=el.clientWidth+1,`overflow in ${el.className}`)
      }
      assert(document.documentElement.scrollWidth<=innerWidth && width()===clean,'row or page overflow')
    }
    const img=imageSlot.appendChild(document.createElement('img'));img.className='lit-inline-image';img.width=1024;img.height=400
    view.refresh();await next();assert(img.parentElement===imageSlot,'card refresh replaced the image');checkCards();buttons()[0].click();await next();assert(q('.lit-send-check'),'inline choice is not interactive')
    dock.querySelector('.lit-choices-chip').click();await next();assert(dock.querySelector('.lit-send-check'),'tray did not share confirmation')
    row(latest,{anchor:false});await next();assert(!q('.lit-msg') && dock.querySelector('.lit-choice'),'unsafe fallback or missing tray')
    assert(!imageSlot && !img.isConnected && disposals===1,'image placement survived host unmount')
    row(latest);await next();assert(imageSlot?.isConnected && !imageSlot.childElementCount,'remount did not give images a fresh root');checkCards();assert(q('.lit-send-check'),'lost confirmation on remount')
    listeners.get('MESSAGE_EDITED')({chatId:'test',message:{id:latest,content:prose,is_user:false}});await next()
    assert(!q('.lit-msg') && width()===clean && !dock.querySelector('button'),'stale cards after edit')
    latest='user';row(latest,{user:true});const userWidth=width();tag('scene',scene,{isUser:true});await next()
    assert(!q('.lit-msg') && width()===userWidth,'changed user message')
  } finally {view.destroy()}
}
const errors=[]
for(const mode of modes){try{await test(mode)}catch(e){errors.push(`${mode}: ${e.message}`)}}
try{await testChoiceLifecycle()}catch(e){errors.push(`choice lifecycle: ${e.message}`)}
try {
  const root=document.createElement('div');render(h(Gallery,{error:'Could not load this gallery.'}),root)
  assert(root.querySelector('[role=alert]')?.textContent==='Could not load this gallery.' && !root.querySelector('[role=status]'),'gallery load failure shown as pending')
  render(h(Gallery,{images:[]}),root);assert(!root.querySelector('[role=alert]') && root.textContent.includes('No saved images'),'stale gallery error');render(null,root)
} catch(e){errors.push(e.message)}
parent.postMessage({results,errors},'*')
