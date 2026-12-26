// @ts-ignore Bun supplies its test runner.
import {expect,test} from 'bun:test'
import type {SpindleFrontendContext} from 'lumiverse-spindle-types'
import {contentRevision,type GalleryItem} from '../src/illustrations'
import {resultUrl,visibleStudio} from '../src/ui/gallery'
import {matchingImage,mountInlineImages} from '../src/ui/inline-images'
import {PromptDrafts} from '../src/ui/prompt-drafts'

const message={id:'reply',chat_id:'chat',content:'visible',swipes:['other','not current'],swipe_id:1,is_user:false}
const item:GalleryItem={id:'result_2',url:'https://invalid.example/',prompt:'x',source:{messageId:'reply',swipeId:1,revision:await contentRevision(message.content)}}

test('placement requires the chat, row, swipe and revision of the actual selected message',async()=>{
  const match=(m:typeof message, images=[item])=>matchingImage('chat','reply',m,images)
  expect(await match(message)).toEqual(item)
  for(const change of [{chat_id:'old'},{id:'other'},{swipe_id:0},{is_user:true},{content:'edited'}]) expect(await match({...message,...change})).toBeUndefined()
  expect(await match(message,[{...item,source:undefined}])).toBeUndefined()
  for(const id of ['','../bad','https://invalid','a'.repeat(129)]) expect(resultUrl(id)).toBeUndefined()
})

test('separate inline slot never renders into choices, composer, or the message body',async()=>{
  const makeRoot=()=>{
    const children:object[]=[{choice:'untouched'}]
    const root={ownerDocument:{createElement:()=>({dataset:{},src:'',remove(){children.splice(children.indexOf(this),1)}})},appendChild:(el:object)=>children.push(el)}
    return {root:root as unknown as HTMLElement,children}
  }
  const first=makeRoot(),second=makeRoot(), pages:unknown[]=[]
  let chat='chat',images:GalleryItem[]|undefined=[item]
  const ctx={getActiveChat:()=>({chatId:chat}),messages:{getRecent:()=>[]},events:{on:()=>()=>{}},
    chats:{getMessages:async(id:string,opts:unknown)=>{pages.push([id,opts]);return {data:[message]}}}} as unknown as SpindleFrontendContext
  const inline=mountInlineImages(ctx,()=>({chatId:'chat',images}))
  const tick=()=>new Promise(r=>setTimeout(r,0))
  const detach=inline.attach(first.root,message.id);await tick()
  expect(pages).toEqual([['chat',{limit:200,tail:false}]])
  expect(first.children[1]).toMatchObject({src:'/api/v1/image-gen/results/result_2'})
  inline.refresh();detach();inline.attach(second.root,message.id);await tick()
  expect(first.children).toEqual([{choice:'untouched'}]);expect(second.children).toHaveLength(2)
  images=undefined;inline.refresh();expect(second.children).toEqual([{choice:'untouched'}])
  images=[item];inline.refresh();chat='other';await tick();expect(second.children).toHaveLength(1)
  chat='chat';inline.refresh();await tick();inline.destroy();expect(second.children).toEqual([{choice:'untouched'}])
})

test('stale snapshots cannot restore image URLs after chat permission loss',()=>{
  const studio={gallery:[item],enabled:false,every:1,used:0,last:'',profile:null,reference:null}
  const state={chatId:'chat',permissions:{chats:true},hasUser:true,studio}
  expect(visibleStudio('chat',state,false)).toBe(studio)
  expect(visibleStudio('chat',state,true)).toBeUndefined()
  expect(visibleStudio('chat',{...state,permissions:{}},false)).toBeUndefined()
  expect(visibleStudio('chat',{...state,permissions:{chats:false}},false)).toBeUndefined()
  expect(visibleStudio('other',state,false)).toBeUndefined()
})

test('old manual results stay gallery-only on the original device and verified chat',()=>{
  const studio={gallery:[item],enabled:false,every:1,used:0,last:'',profile:null,reference:null}
  const state={chatId:'chat',permissions:{chats:true},hasUser:true,studio}, reads:string[]=[]
  const old=(chat:string)=>{reads.push(chat);return [item,{...item,id:'old',url:'https://invalid.example'}, {...item,id:'../bad'}]}
  expect(visibleStudio('other',state,false,old)).toBeUndefined();expect(visibleStudio('chat',state,true,old)).toBeUndefined()
  expect(reads).toEqual([]);expect(visibleStudio('chat',state,false,old)?.gallery).toEqual([item,{id:'old',kind:'manual',url:resultUrl('old'),prompt:item.prompt}])
  expect(reads).toEqual(['chat']);expect(studio.gallery).toHaveLength(1)
})

test('manual drafts survive a scope reduction; derived prompts and stale enhancements do not',()=>{
  const drafts=new PromptDrafts(); drafts.set('a',''); drafts.set('b','scene','derived'); const before=drafts.revision
  drafts.reduceScope(); drafts.enhanced('b',before,'old scene');expect(drafts.get('a')).toBe('');expect(drafts.get('b')).toBeUndefined()
  drafts.set('a','manual');const request=drafts.revision;drafts.set('a','new');drafts.set('a','manual')
  drafts.enhanced('a',request,'late');expect(drafts.get('a')).toBe('manual')
  drafts.enhanced('a',drafts.revision,'accepted');expect(drafts.get('a')).toBe('accepted');drafts.reduceScope();expect(drafts.get('a')).toBeUndefined()
})
