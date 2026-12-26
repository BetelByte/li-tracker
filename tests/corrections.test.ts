// @ts-ignore Bun supplies its test runner.
import { expect, test } from 'bun:test'
import { DEFAULT_SETTINGS, emptyState, type TrackerState } from '../src/shared'
import { loadState } from '../src/backend/state'
import { applyCorrection, correctionDefaults, correctionEnabled, correctionFields, correctionRows, type CorrectionCommand, type CorrectionSection } from '../src/corrections'

const settings = DEFAULT_SETTINGS
const initial = loadState('chat', {
  scene: {location: 'Gate', weather: 'Mist', weatherKind: 'fog'},
  outfits: [{id: 'coat', character: 'Lee', look: 'formal'}, {id: 'cap', character: 'Morgan'}],
  relationships: [{id: 'friends', from: 'Lee', to: 'Morgan', bond: 12, history: [9, 10, 12]}],
  secrets: [{id: 'note', holder: 'M', topic: 'Map', knows: ['Park, Lee', 'Li; Mei'], unaware: ['N']}],
  stats: [{label: 'Skill', value: 7.5, max: 10}], personaStats: [{label: 'Code', value: '007'}],
  npcs: [{id: 'visitor', name: 'Lee'}], plots: [{id: 'path', title: 'Path', revealed: true}],
  motives: [{id: 'exit', who: 'Lee', wants: 'Leave'}],
  ledger: {flags: {'Door open?': false, count: 0, tag: '01'}, majorChoices: [{id: 'left', choice: 'Go left', at: 8}], revealedPlots: ['path']},
  cyoa: {staged: [{title: 'Rest', cost: 1}], lastMajor: 'Go left'}, updatedAt: 9, scan: {messages: 7},
})
const sections: CorrectionSection[] = ['scene', 'weather', 'outfits', 'relationships', 'secrets', 'stats', 'personaStats', 'npcs', 'plots', 'motives', 'flags']
function command(section: CorrectionSection, id: string, fields: Record<string, string>, operation: CorrectionCommand['operation'] = 'edit', state = initial): CorrectionCommand {
  const before = operation === 'add' ? null : correctionRows(state, section).find(r => r.id === id)!.before
  return {type: 'correct_record', chatId: 'chat', requestId: 'request-1', section, operation, id, before, fields}
}
const save = (cmd: CorrectionCommand, state = initial) => applyCorrection(state, settings, cmd)
const reload = (state: TrackerState) => loadState(state.chatId, JSON.parse(JSON.stringify(state)))

for (const section of sections) {
  test(`${section}: forms round trip without changes; both switches guard mutations`, () => {
    const keys = correctionFields(section).map(f => f.key).sort()
    expect(Object.keys(correctionDefaults(section)).sort()).toEqual(keys)
    for (const row of correctionRows(initial, section)) {
      expect(Object.keys(row.fields).sort()).toEqual(keys)
      const cmd = command(section, row.id, row.fields)
      const next = save(cmd)
      expect(next).toEqual(initial)
      expect(reload(next)).toEqual(next)
      expect(correctionRows(reload(next), section)).toEqual(correctionRows(initial, section))
      for (const off of [{...settings, enabled: false}, {...settings, trackers: {...settings.trackers, [section === 'flags' ? 'ledger' : section]: false}}]) {
        expect(correctionEnabled(off, section)).toBe(false)
        expect(() => applyCorrection(initial, off, cmd)).toThrow()
      }
    }
  })
}

test('virtual rows share storage, but not fields, fingerprints, or switches', () => {
  const cmd = command('scene', 'scene', {location: 'Hill'})
  const wet = save(command('weather', 'weather', {weather: 'Rain', weatherKind: 'rain'}))
  const next = applyCorrection(wet, {...settings, trackers: {...settings.trackers, weather: false}}, cmd)
  expect(next.scene).toEqual({...wet.scene, location: 'Hill'})
  expect(() => save(cmd, next)).toThrow()
  for (const c of [{...cmd, fields: {weather: 'Sun'}}, {...cmd, id: 'weather'}, {...cmd, operation: 'add', before: null}, {...cmd, operation: 'delete', fields: {}}] as CorrectionCommand[]) expect(() => save(c)).toThrow()
})

test('edit uses the row id, not its position or name; stale deletes fail', () => {
  const edit = command('outfits', 'coat', {character: 'River'})
  const latest = {...initial, outfits: [{...initial.outfits[1], look: 'wool'}, initial.outfits[0]]}
  const next = save(edit, latest)
  expect(next.outfits[0]).toBe(latest.outfits[0])
  expect(next.outfits[1]).toEqual({...initial.outfits[0], character: 'River'})
  expect(initial.outfits[0].character).toBe('Lee')
  expect(() => save({...edit, operation: 'delete', fields: {}}, next)).toThrow()
  const removed = save(command('outfits', 'coat', {}, 'delete', next), next)
  expect(removed.outfits).toEqual([latest.outfits[0]])
  expect(removed.ledger).toBe(initial.ledger)
  expect(removed.cyoa).toBe(initial.cyoa)
  expect(removed.scan).toBe(initial.scan)
  expect(reload(removed)).toEqual(removed)
})

test('relationship history is part of the fingerprint and follows persistence rules', () => {
  const cmd = command('relationships', 'friends', {bond: '41'})
  expect(() => save(cmd, {...initial, relationships: [{...initial.relationships[0], history: [10, 12]}]})).toThrow()
  const next = save(cmd)
  expect(next.relationships[0].history).toEqual([9, 10, 12, 41])
  expect(reload(next)).toEqual(next)
  expect(() => save({...cmd, fields: {history: '0'}})).toThrow()
})

