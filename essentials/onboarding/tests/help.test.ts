import { describe, expect, it } from 'vitest'
import { LEGAL_STEPS } from '../rules/registry'
import { setupChecklist } from '../src/checklist'
import { TERMS, termKeys } from '../src/terms'
import { strings } from '../shared/strings'
import setupPage from '../src/pages/setup.tsx?raw'
import runsPage from '../src/pages/runs.tsx?raw'
import reportsPage from '../src/pages/reports.tsx?raw'

const empty = { people: false, templates: 0, packs: [{ country: 'DE', added: false }, { country: 'PL', added: false }], groups: 0, legalEntities: 1, scoped: false, readers: 0, problems: 0 }
const STEP_KEYS = ['people', 'template', 'legal', 'groups', 'hrScope', 'connections', 'check'] as const

describe('in-app help', () => {
  it('every term is explained in every language: its name, what it is and an example', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale)
      for (const term of TERMS) for (const key of termKeys(term)) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })

  it('every checklist step says in every language when it is needed and when to skip it', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale) as (key: string) => string
      for (const k of STEP_KEYS) for (const key of [`check_${k}`, `check_${k}_need`, `check_${k}_skip`]) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })

  it('the setup checklist names what HR sets up in order, people in HR Core first, and HR per legal entity only with two or more', () => {
    expect(setupChecklist(empty).map((s) => s.key)).toEqual(['people', 'template', 'legal', 'groups', 'connections', 'check'])
    expect(setupChecklist({ ...empty, legalEntities: 2 }).map((s) => s.key)).toEqual(['people', 'template', 'legal', 'groups', 'hrScope', 'connections', 'check'])
  })

  it('a step is done once its setting exists; the setup check only once a template exists and it finds nothing', () => {
    expect(setupChecklist(empty).every((s) => !s.done)).toBe(true)
    const done = { people: true, templates: 1, packs: [{ country: 'DE', added: true }], groups: 1, legalEntities: 2, scoped: true, readers: 1, problems: 0 }
    expect(setupChecklist(done).every((s) => s.done)).toBe(true)
    expect(setupChecklist({ ...done, problems: 2 }).find((s) => s.key === 'check')?.done).toBe(false)
  })

  it('every legal step names its legal basis in words in every language, so the library never shows the internal code', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale) as (key: string) => string
      for (const step of LEGAL_STEPS) {
        const key = `basis_${step.code.replace(/[.-]/g, '_')}`
        expect(t(key), `${locale} ${key}`).not.toBe(key)
        expect(t(key)).not.toContain(step.obligation)
      }
    }
  })

  it('shows HR why the onboardings and Start onboardings are empty while HR Core has no people, and says where to add them, since no link reaches another app', () => {
    for (const page of [runsPage, reportsPage]) {
      expect(page).toContain('usePeopleReady(')
      expect(page).toContain('<NoPeople />')
    }
    expect(setupPage).toContain('people: people === true')
    expect(setupPage).toContain("s.key === 'people' ? setWhere(true)")
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) expect(strings.for(locale)('check_people_where')).toContain('App Store')
  })
})
