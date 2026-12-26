import type { CorrectionRule, RuleSection } from '../corrections'
import type { TrackerState } from '../shared'
import { identity, obj, rowIdentity, slug, text, type Dict } from './record-keys'

const isScenePart = (s: unknown): s is 'scene' | 'weather' => s === 'scene' || s === 'weather'
const isSection = (s: unknown): s is RuleSection => isScenePart(s) || typeof s === 'string' && Object.hasOwn(rowIdentity,s)

/** Read rules only from the verified chat file. Never accept rules from a scan or UI patch. */
export function loadRules(raw: unknown, state: TrackerState): CorrectionRule[] {
  if (!Array.isArray(raw)) return []
  const rules: CorrectionRule[] = [], seen = new Set<string>()
  for (const value of raw) {
    const {section,id,mode,label,aliases} = obj(value)
    if (!isSection(section) || typeof id !== 'string' || !id || (mode !== 'locked' && mode !== 'removed') || typeof label !== 'string') continue
    const keys = new Set<string>()
    if (isScenePart(section)) {
      if (section !== id) continue
    } else {
      if (slug(id) !== id) continue
      const row = state[section].find(r=>r.id===id)
      if ((mode === 'locked') !== !!row) continue
      for (const key of Array.isArray(aliases) ? aliases : []) if (typeof key === 'string' && slug(key)) keys.add(slug(key))
      const current = row ? identity(section)(obj(row)) : slug(label)
      if (current) keys.add(current)
    }
    const key = `${section}:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    rules.push({section,id,mode,label:text(label),aliases:[...keys]})
  }
  return rules
}

/** Block source records before rows() can match them to another row by name. */
export function omitCorrectedInput(old: TrackerState, input: Dict): Dict {
  if (!old.corrections?.length) return input
  const out = {...input}, groups = Map.groupBy(old.corrections,r=>r.section)
  for (const [section,rules] of groups) {
    if (isScenePart(section)) {
      if (out.scene === undefined) continue
      const s = {...obj(out.scene)}
      for (const k of section === 'scene' ? ['datetime','location','timeOfDay'] : ['weather','weatherKind']) delete s[k]
      out.scene = s
    } else {
      const rows = out[section]
      if (!Array.isArray(rows)) continue
      const ids = new Set(rules.map(r=>r.id)), keys = new Set(rules.flatMap(r=>r.aliases))
      const naturalKey = identity(section), existing = new Map(old[section].map(r=>[r.id,naturalKey(obj(r))]))
      out[section] = rows.filter(raw=>{
        const row = obj(raw), key = naturalKey(row), id = slug(row.id)
        if (ids.has(id || key)) return false
        // A separately identified neighbor can share a name; do not lock it as well.
        return !keys.has(key) || (!!id && existing.get(id) === key)
      })
    }
  }
  return out
}

/** Reveal links can arrive separately from the plot or survive a paused ledger. */
export function visibleRevealLinks(state: TrackerState, links: string[]) {
  const rules = state.corrections?.filter(r=>r.section==='plots')
  if (!rules?.length) return links
  const hidden = new Set(rules.filter(r=>r.mode==='removed' || !state.plots.find(p=>p.id===r.id)?.revealed).flatMap(r=>[r.id,...r.aliases]))
  return links.filter(link=>!hidden.has(link) && !hidden.has(slug(link)))
}
