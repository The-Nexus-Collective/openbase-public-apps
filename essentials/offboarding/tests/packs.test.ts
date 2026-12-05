import { describe, expect, it } from 'vitest'
import { coverageProblems, matches, rulesState, tableProblems, type Obligation, type Scenario } from '../rules/core'
import type { OffboardingPack } from '../rules/offboarding'
import { neutralPack } from '../rules/neutral'
import { offboardingPackFor, PACKS } from '../rules/registry'
import deObligations from '../rules/de/obligations.json'
import plObligations from '../rules/pl/obligations.json'
import { DOCUMENTS } from '../rules/registry'
import { LOCALES } from '../shared/offboarding'
import { strings } from '../shared/strings'

const scenarioFiles = import.meta.glob<Scenario>('../rules/*/scenarios/*.json', { eager: true, import: 'default' })
const scenariosOf = (cc: string): Scenario[] =>
  Object.entries(scenarioFiles)
    .filter(([path]) => path.includes(`/rules/${cc}/scenarios/`))
    .map(([, s]) => s)

const OBLIGATIONS: Record<string, Obligation[]> = { de: deObligations as Obligation[], pl: plObligations as Obligation[] }
const FUNCTIONS = ['stopChecks', 'claimEnd', 'documents', 'computed']

/** Calls the scenario's function with its input, as the app does when HR checks or records a dismissal. */
function run(pack: OffboardingPack, s: Scenario): unknown {
  if (s.fn === 'stopChecks') return pack.stopChecks(s.input as Parameters<OffboardingPack['stopChecks']>[0])
  if (s.fn === 'claimEnd') return pack.claimEnd((s.input as { deliveredOn: string }).deliveredOn)
  if (s.fn === 'computed') return pack.computed(s.input as Parameters<OffboardingPack['computed']>[0])
  if (s.fn === 'documents') {
    const doc = pack.documents.find((d) => d.kind === (s.input as { kind: string }).kind)
    if (!doc) throw new Error('no such document')
    // Where each field comes from, as `from:key`, so a lawyer reads the source of every line.
    return { category: doc.category, part: doc.part, fields: Object.fromEntries(doc.fields.map((f) => [f.key, 'key' in f.source ? `${f.source.from}:${f.source.key}` : f.source.from])) }
  }
  throw new Error(`no function ${s.fn}`)
}

describe('country packs (O10)', () => {
  for (const [code, pack] of Object.entries(PACKS)) {
    const cc = code.toLowerCase()
    describe(code, () => {
      for (const s of scenariosOf(cc)) {
        it(`${s.id}: ${s.title}`, () => {
          const got = run(pack, s)
          expect(matches(got, s.expect), JSON.stringify(got)).toBe(true)
        })
      }

      it('every obligation the pack carries has a scenario, and every scenario names a known obligation and function', () => {
        expect(coverageProblems(OBLIGATIONS[cc] ?? [], scenariosOf(cc), FUNCTIONS)).toEqual([])
      })

      it('its table is complete: every row has a source, no gaps or overlaps, from the pack’s first day', () => {
        expect(tableProblems(pack)).toEqual([])
      })

      it('is shown as not reviewed until a lawyer reviewed it (CP1)', () => {
        expect(rulesState(pack, code)).toBe('not-reviewed')
      })
    })
  }

  it('every exit document has its title, field labels and texts in every language', () => {
    for (const lang of LOCALES) {
      const table = strings.table(lang) ?? {}
      for (const doc of DOCUMENTS) {
        const k = doc.kind.replace(/[.-]/g, '_')
        expect(table[`doc_${k}_title`], `${lang} ${doc.kind}`).toBeTruthy()
        for (const x of doc.texts) expect(table[`doc_${k}_${x}`], `${lang} ${doc.kind} ${x}`).toBeTruthy()
        for (const f of doc.fields) expect(table[`docField_${f.key}`], `${lang} ${f.key}`).toBeTruthy()
      }
    }
  })

  it('a country without a pack has no stop checks; the packs are picked by the legal entity’s country', () => {
    expect(offboardingPackFor('NL')).toBe(neutralPack)
    expect(offboardingPackFor('de')).toBe(PACKS.DE)
    expect(offboardingPackFor('PL')).toBe(PACKS.PL)
    expect(neutralPack.documents).toEqual([])
    expect(neutralPack.stopChecks({ facts: { byEmployer: true, worksCouncil: true, severeDisability: true, maternity: true, parentalLeave: true }, hearing: null, consents: {}, on: '2027-01-04' })).toEqual([])
    expect(rulesState(neutralPack, 'NL')).toBe('no-rules')
  })
})