test('flags use actual names, not slugs or add ids; keep types and reject collisions', () => {
  const added = save(command('flags', '66d25889-db61-4736-bb25-8ec1a8b2d480', {key: 'New Flag!', valueType: 'number', value: '2.5'}, 'add'))
  expect(added.ledger.flags).toEqual({...initial.ledger.flags, 'New Flag!': 2.5})
  const changed = save(command('flags', 'Door open?', {key: 'Door locked?', value: 'true'}), added)
  expect(changed.ledger.flags['Door locked?']).toBe(true)
  expect(changed.ledger.flags).not.toHaveProperty('Door open?')
  expect(changed.ledger.revealedPlots).toBe(initial.ledger.revealedPlots)
  expect(changed.ledger.majorChoices).toBe(initial.ledger.majorChoices)
  const removed = save(command('flags', 'Door locked?', {}, 'delete', changed), changed)
  expect(removed.ledger.flags).not.toHaveProperty('Door locked?')
  expect(reload(removed)).toEqual(removed)
  for (const key of ['count', '__proto__', 'constructor', 'prototype', 'x'.repeat(201)]) {
    expect(() => save(command('flags', 'new-id', {key, value: 'x'}, 'add'))).toThrow()
    expect(() => save(command('flags', 'tag', {key}))).toThrow()
  }
  const typed = command('flags', 'count', {value: '5'})
  expect(() => save(typed, {...initial, ledger: {...initial.ledger, flags: {...initial.ledger.flags, count: '0'}}})).toThrow()
})

test('protect reveal links, including links saved by title; unrelated plot edits do not sync trackers', () => {
  expect(() => save(command('plots', 'path', {}, 'delete'))).toThrow()
  expect(() => save(command('plots', 'path', {revealed: 'false'}))).toThrow()
  const next = save(command('plots', 'path', {title: 'River Path'}))
  expect(next.ledger).toBe(initial.ledger)
  const linked = {...next, ledger: {...next.ledger, revealedPlots: ['River Path']}}
  expect(() => save(command('plots', 'path', {title: 'Hill Road'}, 'edit', linked), linked)).toThrow()
  const added = save(command('plots', 'new-path', {title: 'Trail', revealed: 'true'}, 'add'), linked)
  expect(added.ledger).toBe(linked.ledger)
  expect(reload(added)).toEqual(added)
})

test('duplicates cannot overwrite rows, including normalized compound identities', () => {
  for (const cmd of [command('outfits', 'coat', {character: 'Other'}, 'add'), command('outfits', 'other', {character: 'Ｍorgan!'}, 'add'),
    command('outfits', 'coat', {character: 'morgan'}), command('relationships', 'other', {from: 'Lee!', to: 'MORGAN'}, 'add'),
    command('stats', 'bad', {label: '!!!'}, 'add'), command('npcs', 'New Visitor', {name: 'Pat'}, 'add')]) expect(() => save(cmd)).toThrow()
  const ambiguous = {...initial, outfits: [...initial.outfits, {...initial.outfits[1], id: 'coat'}]}
  expect(() => save(command('outfits', 'coat', {look: 'hat'}), ambiguous)).toThrow()
  const newPair = save(command('relationships', 'another', {from: 'Morgan', to: 'Lee'}, 'add'))
  expect(newPair.relationships.map(r => r.id)).toEqual(['friends', 'another'])
  expect(reload(newPair)).toEqual(newPair)
})

test('validate envelope, field names, types, ranges and storage limits', () => {
  const cmd = command('stats', 'skill', {value: '8'})
  for (const patch of [{chatId: 'elsewhere'}, {requestId: ''}, {operation: 'replace'}, {type: 'update_state'}, {section: 'majorChoices'}, {section: '__proto__'}, {ledger: {}}, {before: null}, {before: 'stale'}, {fields: null}, {fields: []}, {fields: {value: 8}}, {fields: {revealedPlots: 'x'}}, {fields: JSON.parse('{"__proto__":"x"}')}]) {
    expect(() => save({...cmd, ...patch} as CorrectionCommand)).toThrow()
  }
  for (const invalid of [command('weather', 'weather', {weatherKind: 'sunny'}), command('plots', 'path', {progress: '100.5'}),
    command('secrets', 'note', {revealed: 'yes'}), command('secrets', 'note', {knows: '[3]'}), command('stats', 'skill', {value: '11'}),
    command('stats', 'skill', {max: '0'}), command('stats', 'skill', {value: 'Infinity'}), command('outfits', 'coat', {look: 'x'.repeat(4001)}),
    command('npcs', 'visitor', {name: ' '}), command('relationships', 'friends', {trust: '-1'}), command('relationships', 'friends', {bond: '2.5'})]) expect(() => save(invalid)).toThrow()
})

test('add, edit and delete a hidden row; typed stat values survive reload', () => {
  const empty = emptyState('chat')
  const add = command('secrets', 'new', {holder: 'A', topic: 'B', knows: 'C; D'}, 'add')
  const added = save(add, empty)
  expect(added.secrets[0].knows).toEqual(['C', 'D'])
  expect(correctionRows(added, 'secrets')[0].hidden).toBe(true)
  const edited = save(command('secrets', 'new', {revealed: 'true'}, 'edit', added), added)
  expect(correctionRows(edited, 'secrets')[0].hidden).toBe(false)
  expect(save(command('secrets', 'new', {}, 'delete', edited), edited)).toEqual(empty)
  const typed = save(command('personaStats', 'code', {valueType: 'number', max: '10'}))
  expect(typed.personaStats[0]).toMatchObject({id: 'code', value: 7, max: 10})
  const cleared = save(command('personaStats', 'code', {max: ''}, 'edit', typed), typed)
  expect(cleared.personaStats[0].max).toBeUndefined()
  expect(reload(cleared)).toEqual(cleared)
})
