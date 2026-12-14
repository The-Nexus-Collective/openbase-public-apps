import { beforeEach, describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, clean, eur, hr, hrCore, people } from './helpers'

type Band = { id: string; job: string; legalEntity: string | null; location: string | null; min: { amount: string }; mid: { amount: string }; midGiven: boolean; max: { amount: string }; validFrom: string }
type Position = { name: string; jobName: string | null; pay: { amount: string; currency: string } | null; band: Band | null; position: number | null; compaRatio: number | null; standing: string; hourly: boolean }
type Positions = { day: string; positions: Position[] }
type Job = { ref: string; name: string; grade: string | null; evaluation: { scores: Record<string, number> | null; total: number | null; category: string | null } | null }
type EvaluationData = { weights: Record<string, number>; jobs: Job[]; categories: { id: string; name: string; jobs: string[]; agreedWith?: string | null; confirmedOn?: string | null }[] }

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
const byName = (p: Positions, name: string) => p.positions.find((x) => x.name === name)!

beforeEach(async () => {
  await clean()
})

describe('salary bands', () => {
  it('[S1] HR sets a band per job and place from a day; the same day replaces it; a band that does not add up and anyone but HR are refused', async () => {
    const core = await hrCore()
    const first = await hr.action<Band>('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    expect(first).toMatchObject({ mid: { amount: '60000.00' }, midGiven: false, legalEntity: core.entities[0] })
    const again = await hr.action<Band>('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('53000'), mid: eur('61000'), max: eur('69000'), validFrom: '2026-01-01' })
    expect(again).toMatchObject({ id: first.id, min: { amount: '53000.00' }, mid: { amount: '61000.00' }, midGiven: true })
    await hr.action('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('55000'), max: eur('71000'), validFrom: '2027-01-01' })
    const data = await hr.action<{ bands: Band[]; jobs: { ref: string }[] }>('bandData', {})
    expect(data.bands.filter((b) => b.job === core.jobs[0])).toHaveLength(2)
    expect(data.jobs).toHaveLength(3)
    expect(await status(hr.action('saveBand', { job: core.jobs[1], min: eur('70000'), max: eur('60000'), validFrom: '2026-01-01' }))).toBe(400)
    expect(await status(hr.action('saveBand', { job: core.jobs[1], legalEntity: core.entities[0], location: core.locations[0], min: eur('1'), max: eur('2'), validFrom: '2026-01-01' }))).toBe(400)
    expect(await status(hr.action('saveBand', { job: 'not-a-job', min: eur('1'), max: eur('2'), validFrom: '2026-01-01' }))).toBe(400)
    expect(await status(as('member').action('saveBand', { job: core.jobs[1], min: eur('1'), max: eur('2'), validFrom: '2026-01-01' }))).toBe(403)
    expect(await status(as('employee').action('bandData', {}))).toBe(403)
    await hr.action('deleteBand', { band: first.id })
    expect(await hr.collection('bands').get(first.id)).toBeNull()
  })
})

describe('positions in band', () => {
  it('[S2] each person’s pay as a year at full time sits in the band of their job and place: below, within, above, with the compa-ratio', async () => {
    const core = await hrCore([
      { first: 'Ada', last: 'Within', job: 0, location: 0, pay: { amount: eur('5000'), interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } },
      { first: 'Ben', last: 'Parttime', job: 0, pay: { amount: eur('24000'), interval: 'year' }, hours: { weeklyHours: 20, fullTimeHours: 40 } },
      { first: 'Cem', last: 'Hourly', job: 0, pay: { amount: eur('20'), interval: 'hour' }, hours: { weeklyHours: 10, fullTimeHours: 40 } },
      { first: 'Dora', last: 'Above', job: 1, pay: { amount: eur('9000'), interval: 'month', paymentsPerYear: 12 }, hours: null },
    ])
    await hr.action('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    await hr.action('saveBand', { job: core.jobs[0], location: core.locations[0], min: eur('56000'), max: eur('72000'), validFrom: '2026-01-01' })
    await hr.action('saveBand', { job: core.jobs[1], min: eur('70000'), max: eur('90000'), validFrom: '2026-01-01' })
    const p = await hr.action<Positions>('positions', {})
    // Ada works in Berlin: the location's band wins over the legal entity's.
    expect(byName(p, 'Ada Within')).toMatchObject({ pay: eur('60000.00'), position: 25, compaRatio: 93.8, standing: 'within' })
    expect(byName(p, 'Ben Parttime')).toMatchObject({ pay: eur('48000.00'), standing: 'below', position: -25 })
    expect(byName(p, 'Cem Hourly')).toMatchObject({ pay: eur('41600.00'), hourly: true, standing: 'below' })
    expect(byName(p, 'Dora Above')).toMatchObject({ pay: eur('108000.00'), standing: 'above', compaRatio: 135 })
  })

  it('[S4] without a job of the catalog, a band, pay the caller may read or the band’s currency there is no position, and it says why; only HR asks', async () => {
    const core = await hrCore([
      { first: 'Eva', last: 'Freetitle', job: null, pay: { amount: eur('5000'), interval: 'month' } },
      { first: 'Finn', last: 'Noband', job: 2, pay: { amount: eur('5000'), interval: 'month' } },
      { first: 'Gita', last: 'Nopay', job: 0, pay: null },
      { first: 'Hana', last: 'Zloty', job: 0, entity: 1, pay: { amount: { amount: '20000', currency: 'PLN' }, interval: 'month' } },
      { first: 'Ivo', last: 'Left', job: 0, exitDate: '2025-06-30', pay: { amount: eur('5000'), interval: 'month' } },
    ])
    await hr.action('saveBand', { job: core.jobs[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    const p = await hr.action<Positions>('positions', {})
    expect(p.positions.map((x) => [x.name, x.standing])).toEqual([
      ['Eva Freetitle', 'noJob'],
      ['Finn Noband', 'noBand'],
      ['Gita Nopay', 'noPay'],
      ['Hana Zloty', 'otherCurrency'],
    ])
    expect((await hr.action<Positions>('positions', { legalEntity: core.entities[1] })).positions.map((x) => x.name)).toEqual(['Hana Zloty'])
    expect((await hr.action<Positions>('personPositions', { employee: core.employees[1] })).positions.map((x) => x.name)).toEqual(['Finn Noband'])
    expect(await status(as('manager').action('positions', {}))).toBe(403)
    expect(await status(as('employee').action('personPositions', { employee: core.employees[0] }))).toBe(403)
  })
})

describe('job evaluation and pay categories', () => {
  it('[S5] HR scores a job on the four criteria and Compensation weighs them; new weights count every total again; points and weights out of range are refused', async () => {
    const core = await hrCore()
    await hr.action('saveWeights', { weights: { skills: 25, effort: 25, responsibility: 25, conditions: 25 }, categoryWidth: 10 })
    const saved = await hr.action<{ total: number; scores: Record<string, number> }>('saveEvaluation', { job: core.jobs[0], scores: { skills: 8, effort: 4, responsibility: 6, conditions: 2 }, note: 'Builds and runs services' })
    expect(saved.total).toBe(50)
    await hr.action('saveWeights', { weights: { skills: 40, effort: 20, responsibility: 30, conditions: 10 } })
    const data = await hr.action<EvaluationData>('evaluationData', {})
    expect(data.weights).toEqual({ skills: 40, effort: 20, responsibility: 30, conditions: 10 })
    expect(data.jobs.find((j) => j.ref === core.jobs[0])?.evaluation).toMatchObject({ total: 60, scores: { skills: 8 } })
    expect(await status(hr.action('saveEvaluation', { job: core.jobs[1], scores: { skills: 11, effort: 4, responsibility: 6, conditions: 2 } }))).toBe(400)
    expect(await status(hr.action('saveWeights', { weights: { skills: 50, effort: 50, responsibility: 50, conditions: 50 } }))).toBe(400)
    expect(await status(as('member').action('saveEvaluation', { job: core.jobs[1], scores: { skills: 5, effort: 5, responsibility: 5, conditions: 5 } }))).toBe(403)
    await hr.action('saveWeights', { weights: { skills: 25, effort: 25, responsibility: 25, conditions: 25 } })
  })

  it('[S6] Compensation suggests categories from close totals and, for jobs not evaluated, by grade; HR confirms a category with who agreed and when, and deleting it leaves its jobs without one', async () => {
    const core = await hrCore()
    await hr.action('saveWeights', { weights: { skills: 25, effort: 25, responsibility: 25, conditions: 25 }, categoryWidth: 10 })
    await hr.action('saveEvaluation', { job: core.jobs[0], scores: { skills: 6, effort: 5, responsibility: 6, conditions: 3 } })
    await hr.action('saveEvaluation', { job: core.jobs[2], scores: { skills: 6, effort: 4, responsibility: 6, conditions: 4 } })
    const s = await hr.action<{ byScore: { from: number; to: number; jobs: { job: string }[] }[]; byGrade: { grade: string | null; jobs: { job: string }[] }[] }>('suggestCategories', {})
    expect(s.byScore).toEqual([{ from: 40.1, to: 50, jobs: expect.arrayContaining([expect.objectContaining({ job: core.jobs[0] }), expect.objectContaining({ job: core.jobs[2] })]) }])
    expect(s.byGrade).toEqual([{ grade: 'G7', jobs: [expect.objectContaining({ job: core.jobs[1] })] }])
    expect(await status(hr.action('saveCategory', { name: 'Group 3', basis: 'evaluation', agreedOn: '2026-12-01', jobs: [] }))).toBe(400)
    const made = await hr.action<{ id: string }>('saveCategory', { name: 'Group 3', basis: 'evaluation', agreedWith: 'Works council', agreedOn: '2026-12-01', jobs: [core.jobs[0], core.jobs[2]] })
    let data = await hr.action<EvaluationData>('evaluationData', {})
    expect(data.categories.find((c) => c.id === made.id)).toMatchObject({ name: 'Group 3', agreedWith: 'Works council', jobs: expect.arrayContaining([core.jobs[0], core.jobs[2]]) })
    expect(data.categories.find((c) => c.id === made.id)?.confirmedOn).toBeTruthy()
    await hr.action('saveCategory', { category: made.id, name: 'Group 3', basis: 'evaluation', agreedWith: 'Works council', agreedOn: '2026-12-01', jobs: [core.jobs[0]] })
    data = await hr.action<EvaluationData>('evaluationData', {})
    expect(data.jobs.find((j) => j.ref === core.jobs[2])?.evaluation?.category ?? null).toBeNull()
    await hr.action('deleteCategory', { category: made.id })
    data = await hr.action<EvaluationData>('evaluationData', {})
    expect(data.jobs.find((j) => j.ref === core.jobs[0])?.evaluation?.category ?? null).toBeNull()
    expect(await status(as('member').action('suggestCategories', {}))).toBe(403)
  })
})

describe('setup', () => {
  it('[S7] the checklist knows what is set up; HR marks the setup done for everyone and shows it again; nobody else does', async () => {
    const core = await hrCore([{ first: 'Jo', last: 'Setup', job: 0, pay: { amount: eur('5000'), interval: 'month' } }])
    await hr.action('saveBand', { job: core.jobs[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    expect(await hr.action('setupState', {})).toMatchObject({ catalog: true, payVisible: true, bands: true })
    expect(await hr.action('myAccess', {})).toEqual({ hr: true })
    expect(await as('member').action('myAccess', {})).toEqual({ hr: false })
    expect(await hr.action('finishSetup', { done: true })).toEqual({ done: true })
    expect(await hr.action('setupState', {})).toMatchObject({ done: true })
    expect(await status(as('member').action('finishSetup', { done: false }))).toBe(403)
    expect(await hr.action('finishSetup', { done: false })).toEqual({ done: false })
  })
})

describe('access', () => {
  it('[S8] only HR (compensation) opens bands, positions, the evaluation and the setup; members, employees and another app as itself are refused', async () => {
    await hrCore()
    const caller = createTestClient(app, { app: 'caller' })
    for (const client of [as('member'), as('employee'), caller]) {
      for (const action of ['bandData', 'positions', 'evaluationData', 'setupState']) expect(await status(client.action(action, {}))).toBe(403)
    }
    expect(await status(hr.action('bandData', {}))).toBe(200)
  })

  it('[S87] the navigation offers HR every page; anyone else only what they have something on: a cycle they take part in, people they lead, a shared report', async () => {
    type Menu = { hr: boolean; cycles: boolean; changes: boolean; gap: boolean }
    await hrCore()
    const none = { hr: false, cycles: false, changes: false, gap: false }
    expect(await hr.action<Menu>('myMenu', {})).toEqual({ hr: true, cycles: true, changes: true, gap: true })
    expect(await as('employee').action<Menu>('myMenu', {})).toEqual(none)
    expect(await createTestClient(app, { app: 'caller' }).action<Menu>('myMenu', {})).toEqual(none)
    // The manager leads people in HR Core, so they may ask a pay change for them.
    expect(await as('manager').action<Menu>('myMenu', {})).toEqual({ ...none, changes: true })
    const cycle = await hr.action<{ id: string }>('saveCycle', { name: `Menu ${crypto.randomUUID()}`, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01', managers: [people.employee.id] })
    expect(await as('employee').action<Menu>('myMenu', {})).toEqual({ ...none, cycles: true })
    expect((await as('member').action<Menu>('myMenu', {})).cycles).toBe(false)
    await hr.action('deleteCycle', { cycle: cycle.id })
    expect(await as('employee').action<Menu>('myMenu', {})).toEqual(none)
  })
})
