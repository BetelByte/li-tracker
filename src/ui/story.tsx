import { useId, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import type { FrontendMessage, Relationship, Settings, Stat, TrackerState } from '../shared'
import { ago, Bar, Budget, Chip, clamp, Empty, Range, Select, Text } from './primitives'
import { Weather } from './weather'
import { CorrectionActions, EntryControls, useCorrection } from './corrections'

type Send = (message: FrontendMessage) => boolean
export function SceneView({ state, settings:{trackers:t} }: {state: TrackerState; settings:Settings}) {
  const s = state.scene
  return <>{(t.scene || t.weather) && <article class="lit-scene-note">
    <div class="lit-scene-heading"><div class="lit-overline">{t.scene ? 'Scene report' : 'Weather report'}</div>{t.scene && s.timeOfDay !== 'unknown' && <span class="lit-scene-period">{s.timeOfDay}</span>}</div>
    {t.scene && <h2 class="lit-place">{s.location || 'No location recorded'}</h2>}
    <dl class="lit-observations">{t.scene && <div><dt>Time</dt><dd>{s.datetime || 'Not recorded'}</dd></div>}
      {t.weather && <div><dt>Weather</dt><dd>{s.weather && <Weather kind={s.weatherKind} size={28} />}{s.weather || 'Not recorded'}</dd></div>}</dl>
    {t.scene && <EntryControls section="scene" id="scene" entry={s}/>}
    {t.weather && <EntryControls section="weather" id="weather" entry={s}/>}
  </article>}
    {t.outfits && <section class="lit-wardrobe" aria-label="Wardrobe"><h2 class="lit-section-title">Wardrobe <span>{state.outfits.length}</span></h2>
      {state.outfits.length ? <ul>{state.outfits.map(o => <li key={o.id}><div class="lit-outfit-heading"><strong>{o.character || 'Unnamed character'}</strong>{o.look && <Chip tone="accent">{o.look}</Chip>}</div>{o.description && <p class="lit-desc">{o.description}</p>}<EntryControls section="outfits" id={o.id} entry={o}/></li>)}</ul> : <p class="lit-desc">No outfits recorded.</p>}
    </section>}</>
}
const axes = [['bond', '❤️ Bond', 'rose'], ['trust', '🤝 Trust', 'sky'], ['arousal', '🔥 Arousal', 'ember']] as const
function Spark({ history }: {history: number[]}) {
  const id = useId()
  if (history.length < 2) return null
  const points = history.map((n, i) => `${i * 80 / (history.length - 1) + 2},${26 - clamp(n) * .24}`).join(' ')
  return <svg class="lit-spark" viewBox="0 0 84 28" role="img" aria-label={`Bond history: ${history.join(', ')}`}><defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--lit-accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--lit-accent)" stop-opacity="0"/></linearGradient></defs><polygon points={`2,28 ${points} 82,28`} fill={`url(#${id})`} /><polyline points={points} fill="none" stroke="var(--lit-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
}
function BondCard({ bond: b }: {bond: Relationship}) {
  const action = useCorrection({section:'relationships', id:b.id})
  type BondFields = Omit<Relationship,'id'|'history'>
  const [draft, edit] = useState<BondFields>(b)
  const editing = action.op === 'edit'
  const toggleEdit = () => {
    if (editing) action.cancel()
    else {
      const {id, history, ...fields} = b
      edit(fields); action.open('edit')
    }
  }
  const valid = !!draft.from.trim() && !!draft.to.trim()
  const change = (patch: Partial<BondFields>) => edit(old => ({...old,...patch}))
  return <article class="lit-card lit-bond-card"><button type="button" class="lit-bond-summary" aria-expanded={editing} onClick={toggleEdit}><span class="lit-bond-names"><span>{b.from}</span><span class="lit-arrow">→</span><span>{b.to}</span></span><span class="lit-hint">{editing ? 'Close ↑' : 'Edit ↗'}</span></button>
    <div class="lit-bond-chips"><Chip tone="accent">{b.stage}</Chip><Chip tone="sky">{b.mood}</Chip><Chip tone={b.tension === 'high' ? 'danger' : b.tension === 'medium' ? 'amber' : 'muted'}>{b.tension} tension</Chip></div>
    <div class="lit-bond-bars">{axes.map(([k, label, tone]) => <div class="lit-bar-row" key={k}><span class="lit-bar-label">{label}</span><Bar label={label} value={b[k]} tone={tone} /><span class="lit-bar-val">{b[k]}</span></div>)}</div>
    <div class="lit-bond-foot"><p class="lit-bond-note">{b.note}</p><Spark history={b.history} /></div>
    <CorrectionActions section="relationships" action={action} customEdit/>
    {editing && <form class="lit-bond-editor" onSubmit={e => { e.preventDefault(); if (valid) action.submit(draft) }}><p class="lit-hint">Saving locks this bond until you unlock it. Both names are required.</p><div class="lit-bond-grid"><Text label="From" value={draft.from} set={from => change({from})} /><Text label="To" value={draft.to} set={to => change({to})} /><Text label="Stage" value={draft.stage} set={stage => change({stage})} /><Text label="Mood" value={draft.mood} set={mood => change({mood})} /></div><Select label="Tension" value={draft.tension} set={tension => change({tension: tension as Relationship['tension']})} options={[['low','Low'],['medium','Medium'],['high','High']]} />{axes.map(([k,label]) => <Range key={k} label={label} value={draft[k]} set={n => change({[k]: n})} />)}<Text area label="Note" value={draft.note} set={note => change({note})} /><div class="lit-correction-actions"><button type="submit" class="lit-btn primary" disabled={!valid}>Save bond</button><button type="button" class="lit-btn ghost" onClick={action.cancel}>Cancel</button></div></form>}
  </article>
}
export function Bonds({ state }: {state: TrackerState}) {
  return state.relationships.length ? <div class="lit-story-grid">{state.relationships.map(b => <BondCard key={b.id} bond={b} />)}</div> : <Empty title="No bonds yet" hint="Relationships appear after a scan finds a connection." />
}
/** Do not put hidden text into the DOM, including progress labels and titles. */
export function Spoiler({ locked, label, children }: {locked:boolean; label:string; children:ComponentChildren}) {
  const [open, reveal] = useState(false)
  if (!locked) return <>{children}</>
  return <div class="lit-col"><button type="button" class="lit-reveal" aria-expanded={open} onClick={()=>reveal(!open)}>{label} · {open ? 'Hide' : 'Tap to reveal'}</button>{open && children}</div>
}
export function Secrets({ state, settings }: {state: TrackerState; settings: Settings}) {
  return state.secrets.length ? <div class="lit-story-grid">{state.secrets.map(s => <article key={s.id} class="lit-card lit-col"><Spoiler locked={settings.spoilerGuard && !s.revealed} label="Hidden secret">
    <div><div class="lit-overline">Held by {s.holder}</div><h2 class="lit-card-title">{s.topic}</h2></div><p class="lit-desc">{s.detail}</p>
    {s.knows.length > 0 && <div class="lit-row wrap"><span class="lit-hint">Knows</span>{s.knows.map(n => <Chip key={n} tone="accent">{n}</Chip>)}</div>}{s.unaware.length > 0 && <div class="lit-row wrap"><span class="lit-hint">Unaware</span>{s.unaware.map(n => <Chip key={n} tone="muted">{n}</Chip>)}</div>}
    <EntryControls section="secrets" id={s.id} entry={s}/>
  </Spoiler></article>)}</div> : <Empty title="No secrets recorded" hint="Unspoken information appears here after a scan finds it." />
}
function StatGroup({ list, title, section }: {list: Stat[]; title: string; section:'stats'|'personaStats'}) {
  const groups = new Map<string, Stat[]>()
  list.forEach(s => { const key = s.group || 'General'; groups.set(key, [...(groups.get(key) ?? []), s]) })
  return <><h2 class="lit-section-title">{title}</h2>{[...groups].map(([g, stats]) => <article class="lit-card" key={g}><h3 class="lit-overline">{g}</h3>{stats.map(s => <div key={s.id} class="lit-stat-row">{s.icon && <span class="lit-stat-icon" aria-hidden="true">{s.icon}</span>}<div class="lit-stat-main"><div class="lit-stat-label"><span>{s.label}</span><span class="lit-stat-val">{s.value}{typeof s.value === 'number' && !!s.max && ` / ${s.max}`}</span></div>{typeof s.value === 'number' && !!s.max && s.max > 0 && <Bar label={s.label} value={s.value} max={s.max} />}<EntryControls section={section} id={s.id} entry={s}/></div></div>)}</article>)}</>
}
export function Stats({ state, settings:{trackers:t} }: {state: TrackerState; settings:Settings}) {
  return <>{t.stats && (state.stats.length ? <StatGroup section="stats" list={state.stats} title="Character stats"/> : <p class="lit-hint">No character stats recorded.</p>)}{t.personaStats && (state.personaStats.length ? <StatGroup section="personaStats" list={state.personaStats} title="Persona stats"/> : <p class="lit-hint">No persona stats recorded.</p>)}</>
}
export function Npcs({ state }: {state: TrackerState}) {
  return state.npcs.length ? <div class="lit-story-grid">{state.npcs.map(n => <article class="lit-card lit-npc" key={n.id}><span class="lit-avatar" aria-hidden="true">{n.name.trim().split(/\s+/).slice(0,2).map(p => [...p][0]).join('').toUpperCase()}</span><div class="lit-npc-main"><h2 class="lit-npc-name">{n.name}</h2><div class="lit-row wrap"><span class="lit-hint">{n.role}</span><Chip tone="accent">{n.status}</Chip></div><p class="lit-npc-desc">{n.description}</p>{n.firstSeen && <p class="lit-hint">First seen: {n.firstSeen}</p>}<EntryControls section="npcs" id={n.id} entry={n}/></div></article>)}</div> : <Empty title="No NPCs noted" hint="New supporting characters will appear here." />
}
export function Plots({ state, settings }: {state: TrackerState; settings: Settings}) {
  return state.plots.length ? <div class="lit-story-grid">{state.plots.map(p => <article key={p.id} class="lit-card"><Spoiler locked={settings.spoilerGuard && !p.revealed} label="Hidden plot"><div class="lit-plot">
    <div class="lit-ring" role="progressbar" aria-label={p.title} aria-valuenow={clamp(p.progress)}><svg viewBox="0 0 50 50" fill="none" stroke-width="4"><circle cx="25" cy="25" r="22" stroke="var(--lit-border)"/><circle class="lit-ring-fg" cx="25" cy="25" r="22" pathLength="100" stroke="var(--lit-accent)" stroke-linecap="round" stroke-dasharray="100" stroke-dashoffset={100-clamp(p.progress)} /></svg><span class="lit-ring-txt">{p.progress}%</span></div>
    <div class="lit-plot-main"><h2 class="lit-plot-title">{p.title} <Chip tone={p.revealed ? 'accent' : 'amber'}>{p.revealed ? 'Revealed' : 'Hidden'}</Chip></h2><p class="lit-desc">{p.detail}</p>{p.unlock && <p class="lit-plot-unlock">Unlock: {p.unlock}</p>}</div>
  </div><EntryControls section="plots" id={p.id} entry={p}/></Spoiler></article>)}</div> : <Empty title="No plot threads yet" hint="Long-running mysteries and their unlock conditions appear here." />
}
export function Motives({ state }: {state: TrackerState}) {
  return state.motives.length ? <div class="lit-story-grid">{state.motives.map(m => <article key={m.id} class="lit-card"><div class="lit-row wrap between"><h2 class="lit-card-title">{m.who}</h2><Chip tone="accent">{m.status}</Chip></div><dl class="lit-motive"><dt>Wants</dt><dd>{m.wants}</dd><dt>Why</dt><dd>{m.why}</dd></dl><EntryControls section="motives" id={m.id} entry={m}/></article>)}</div> : <Empty title="No motives yet" hint="When a character pursues a goal, it appears here." />
}
function LastChoice({ state }: {state: TrackerState}) {
  return <article class="lit-card warn lit-col"><h2 class="lit-overline">◆ Last crossroads choice</h2><p>{state.cyoa.lastMajor || 'No crossroads choice yet.'}</p></article>
}
export function visibleLedgerPlots(state:TrackerState, guard:boolean) {
  return state.ledger.revealedPlots.flatMap(id=>{
    const plot = state.plots.find(p=>p.id === id)
    if (state.corrections?.some(r=>r.section === 'plots' && r.mode === 'removed' && (r.id === id || r.aliases.includes(id) || r.label === id))) return []
    // A missing plot cannot establish that a ledger ID is safe to display.
    return guard && !plot?.revealed ? [] : [plot?.title ?? id]
  })
}
export function Ledger({ state, settings }: {state: TrackerState; settings:Settings}) {
  const {flags, majorChoices} = state.ledger
  const revealedPlots = visibleLedgerPlots(state,settings.spoilerGuard)
  return <><LastChoice state={state} /><article class="lit-card lit-col"><h2 class="lit-card-title">Story flags</h2><div class="lit-flags">{Object.entries(flags).map(([k,v]) => <span class="lit-flag" key={k}><code>{k}</code>: <strong>{String(v)}</strong></span>)}{!Object.keys(flags).length && <p class="lit-hint">No flags recorded.</p>}</div></article><article class="lit-card lit-col"><h2 class="lit-card-title">Decision timeline</h2>{majorChoices.length ? <div class="lit-timeline">{[...majorChoices].sort((a,b) => b.at-a.at).map(c => <div class="lit-timeline-item" key={c.id}>{c.choice}<time class="lit-timeline-when" dateTime={new Date(c.at).toISOString()}>{ago(c.at)}</time></div>)}</div> : <p class="lit-hint">No major decisions recorded.</p>}</article>{settings.trackers.plots && <article class="lit-card lit-col"><h2 class="lit-card-title">Revealed plots</h2><div class="lit-row wrap">{revealedPlots.map(p => <Chip key={p} tone="accent">{p}</Chip>)}{!revealedPlots.length && <p class="lit-hint">No plots revealed.</p>}</div></article>}</>
}
export function Cyoa({ state, settings, send }: {state: TrackerState; settings: Settings; send: Send}) {
  const { staged } = state.cyoa
  const used = staged.reduce((n,p) => n+p.cost,0)
  return <><article class="lit-card lit-col"><div class="lit-row between"><h2 class="lit-card-title">Choose your path</h2><Chip tone={settings.cyoa.enabled ? 'accent' : 'muted'}>{settings.cyoa.enabled ? 'Enabled' : 'Off'}</Chip></div><p class="lit-desc">Choice cards appear under AI replies that include them. Single choices send immediately; staged actions commit on your next message.</p><div class="lit-row wrap"><Chip>{settings.cyoa.style === 'multi' ? 'Multi-pick' : `${settings.cyoa.count} choices`}</Chip><Chip>{settings.cyoa.flavor}</Chip><Chip tone="amber">{settings.cyoa.major ? 'Crossroads on' : 'Crossroads off'}</Chip></div></article><article class="lit-card lit-col"><div class="lit-row between"><h2 class="lit-card-title">Staged picks</h2><Chip>{Math.max(0,3-used)} / 3 points left</Chip></div><Budget used={used} />{staged.length ? <div class="lit-staged">{staged.map(p => <div key={p.title} class="lit-staged-item"><span class="lit-staged-title">{p.title}</span><Chip tone="sky">{p.cost} pt</Chip><button type="button" class="lit-btn sm ghost" aria-label={`Remove ${p.title}`} onClick={() => send({type:'stage_pick',pick:p,add:false})}>Remove</button></div>)}</div> : <p class="lit-hint">No picks staged. Select an action on a multi-pick card.</p>}</article><LastChoice state={state} /></>
}
