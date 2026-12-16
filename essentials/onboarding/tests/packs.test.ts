import { describe, expect, it } from 'vitest'
import { addMonths, coverageProblems, matches, rulesState, tableProblems, type Obligation, type Scenario } from '../rules/core'
import { legalKey, type HireFacts, type OnboardingPack } from '../rules/onboarding'
import { neutralPack } from '../rules/neutral'
import { HANDOVERS, LEGAL_STEPS, onboardingPackFor, PACKS } from '../rules/registry'
import { LOCALES } from '../shared/onboarding'
import { strings } from '../shared/strings'
import deObligations from '../rules/de/obligations.json'
import plObligations from '../rules/pl/obligations.json'

const scenarioFiles = import.meta.glob<Scenario>('../rules/*/scenarios/*.json', { eager: true, import: 'default' })
const scenariosOf = (cc: string): Scenario[] =>
  Object.entries(scenarioFiles)
    .filter(([path]) => path.includes(`/rules/${cc}/scenarios/`))
    .map(([, s]) => s)

const OBLIGATIONS: Record<string, Obligation[]> = { de: deObligations as Obligation[], pl: plObligations as Obligation[] }
const FUNCTIONS = ['applies', 'deadlineOf']

/** Calls the scenario's function with its input, as the app does when a run starts. */
function run(pack: OnboardingPack, s: Scenario): unknown {
  const input = s.input as { step: string; on?: string; facts?: HireFacts }
  const step = pack.steps.find((x) => x.code === input.step)
  if (!step) throw new Error(`no step ${input.step}`)
  if (s.fn === 'applies') return pack.applies(step, input.facts as HireFacts)
  if (s.fn === 'deadlineOf') return pack.deadlineOf(step, input.on ?? '2027-01-04')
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

      it('every step reads a value valid on every day from the first day to two years ahead', () => {
        for (let day = pack.firstDay; day <= addMonths('2026-12-04', 24); day = addMonths(day, 1)) {
          for (const step of [...pack.steps, ...pack.handovers]) expect(() => pack.deadlineOf(step, day)).not.toThrow()
        }
      })

      it('every legal step names an obligation of its list and has a unique code', () => {
        const ids = new Set((OBLIGATIONS[cc] ?? []).map((o) => o.id))
        for (const step of pack.steps) expect(ids.has(step.obligation), step.code).toBe(true)
        expect(new Set(pack.steps.map((s) => s.code)).size).toBe(pack.steps.length)
      })

      it('is shown as active with the day it was last checked against its sources (CP1)', () => {
        expect(rulesState(pack, code)).toBe('active')
        expect(pack.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      })
    })
  }

  it('every legal step and its items are named in every language', () => {
    for (const lang of LOCALES) {
      const table = strings.table(lang) ?? {}
      for (const step of [...LEGAL_STEPS, ...HANDOVERS]) {
        expect(table[legalKey(step.code)], `${lang} ${step.code}`).toBeTruthy()
        for (const item of step.items) expect(table[legalKey(step.code, item.key)], `${lang} ${step.code} ${item.key}`).toBeTruthy()
      }
    }
  })

  it('a country without a pack gets no legal steps; the packs are picked by the legal entity’s country', () => {
    expect(onboardingPackFor('NL')).toBe(neutralPack)
    expect(onboardingPackFor('de')).toBe(PACKS.DE)
    expect(neutralPack.steps).toEqual([])
    expect(rulesState(neutralPack, 'NL')).toBe('no-rules')
  })

  it('the Polish steps that must be done before admission to work block "Ready to start"', () => {
    const blocking = PACKS.PL!.steps.filter((s) => s.blocks).map((s) => s.obligation)
    expect([...new Set(blocking)]).toEqual(['OP1', 'OP3', 'OP4', 'OP5', 'OP6', 'OP7', 'OP9', 'OP13', 'OP14'])
  })
})
