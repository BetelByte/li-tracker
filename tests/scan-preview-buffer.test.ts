// @ts-ignore Bun supplies its test runner.
import {expect, jest, test} from 'bun:test'
import {ScanPreview} from '../src/backend/scan-preview'
import type {ScanPreviewMessage} from '../src/shared'

test('coalesce visible JSON, stop at the object boundary, and replace the prefix for each batch',()=>{
  jest.useFakeTimers()
  try {
    const frames:ScanPreviewMessage[]=[]
    const p=new ScanPreview('c','job',()=>true,(_session,m)=>frames.push(m))
    p.watch('tab','watch',true); p.start(1,'stream')
    const json=JSON.stringify({scene:{mood:'a } and a "'}})
    for (const ch of ' ```JSON\r\n'+json+'\n``` trailing prose') p.append(1,ch)
    expect(frames).toHaveLength(1); jest.advanceTimersByTime(150)
    expect(frames).toHaveLength(2); expect(frames[1].text).toBe(json)
    p.start(2,'waiting'); p.append(1,'stale'); p.start(2,'stream')
    p.append(2,'<think> {"not":"visible"} </think>'); p.append(2,json)
    jest.advanceTimersByTime(150); expect(frames.at(-1)).toMatchObject({batch:2,text:''})
    p.start(3,'stream'); p.append(3,'{"scene":{"mood":"'+'a'.repeat(90_000)); jest.advanceTimersByTime(150)
    expect(frames.at(-1)?.truncated).toBe(true); expect(frames.at(-1)!.text.length).toBeLessThan(16_384)
    const count=frames.length; p.append(3,'b'.repeat(80_000)); jest.advanceTimersByTime(150); expect(frames).toHaveLength(count)
    p.start(4,'stream'); p.dispose(); jest.advanceTimersByTime(150); p.final(4,json); p.watch('late','watch',true)
    expect(frames).toHaveLength(count)
  } finally { jest.useRealTimers() }
})
