import type { ComponentChildren } from 'preact'
import type { Settings, Stat, TrackerState } from '../shared'
import { Empty } from './primitives'
import { Spoiler, visibleLedgerPlots } from './story'
import { Weather } from './weather'
import { ScenePulse, type PulseView } from './scene-pulse'

export type DetailTab = 'Scene'|'Bonds'|'Secrets'|'Stats'|'NPCs'|'Plots'|'Motives'|'Ledger'

/** A short reading view, not another copy of the editors. Each card opens its full section. */
function Summary<T>({title, items, item, open, empty = 'Nothing recorded yet.'}: {
  title:string; items:T[]; item:(v:T)=>ComponentChildren; open:()=>void; empty?:string
}) {
  return <article class="lit-card lit-summary"><header><h2 class="lit-card-title">{title}</h2><button type="button" class="lit-summary-link" aria-label={`Open ${title} details`} onClick={open}>Details <span aria-hidden="true">→</span></button></header>
    {items.length ? <><ul>{items.slice(0,2).map((v,i)=><li key={typeof v === 'object' && v && 'id' in v ? String(v.id) : i}>{item(v)}</li>)}</ul>{items.length > 2 && <p class="lit-hint">{items.length - 2} more in this section</p>}</> : <p class="lit-hint">{empty}</p>}
  </article>
}
const stat = (s:Stat) => <><strong>{s.label}</strong> · {s.value}{s.max != null && typeof s.value === 'number' && ` / ${s.max}`}</>
export function Overview({state:s, settings, open, pulse}: {state:TrackerState; settings:Settings; open:(tab:DetailTab|'Settings')=>void; pulse?:PulseView}) {
  const t = settings.trackers
  if (!settings.enabled || !Object.values(t).some(Boolean)) return <>{settings.enabled && pulse && <ScenePulse {...pulse}/>}<Empty title={settings.enabled ? 'No trackers enabled' : 'Tracking is paused'} hint={settings.enabled ? 'Choose what to track in Settings.' : 'Turn on Li-Tracker to see your active trackers.'}/><button type="button" class="lit-btn" onClick={()=>open('Settings')}>Open Settings</button></>
  const {scene} = s
  const time = [scene.datetime, scene.timeOfDay === 'unknown' ? '' : scene.timeOfDay].filter(Boolean).join(' · ')
  const sceneRows = [scene.location, time].filter(Boolean)
  const flags = Object.entries(s.ledger.flags), choices = s.ledger.majorChoices
  const choice = s.cyoa.lastMajor || choices.reduce<(typeof choices)[number]|null>((last,c)=>!last || c.at > last.at ? c : last,null)?.choice
  const plots = t.plots ? visibleLedgerPlots(s, settings.spoilerGuard) : []
  const ledger = [choice && `Last choice: ${choice}`, flags.length && `Flags: ${flags.slice(0,2).map(([k,v])=>`${k}: ${v}`).join(' · ')}${flags.length > 2 ? ` (+${flags.length-2})` : ''}`, plots.length && `Revealed plots: ${plots.length}`].filter(Boolean)
  return <><div class="lit-overview-intro"><span class="lit-overline">Field journal</span><h2>Overview</h2><p class="lit-desc">The latest observations from your active trackers.</p></div>
    {pulse && <ScenePulse {...pulse}/>}
    {t.scene && <Summary title="Scene" items={sceneRows} item={v=>v} open={()=>open('Scene')} empty="No time or location recorded."/>}
    {t.weather && <Summary title="Weather" items={scene.weather ? [scene.weather] : []} item={v=><div class="lit-summary-weather"><Weather kind={scene.weatherKind} size={32}/>{v}</div>} open={()=>open('Scene')}/>}
    {t.outfits && <Summary title="Wardrobe" items={s.outfits} item={v=><><strong>{v.character}</strong>{v.look && ` · ${v.look}`}<p>{v.description}</p></>} open={()=>open('Scene')}/>}
    {t.relationships && <Summary title="Bonds" items={s.relationships} item={v=><><strong>{v.from} → {v.to}</strong><p>{v.stage} · Bond {v.bond} · Trust {v.trust}</p></>} open={()=>open('Bonds')}/>}
    {t.secrets && <Summary title="Secrets" items={s.secrets} item={v=><Spoiler locked={settings.spoilerGuard && !v.revealed} label="Hidden secret"><strong>{v.topic}</strong><p>{v.detail}</p></Spoiler>} open={()=>open('Secrets')}/>}
    {t.stats && <Summary title="Character stats" items={s.stats} item={stat} open={()=>open('Stats')}/>}
    {t.personaStats && <Summary title="Persona stats" items={s.personaStats} item={stat} open={()=>open('Stats')}/>}
    {t.npcs && <Summary title="NPCs" items={s.npcs} item={v=><><strong>{v.name}</strong>{v.role && ` · ${v.role}`}<p>{v.status}</p></>} open={()=>open('NPCs')}/>}
    {t.plots && <Summary title="Plots" items={s.plots} item={v=><Spoiler locked={settings.spoilerGuard && !v.revealed} label="Hidden plot"><strong>{v.title}</strong> · {v.progress}%<p>{v.detail}</p></Spoiler>} open={()=>open('Plots')}/>}
    {t.motives && <Summary title="Motives" items={s.motives} item={v=><><strong>{v.who}</strong>{v.status && ` · ${v.status}`}<p>{v.wants}</p></>} open={()=>open('Motives')}/>}
    {t.ledger && <Summary title="Ledger" items={ledger} item={v=>v} open={()=>open('Ledger')}/>}
  </>
}
