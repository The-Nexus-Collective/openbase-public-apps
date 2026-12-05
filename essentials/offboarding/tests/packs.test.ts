import { describe, expect, it } from 'vitest'
import { coverageProblems, matches, rulesState, tableProblems, type Obligation, type Scenario } from '../rules/core'
import type { OffboardingPack } from '../rules/offboarding'
import { neutralPack } from '../rules/neutral'
import { offboardingPackFor, PACKS } from '../rules/registry'
import deObligations from '../rules/de/obligations.json'

const scenarioFiles = import.meta.glob<Scenario>('../rules/*/scenarios/*.json', { eager: true, import: 'default' })
const scenariosOf = (cc: string): Scenario[] =>
  Object.entries(scenarioFiles)
    .filter(([path]) => path.includes(`/rules/${cc}/scenarios/`))
    .map(([, s]) => s)

const OBLIGATIONS: Record<string, Obligation[]> = { de: deObligations as Obligation[] }
const FUNCTIONS = ['stopChecks', 'claimEnd']

/** Calls the scenario's function with its input, as the app does when HR checks or records a dismissal. */
function run(pack: OffboardingPack, s: Scenario): unknown {
  if (s.fn === 'stopChecks') return pack.stopChecks(s.input as Parameters<OffboardingPack['stopChecks']>[0])
  if (s.fn === 'claimEnd') return pack.claimEnd((s.input as { deliveredOn: string }).deliveredOn)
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

  it('a country without a pack has no stop checks; the packs are picked by the legal entity’s country', () => {
    expect(offboardingPackFor('NL')).toBe(neutralPack)
    expect(offboardingPackFor('de')).toBe(PACKS.DE)
    expect(neutralPack.stopChecks({ facts: { byEmployer: true, worksCouncil: true, severeDisability: true, maternity: true, parentalLeave: true }, hearing: null, consents: {}, on: '2027-01-04' })).toEqual([])
    expect(rulesState(neutralPack, 'NL')).toBe('no-rules')
  })
})
