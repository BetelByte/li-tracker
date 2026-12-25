import type { ComponentChildren } from 'preact'

export const mark = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="8"/><path d="m13.5 6.5-2 5-5 2 2-5z" stroke-linejoin="round"/></svg>'
export const clamp = (n: number, min = 0, max = 100) => Math.min(max, Math.max(min, n))
export function ago(at: number) {
  const m = Math.max(0, Math.floor((Date.now() - at) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`
}
export function Chip({ children, tone = '' }: {children: ComponentChildren; tone?: string}) {
  return <span class={`lit-chip ${tone}`}>{children}</span>
}
export function Empty({ title, hint, glyph = '◇' }: {title: string; hint: string; glyph?: string}) {
  return <div class="lit-card lit-empty"><span class="lit-empty-icon" aria-hidden="true">{glyph}</span><strong class="lit-empty-title">{title}</strong><p class="lit-empty-hint">{hint}</p></div>
}
export function Bar({ value, max = 100, label, tone = '' }: {value: number; max?: number; label: string; tone?: string}) {
  return <div class={`lit-bar ${tone}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={clamp(value, 0, max)}><i style={{width: `${clamp(value / max * 100)}%`}} /></div>
}
export function Budget({ used }: {used: number}) {
  return <div class="lit-meter" aria-label={`${used} of 3 points staged`}>{[1, 2, 3].map(n => <i key={n} class={used >= n ? 'on' : ''} />)}</div>
}
export function Toggle({ label, hint, value, set, compact = false, disabled }: {label: string; hint?: string; value: boolean; set: (v: boolean) => void; compact?: boolean; disabled?: boolean}) {
  return <button type="button" class={compact ? 'lit-master' : 'lit-toggle-row'} role="switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={() => set(!value)}>{!compact && <span class="lit-toggle-text"><span class="lit-toggle-label">{label}</span>{hint && <span class="lit-toggle-hint">{hint}</span>}</span>}<span class="lit-switch" aria-checked={value} aria-hidden="true" /></button>
}
export function Text({ label, value, set, area, hint }: {label: string; value: string; set: (v: string) => void; area?: boolean; hint?: string}) {
  return <label class="lit-field"><span class="lit-label">{label}</span>{area ? <textarea class="lit-textarea" value={value} onInput={e => set(e.currentTarget.value)} rows={4} /> : <input class="lit-input" value={value} onInput={e => set(e.currentTarget.value)} />}{hint && <span class="lit-hint">{hint}</span>}</label>
}
export function Select({ label, value, set, options }: {label: string; value: string; set: (v: string) => void; options: Array<[string, string]>}) {
  return <label class="lit-field"><span class="lit-label">{label}</span><select class="lit-select" value={value} onChange={e => set(e.currentTarget.value)}>{!options.some(([v]) => v === value) && <option value={value}>{value}</option>}{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select></label>
}
export function Range({ label, min = 0, max = 100, value, set }: {label: string; min?: number; max?: number; value: number; set: (v: number) => void}) {
  return <label class="lit-field"><span class="lit-label">{label}<output class="lit-label-val">{value}</output></span><span class="lit-slider"><input type="range" min={min} max={max} value={value} style={{'--pct': `${clamp((value - min) / (max - min) * 100)}%`}} onInput={e => set(e.currentTarget.valueAsNumber)} /></span></label>
}
export function NumberField({ label, min, max, value, set }: {label: string; min: number; max: number; value: number; set: (v: number) => void}) {
  return <label class="lit-field"><span class="lit-label">{label}</span><input type="number" class="lit-input" min={min} max={max} value={value} onChange={e => {const el = e.currentTarget; const n = Number.isFinite(el.valueAsNumber) ? clamp(Math.trunc(el.valueAsNumber), min, max) : value; el.value = String(n); set(n)}} /></label>
}
export function Seg<T extends string>({ label, value, set, options }: {label: string; value: T; set: (v: T) => void; options: Array<[T, string]>}) {
  return <fieldset class="lit-field lit-segments"><legend class="lit-label">{label}</legend><div class="lit-seg">{options.map(([key, text]) => <label key={key}><input class="lit-sr" type="radio" name={`lit-${label}`} checked={value === key} onChange={() => set(key)} /><span>{text}</span></label>)}</div></fieldset>
}
export function Section({ title, glyph, children, danger = false }: {title: string; glyph: string; children: ComponentChildren; danger?: boolean}) {
  return <details class={`lit-card lit-set-section ${danger ? 'danger' : ''}`} open><summary><span class="lit-set-ico" aria-hidden="true">{glyph}</span>{title}<span class="lit-set-chev" aria-hidden="true">⌄</span></summary>{children}</details>
}
export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(`li-tracker:${key}`) ?? 'null') ?? fallback } catch { return fallback }
}
export function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(`li-tracker:${key}`, JSON.stringify(value)) } catch { /* Storage may be unavailable. */ }
}
