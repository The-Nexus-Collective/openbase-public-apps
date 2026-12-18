import { describe, expect, it } from 'vitest'
import { neutralPack } from '../rules/neutral'
import { PACKS, payrollPackFor } from '../rules/registry'
import { listItemKey, strings } from '../shared/strings'
import { TERMS } from '../src/help'
import type { Entity } from '../src/pages/home'
import { setupSteps } from '../src/setup'

const en = strings.table('en')!

const entity = (ref: string, country: string | null): Entity => ({
  ref,
  name: ref,
  country,
  timeZone: 'Europe/Berlin',
  rules: 'active',
  asOf: '2026-12-10',
  categories: [],
  employerFields: [...payrollPackFor(country).employer],
  locations: [],
})
const de = entity('le:gmbh', 'DE')
const pl = entity('le:spzoo', 'PL')
const steps = (over: Partial<Parameters<typeof setupSteps>[0]> = {}) =>
  setupSteps({ people: false, entities: [de, pl], settingsRows: [], employerOf: () => ({}), hasTeams: false, hasMappings: false, hasParts: false, imported: false, connected: false, ...over })
const step = (list: ReturnType<typeof setupSteps>, id: string) => list.find((s) => s.id === id)!

describe('in-app help', () => {
  it('explains every word it offers, in every language: a name and what it is', () => {
    for (const term of TERMS) expect([`term_${term}`, `termText_${term}`].filter((k) => !(k in en)), term).toEqual([])
  })

  it('every set-up step has a name, when you need it and when to skip it, in every language', () => {
    for (const s of steps()) expect([`setup_${s.id}`, `setup_${s.id}_need`, `setup_${s.id}_skip`].filter((k) => !(k in en)), s.id).toEqual([])
  })

  it('a field hint belongs to a field a country pack keeps, so none outlives its field', () => {
    const keys = new Set([...Object.values(PACKS), neutralPack].flatMap((p) => [...p.employer, ...Object.values(p.fields).flat()].map((d) => d.key)))
    expect(Object.keys(en).filter((k) => k.startsWith('fieldHint_') && !keys.has(k.slice('fieldHint_'.length)))).toEqual([])
  })
})

describe('country rules in the reader’s language', () => {
  it('names every entry of a list the law gives, never its code', () => {
    const items = Object.values(PACKS).flatMap((p) => p.values.filter((v) => Array.isArray(v.value)).flatMap((v) => (v.value as unknown[]).map((item) => listItemKey(v.key, String(item)))))
    expect(items.length).toBeGreaterThan(0)
    expect(items.filter((k) => !(k in en))).toEqual([])
  })
})

describe('set-up checklist', () => {
  it('lists the steps in their order, each still to do on a new workspace', () => {
    const list = steps()
    expect(list.map((s) => s.id)).toEqual(['people', 'entities', 'settings', 'employer', 'export', 'team', 'import', 'connections'])
    expect(list.filter((s) => s.id !== 'entities').every((s) => !s.done)).toBe(true)
  })

  it('the first step, people in HR Core, is done once payroll reads an employment there', () => {
    expect(step(steps(), 'people').done).toBe(false)
    expect(step(steps({ people: true }), 'people').done).toBe(true)
  })

  it('opens the first legal entity that still lacks its settings or employer numbers', () => {
    const list = steps({ settingsRows: [{ legalEntity: de.ref }], employerOf: (e) => (e.ref === pl.ref ? { nip: '5260250274', regon: '012100784', payerKind: 'legal-person' } : {}) })
    expect(step(list, 'entities').done).toBe(true)
    expect(step(list, 'settings')).toMatchObject({ done: false, entity: pl.ref })
    expect(step(list, 'employer')).toMatchObject({ done: false, entity: de.ref })
  })

  it('is done once every legal entity has a country, settings and its required employer numbers', () => {
    const numbers = { [de.ref]: { companyNumber: '12345678', taxNumber: '2181508150' }, [pl.ref]: { nip: '5260250274', regon: '012100784', payerKind: 'legal-person' } }
    const list = steps({ settingsRows: [{ legalEntity: de.ref }, { legalEntity: pl.ref }], employerOf: (e) => numbers[e.ref] ?? {} })
    expect(['entities', 'settings', 'employer'].map((id) => step(list, id).done)).toEqual([true, true, true])
  })

  it('a legal entity without a country, or none at all, leaves the first step open', () => {
    expect(step(steps({ entities: [entity('le:x', null)] }), 'entities').done).toBe(false)
    expect(steps({ entities: [] }).every((s) => !s.done)).toBe(true)
  })

  it('marks the optional steps done from what was set up', () => {
    const list = steps({ hasMappings: true, hasTeams: true, imported: true, connected: true })
    expect(['export', 'team', 'import', 'connections'].map((id) => step(list, id).done)).toEqual([true, true, true, true])
  })
})
