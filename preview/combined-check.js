// Run in a fresh preview at /?track=weather&choice. No host or provider calls.
export async function checkCombined() {
  const one = q => document.querySelector(q), tick = () => new Promise(resolve => setTimeout(resolve, 0))
  const assert = (ok, label) => { if (!ok) throw Error(label) }
  const active = name => one(`#lit-tab-${name}`)?.getAttribute('aria-selected') === 'true'
  const press = q => { const el=one(q); assert(el,q); el.click() }
  function gesture(dx,dy) {
    const el=one('.lit-compass'), box=el.getBoundingClientRect()
    assert(box.width>0 && getComputedStyle(el).visibility!=='hidden','Compass is visible')
    // Synthetic events do not allocate a pointer on the OS.
    el.setPointerCapture=()=>{}
    for (const [type,x,y] of [['pointerdown',0,0],['pointermove',dx,dy],['pointerup',dx,dy]]) {
      el.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,pointerType:'touch',pointerId:1,button:0,clientX:box.left+20+x,clientY:box.top+20+y}))
    }
    el.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))
  }
  const drawer=one('#journal'), page=()=>one('#lit-drawer-page'), order=[]
  const observe=()=>order.push(!drawer.hidden)
  one('#drawer').addEventListener('click',record,true)
  function record(e) { if(e.target.closest('#lit-tab-Overview')) observe() }
  try {
    press('#extras-toggle'); press('#action'); await tick()
    assert(active('Overview') && !drawer.hidden,'Extras opens Overview')
    assert(page().textContent.includes('Wind-driven rain') && !page().textContent.includes('Saltglass Observatory') && !one('#lit-tab-Bonds'),'Weather is shown; paused scene and relationships are absent')
    press('#lit-tab-Images'); await tick(); press('#close'); await tick()
    const start=one('.lit-compass').getBoundingClientRect()
    gesture(start.left>50 ? -45 : 45,start.top>100 ? -35 : 35); await tick()
    const end=one('.lit-compass')?.getBoundingClientRect()
    assert(drawer.hidden && active('Images') && end && (start.x!==end.x || start.y!==end.y),'Drag moves the compass without opening or selecting Overview')
    gesture(1,1); await tick()
    assert(active('Overview') && !drawer.hidden && order.length===2 && order.every(Boolean),'Tap and Extras select Overview after activation')
    press('#close'); await tick()
    assert(!one('.lit-choices-tray') && !one('.lit-choices-chip').textContent.includes('Check the tide clock'),'Choices starts collapsed')
    press('.lit-choices-chip'); await tick(); press('.lit-choices-tray .lit-choice'); await tick()
    // Click both controls before the queued render can disable either one.
    press('.lit-choices-tray .lit-send-actions button'); press('.lit-msg .lit-send-actions button'); await tick()
    assert(one('#stream p').dataset.sends==='1' && !one('.lit-choices-chip'),'The 2 views send exactly 1 choice')
    return 'PASS: Extras, paused scene, drag, tap to Overview, Choices, 1 send.'
  } finally { one('#drawer').removeEventListener('click',record,true) }
}
