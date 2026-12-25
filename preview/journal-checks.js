// Run from the local preview console: await (await import('./journal-checks.js')).checkJournal()
// Tests the actual rendered drawer without contacting a backend or a provider.
export async function checkJournal() {
  const q = s=>document.querySelector(s), panel=()=>q('[role=tabpanel]'), strip=q('.lit-tabs')
  const check=(pass, why)=>{if(!pass)throw Error(why)}
  const click=async selector=>{const el=q(selector);check(el,`Missing ${selector}`);el.click();await Promise.resolve()}
  if(q('#journal').hidden){await click('#extras-toggle');await click('#action')}
  const tab=async name=>click('#lit-tab-'+name)
  const selected=()=>strip.querySelector('[aria-selected=true]')
  const sections=[...strip.children].map(c=>c.textContent)
  await tab('Overview')
  check(strip.clientWidth>0,'The drawer is not visible')
  check(!q('.lit-header select'),'Unexpected journal dropdown')
  const titles=()=>[...panel().querySelectorAll('h2.lit-card-title')].map(e=>e.textContent)
  const trackerNames={scene:'Scene',weather:'Weather',outfits:'Wardrobe',relationships:'Bonds',secrets:'Secrets',stats:'Character stats',personaStats:'Persona stats',npcs:'NPCs',plots:'Plots',motives:'Motives',ledger:'Ledger'}
  const params=new URLSearchParams(location.search), keys=params.has('track')?params.get('track').split(',').filter(k=>k in trackerNames):Object.keys(trackerNames)
  check(keys.length===titles().length && keys.every(k=>titles().includes(trackerNames[k])),'Wrong tracker cards')
  if(!keys.length)check(panel().textContent.includes('No trackers enabled'),'Missing no-trackers hint')
  const bodyHeight=panel().clientHeight, contentHeight=panel().scrollHeight, headerTop=q('.lit-header').getBoundingClientRect().top
  if(contentHeight>bodyHeight) {
    panel().scrollTop=300
    check(panel().scrollTop>0 && q('.lit-header').getBoundingClientRect().top===headerTop,'Header moved or body did not scroll')
  }
  for(const name of sections){
    await tab(name)
    const el=selected(), item=el.getBoundingClientRect(), bounds=strip.getBoundingClientRect()
    check(el.textContent===name && el===document.activeElement && el.tabIndex===0,`Wrong selected or focused tab: ${name}`)
    check(item.left>=bounds.left-1 && item.right<=bounds.right+1,`Clipped tab: ${name}`)
    check(panel().getAttribute('aria-labelledby')===el.id,`Wrong panel label: ${name}`)
    check(panel().scrollWidth===panel().clientWidth && document.documentElement.scrollWidth===innerWidth,`Horizontal overflow: ${name}`)
    if(name==='Scene' || name==='Stats' || name==='Overview') {
      for(const [key,term] of Object.entries({scene:'Saltglass Observatory',weather:'Wind-driven rain',outfits:'Fieldwear',stats:'Stamina',personaStats:'Sounding line'})) {
        if(!keys.includes(key))check(!panel().textContent.includes(term),`Disabled ${key} visible in ${name}`)
      }
    }
    if(['Secrets','Plots','Overview'].includes(name)) {
      for(const term of ['red logbook','missing entries','drowned bell','below the pier','bronze key'])check(!panel().innerHTML.includes(term),`Spoiler in ${name}: ${term}`)
      if(!params.has('empty') && name!=='Overview'){
        await click('.lit-reveal');check(panel().textContent.includes(name==='Plots'?'bronze key':'red logbook'),`Cannot reveal ${name}`)
        await click('.lit-reveal');check(q('.lit-reveal').getAttribute('aria-expanded')==='false','Cannot hide spoiler')
      }
    }
  }
  const key=async key=>{selected().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));await Promise.resolve()}
  await key('Home');check(selected().textContent==='Overview','Home failed')
  await click('[aria-label="Next section"]');check(selected().textContent===sections[1],'Next failed')
  await key('ArrowLeft');check(selected().textContent==='Overview','ArrowLeft failed')
  await key('End');check(selected().textContent==='Settings','End failed')
  await tab('Overview')
  return {viewport:innerWidth, drawer:panel().clientWidth, bodyHeight, contentHeight, stripWidth:strip.clientWidth, stripContent:strip.scrollWidth, sections, trackers:titles()}
}
