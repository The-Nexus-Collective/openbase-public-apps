import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { budgetOf, mayEdit, nextHolder, percentOf, proposedCurrency, rateExample, rateIssues, suggestionOf, toMain } from '../shared/cycles'
import { effectiveYearly } from '../shared/pay'
import { letterHtml } from '../server/letters'
import { as, clean, eur, hr, people } from './helpers'

type Row = { id: string; name: string; rating: string | null; letter: string | null; state: string; reason: string | null; holder: string | null; editable: boolean; suggestion: number; fullTime: { amount: string } | null; raisePercent: number | null; written: Record<string, string> | null; problem: string | null; newBase: { amount: string } | null }
type Sheet = { cycle: { id: string; state: string; writtenAt: string | null }; manages: boolean; views: boolean; rows: Row[]; budget: { budget: string; spent: string; left: string; people: number; unconverted: number }; mine: { count: number } }

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
const sheet = (id: string, client = hr) => client.action<Sheet>('worksheet', { cycle: id })
const rowOf = (s: Sheet, name: string) => s.rows.find((r) => r.name === name)!

/**
 * HR Core as fake holders for a cycle: Mara (the manager persona) reports to Cora (the colleague persona); Erik (the
 * employee persona) and Ada report to Mara; Ben has no manager; Pia is paid in PLN; Tom earns an hourly wage without
 * hours. Erik has a target bonus. The write actions answer as HR Core would.
 */
async function company() {
  // The fakes that name no other are set together, then the employments, then all that name them.
  const ids = { cora: crypto.randomUUID(), mara: crypto.randomUUID(), erik: crypto.randomUUID(), ada: crypto.randomUUID(), ben: crypto.randomUUID(), pia: crypto.randomUUID(), tom: crypto.randomUUID() }
  const [job, , , entities, , employees] = await Promise.all([
    fakeHolder('job@1', { records: [{ name: 'Software Engineer' }, { name: 'Senior Software Engineer' }] }),
    fakeHolder('job-family@1', { records: [] }),
    fakeHolder('job-level@1', { records: [] }),
    fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', currency: 'EUR', isDefault: true, timeZone: 'Europe/Berlin' }, { name: 'Acme Sp. z o.o.', currency: 'PLN' }] }),
    fakeHolder('location@1', { records: [] }),
    fakeHolder('employee@1', {
      records: [
        { id: ids.cora, firstName: 'Cora', lastName: 'Chief', account: people.colleague.id },
        { id: ids.mara, firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
        { id: ids.erik, firstName: 'Erik', lastName: 'Example', account: people.employee.id },
        { id: ids.ada, firstName: 'Ada', lastName: 'Analyst' },
        { id: ids.ben, firstName: 'Ben', lastName: 'Boss' },
        { id: ids.pia, firstName: 'Pia', lastName: 'Polska' },
        { id: ids.tom, firstName: 'Tom', lastName: 'Hourly' },
      ],
      // HR Core answers filing a letter into the personnel file.
      answers: { file: { result: { id: 'hr-core-letter' } } },
    }),
  ])
  const ref = (k: keyof typeof ids) => employees.refs[Object.keys(ids).indexOf(k)]!
  const e = (k: keyof typeof ids, manager: keyof typeof ids | null, entity = 0) => ({ id: crypto.randomUUID(), employee: ref(k), legalEntity: entities.refs[entity], startDate: '2024-01-01', exitDate: null, manager: manager ? ref(manager) : null, job: job.refs[0], jobTitle: 'Software Engineer', personnelNumber: String(1000 + Object.keys(ids).indexOf(k)) })
  const records = [e('cora', null), e('mara', 'cora'), e('erik', 'mara'), e('ada', 'mara'), e('ben', null), e('pia', 'mara', 1), e('tom', 'mara')]
  const employments = await fakeHolder('employment@1', { records })
  const emp = (i: number) => employments.refs[i]!
  // HR Core answers who reads pay: Erik's line manager, Mara (payForManagers line).
  const payManagers = async (managers: string[]) => fakeHolder('employment@1', { records, answers: { payManagers: { result: { items: [{ employment: emp(2), managers }] } } } })
  const pay = (i: number, amount: string, currency = 'EUR', interval = 'month') => ({ employment: emp(i), validFrom: '2025-01-01', validTo: null, amount: { amount, currency }, interval, paymentsPerYear: interval === 'month' ? 12 : null })
  // A write action answers a record of its own contract: set the records first, then again with answers naming one of them.
  const answering = async (contract: string, records: Record<string, unknown>[], action: string) => {
    const fixed = records.map((r) => ({ id: crypto.randomUUID(), ...r }))
    const first = await fakeHolder(contract, { records: fixed })
    await fakeHolder(contract, { records: fixed, answers: { [action]: { result: { id: first.refs[0]!, repeated: false } } } })
  }
  await Promise.all([
    payManagers([people.manager.id]),
    answering('compensation@1', [pay(0, '9000'), pay(1, '7000'), pay(2, '5000'), pay(3, '4000'), pay(4, '8000'), pay(5, '20000', 'PLN'), pay(6, '20', 'EUR', 'hour')], 'adjust'),
    fakeHolder('working-time@1', { records: [0, 1, 2, 3, 4, 5].map((i) => ({ employment: emp(i), validFrom: '2024-01-01', validTo: null, weeklyHours: 40, fullTimeHours: 40 })) }),
    answering('pay-component@1', [{ employment: emp(2), kind: 'target-bonus', amount: eur('6000'), recurrence: 'yearly', validFrom: '2025-01-01', validTo: null }], 'add'),
    answering('org-assignment@1', [{ employment: emp(2), validFrom: '2024-01-01', validTo: null, jobTitle: 'Software Engineer' }], 'changeJob'),
  ])
  return { jobs: job.refs as string[], entities: entities.refs as string[], employees, payManagers }
}

async function launched(extra: Record<string, unknown> = {}) {
  const name = `Review ${crypto.randomUUID().slice(0, 8)}`
  const [core, c] = await Promise.all([company(), hr.action<{ id: string }>('saveCycle', { name, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01', ...extra })])
  await Promise.all([hr.action('saveGuideline', { cycle: c.id, percent: 2 }), hr.action('saveGuideline', { cycle: c.id, percent: 1, legalEntity: core.entities[0] })])
  await hr.action('launchCycle', { cycle: c.id })
  return { core, cycle: c.id, name }
}

// Cycles a group of steps shares across its tests; every other cycle goes before each test.
const kept = new Set<string>()

beforeEach(async () => {
  await clean()
  const cycles = await hr.collection('cycles').list({ limit: 500 })
  await Promise.all(cycles.filter((c) => !kept.has(c.id)).map((c) => hr.action('deleteCycle', { cycle: c.id }).catch(() => undefined)))
})

describe('cycle arithmetic', () => {
  it('[S9] converts with the rates HR typed, counts the budget and what proposals spend, adds up guidelines and moves rows up the chain', () => {
    expect(rateIssues({ PLN: '0.23' }, 'EUR')).toEqual([])
    // The example next to the rates fits the cycle's currency (OPEN-314).
    expect(rateExample('EUR', ['EUR'])).toBe('PLN = 0.23')
    expect(rateExample('PLN', ['PLN', 'EUR'])).toBe('EUR = 4.35')
    expect(rateExample('NOK', ['NOK', 'SEK'])).toBe('SEK = 1.02')
    expect(rateExample('XYZ', [])).toBeNull()
    expect(rateIssues({ EUR: '1', pln: 'x' }, 'EUR')).toHaveLength(2)
    expect(toMain({ amount: '1000', currency: 'PLN' }, 'EUR', { PLN: '0.23' })).toBe(23000)
    expect(toMain({ amount: '1000', currency: 'CHF' }, 'EUR', {})).toBeNull()
    expect(budgetOf([{ base: eur('60000'), increase: eur('1800') }, { base: { amount: '100000', currency: 'PLN' }, increase: null }, { base: { amount: '1', currency: 'CHF' }, increase: null }], 3, 'EUR', { PLN: '0.25' })).toEqual({ budget: 255000, spent: 180000, left: 75000, unconverted: 1 })
    expect(suggestionOf({ legalEntity: 'de', location: null, team: null, standing: 'below' }, [{ percent: 2 }, { percent: 1, legalEntity: 'de' }, { percent: 2, standing: 'below' }, { percent: 5, legalEntity: 'pl' }])).toBe(5)
    expect(percentOf(eur('5000'), eur('5150'))).toBe(3)
    expect(effectiveYearly({ amount: eur('20'), interval: 'hour' }, { weeklyHours: 20 })).toEqual(eur('20800.00'))
    expect(mayEdit(['m', 'c'], 'm', 'c')).toBe(true)
    expect(mayEdit(['m', 'c'], 'c', 'm')).toBe(false)
    expect(nextHolder(['m', 'c'], 'm')).toBe('c')
    expect(nextHolder(['m', 'c'], 'c')).toBeNull()
  })
})

describe('a new cycle’s currency (OPEN-294)', () => {
  it('[S92] HR is proposed the currency of their own legal entity, not the first one’s; HR without one is asked; one currency everywhere is proposed to everyone', async () => {
    const ids = { pl: crypto.randomUUID(), de: crypto.randomUUID() }
    // HR Core lists the Polish legal entity first.
    const entities = await fakeHolder('legal-entity@1', { records: [{ id: ids.pl, name: 'Acme Sp. z o.o.', currency: 'PLN', timeZone: 'Europe/Warsaw' }, { id: ids.de, name: 'Acme GmbH', currency: 'EUR', isDefault: true, timeZone: 'Europe/Berlin' }] })
    const [pl, de] = entities.refs as [string, string]
    const employees = await fakeHolder('employee@1', { records: [{ firstName: 'Hanna', lastName: 'HR', account: people.admin.id }] })
    await fakeHolder('employment@1', { records: [{ employee: employees.refs[0], legalEntity: de, startDate: '2024-01-01', exitDate: null }, { employee: employees.refs[0], legalEntity: pl, startDate: '2020-01-01', exitDate: '2023-12-31' }] })
    type Places = { own: string[]; legalEntities: { ref: string; currency: string | null }[] }
    const mine = await hr.action<Places>('bandData', {})
    expect(mine.own).toEqual([de])
    expect(mine.legalEntities.map((e) => e.currency)).toEqual(['PLN', 'EUR'])
    expect(proposedCurrency(mine.legalEntities, mine.own)).toBe('EUR')
    await hr.assignRole('hr', people.member.id)
    try {
      const theirs = await as('member').action<Places>('bandData', {})
      expect(theirs.own).toEqual([])
      expect(proposedCurrency(theirs.legalEntities, theirs.own)).toBeNull()
    } finally {
      await hr.revokeRole('hr', people.member.id)
    }
    expect(proposedCurrency([{ ref: pl, currency: 'EUR' }, { ref: de, currency: 'EUR' }], [])).toBe('EUR')
  })
})

describe('review cycles', () => {
  it('[S10] HR prepares a cycle as a draft; a launched cycle changes only its rates and effective date; only HR prepares one', async () => {
    const c = await hr.action<{ id: string; state: string }>('saveCycle', { name: 'Review A', currency: 'EUR', rates: { PLN: '0.23' }, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' })
    expect(c.state).toBe('draft')
    expect((await hr.action<{ cycles: { id: string }[] }>('cycleList', {})).cycles.map((x) => x.id)).toContain(c.id)
    expect((await as('manager').action<{ cycles: { id: string }[] }>('cycleList', {})).cycles).toEqual([])
    const scrap = await hr.action<{ id: string }>('saveCycle', { name: 'Scrap', currency: 'EUR', budgetPercent: 1, budgetBasis: 'effective', effectiveDate: '2027-04-01' })
    expect(await hr.action('deleteCycle', { cycle: scrap.id })).toEqual({ removed: scrap.id })
    expect(await status(hr.action('saveCycle', { name: 'Review A', currency: 'EUR', budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' }))).toBe(409)
    expect(await status(hr.action('saveCycle', { name: 'Review B', currency: 'EUR', rates: { EUR: '1' }, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' }))).toBe(400)
    expect(await status(as('manager').action('saveCycle', { name: 'Mine', currency: 'EUR', budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' }))).toBe(403)
    await company()
    await hr.action('launchCycle', { cycle: c.id })
    await hr.action('saveCycle', { cycle: c.id, name: 'Review A', currency: 'EUR', rates: { PLN: '0.25' }, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-05-01' })
    expect(await status(hr.action('saveCycle', { cycle: c.id, name: 'Review A', currency: 'EUR', budgetPercent: 5, budgetBasis: 'fullTime', effectiveDate: '2027-05-01' }))).toBe(409)
  })

  it('[S11] launching reads pay as HR, puts each person on their manager’s worksheet with the guidelines’ suggestion, says who takes no part and why, and tells the managers', async () => {
    const { cycle, name } = await launched()
    const s = await sheet(cycle)
    expect(rowOf(s, 'Erik Example')).toMatchObject({ state: 'proposing', holder: people.manager.id, suggestion: 3, fullTime: { amount: '60000.00' } })
    expect(rowOf(s, 'Pia Polska')).toMatchObject({ state: 'proposing', suggestion: 2 })
    // A guideline taken away while the cycle is open counts every suggestion again.
    const extra = await hr.action<{ id: string }>('saveGuideline', { cycle, percent: 1.5, standing: 'below' })
    await hr.action('deleteGuideline', { guideline: extra.id })
    expect(rowOf(await sheet(cycle), 'Erik Example').suggestion).toBe(3)
    expect(rowOf(s, 'Ben Boss')).toMatchObject({ state: 'ineligible', reason: 'noManager' })
    expect(rowOf(s, 'Cora Chief')).toMatchObject({ state: 'ineligible', reason: 'noManager' })
    expect(rowOf(s, 'Tom Hourly')).toMatchObject({ state: 'ineligible', reason: 'noHours' })
    // Pia is paid in PLN and the cycle has no rate yet: her pay is not counted.
    expect(s.budget.unconverted).toBe(1)
    const titles = (await as('manager').notifications.list()).items.map((n) => (n as { title: string }).title)
    expect(titles.some((x) => x.includes(name))).toBe(true)
  })

  it('[S74] filters let only the employments named take part; an amount budget is shared out by base pay', async () => {
    const { filtersIssue, passes, shareOf } = await import('../shared/cycles')
    const e = { relationship: 'employee', team: 't1', location: 'l1', startDate: '2024-03-01' }
    expect(passes(null, e, null)).toBe(true)
    expect(passes({ relationships: ['employee', 'intern'] }, e, null)).toBe(true)
    expect(passes({ relationships: ['intern'] }, e, null)).toBe(false)
    expect(passes({ teams: ['t2'] }, e, null)).toBe(false)
    expect(passes({ locations: ['l1'], startedBy: '2024-03-01' }, e, null)).toBe(true)
    expect(passes({ startedBy: '2024-02-29' }, e, null)).toBe(false)
    expect(passes({ unchangedSince: '2025-01-01' }, e, '2025-06-01')).toBe(false)
    expect(passes({ unchangedSince: '2025-01-01' }, e, '2024-12-01')).toBe(true)
    expect(filtersIssue({ teams: 't1' })).not.toBeNull()
    expect(filtersIssue({ startedBy: '1.1.2024' })).not.toBeNull()
    expect(filtersIssue({ other: [] })).not.toBeNull()
    expect(filtersIssue({ relationships: ['employee'], startedBy: '2024-01-01' })).toBeNull()
    expect(shareOf(1200000, 300, 1200)).toBe(300000)
    expect(shareOf(1200000, 1, 0)).toBe(0)
  })

  it('[S75] HR sets the budget as an amount and sees each manager’s share, spent and left; a start-day filter leaves later starters out', async () => {
    await company()
    const c = await hr.action<{ id: string }>('saveCycle', { name: `Review ${crypto.randomUUID().slice(0, 8)}`, currency: 'EUR', rates: { PLN: '0.25' }, budgetPercent: 0, budgetAmount: '12000', budgetBasis: 'fullTime', effectiveDate: '2027-04-01' })
    expect(await status(hr.action('saveCycle', { cycle: c.id, name: 'X', currency: 'EUR', budgetPercent: 0, budgetAmount: '-5', budgetBasis: 'fullTime', effectiveDate: '2027-04-01' }))).toBe(400)
    await hr.action('launchCycle', { cycle: c.id })
    const s = await sheet(c.id)
    expect(s.budget.budget).toBe('12000.00')
    const holders = (s as unknown as { holders: { holder: string; people: number; budget: { budget: string } }[] }).holders
    expect(holders.find((h) => h.holder === people.manager.id)).toMatchObject({ people: 3 })
    const total = holders.reduce((a, h) => a + Number(h.budget.budget), 0)
    expect(Math.abs(total - 12000)).toBeLessThan(1)
    expect(((await sheet(c.id, as('manager'))).mine as unknown as { budget: { budget: string } }).budget.budget).toBe(holders.find((h) => h.holder === people.manager.id)!.budget.budget)
    const late = await hr.action<{ id: string }>('saveCycle', { name: `Review ${crypto.randomUUID().slice(0, 8)}`, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01', filters: { startedBy: '2023-12-31' } })
    await hr.action('launchCycle', { cycle: late.id })
    expect((await sheet(late.id)).rows).toEqual([])
  })

  it('[S76] a manager decides no change for a person, which clears the proposal; HR chooses the worksheet columns for everyone; each row carries its budget impact, FTE, compa-ratio and on-target earnings', async () => {
    const core = await company()
    await hr.action('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('50000'), max: eur('70000'), validFrom: '2024-01-01' })
    const c = await hr.action<{ id: string }>('saveCycle', { name: `Review ${crypto.randomUUID().slice(0, 8)}`, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' })
    await hr.action('launchCycle', { cycle: c.id })
    type Wide = Row & { decided: boolean; noChange: boolean; impact: { amount: string } | null; fte: number | null; compaRatio: number | null; ote: { amount: string } | null; newOte: { amount: string } | null; baseShare: number | null }
    const erik = rowOf(await sheet(c.id, as('manager')), 'Erik Example') as Wide
    expect(erik).toMatchObject({ decided: false, fte: 100, compaRatio: 100, ote: { amount: '66000.00' }, baseShare: 90.9 })
    const proposed = await as('manager').action<Wide>('propose', { participant: erik.id, newBase: eur('5150') })
    expect(proposed).toMatchObject({ decided: true, noChange: false, impact: { amount: '1800.00' }, newOte: { amount: '67800.00' } })
    const none = await as('manager').action<Wide>('propose', { participant: erik.id, noChange: true })
    expect(none).toMatchObject({ decided: true, noChange: true, newBase: null, impact: null })
    const again = await as('manager').action<Wide>('propose', { participant: erik.id, oneTime: eur('500') })
    expect(again).toMatchObject({ noChange: false, decided: true })
    expect(await status(as('manager').action('saveWorksheetColumns', { cycle: c.id, hidden: ['fte'] }))).toBe(403)
    expect(await status(hr.action('saveWorksheetColumns', { cycle: c.id, hidden: 'fte' }))).toBe(400)
    await hr.action('saveWorksheetColumns', { cycle: c.id, hidden: ['fte', 'compa'] })
    expect(((await sheet(c.id, as('manager'))).cycle as unknown as { hiddenColumns: string[] }).hiddenColumns).toEqual(['fte', 'compa'])
  })

  it('[S78] a bonus round proposes one-time payments only and spends its budget on them', async () => {
    await company()
    const c = await hr.action<{ id: string }>('saveCycle', { kind: 'bonus', name: `Bonus ${crypto.randomUUID().slice(0, 8)}`, currency: 'EUR', rates: {}, budgetPercent: 5, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' })
    await hr.action('launchCycle', { cycle: c.id })
    const mine = await sheet(c.id, as('manager'))
    const erik = rowOf(mine, 'Erik Example')
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: eur('5150') }))).toBe(400)
    expect(await status(as('manager').action('propose', { participant: erik.id, newTargetBonus: eur('7000') }))).toBe(400)
    const paid = await as('manager').action<Row & { decided: boolean; impact: { amount: string } | null }>('propose', { participant: erik.id, oneTime: eur('1500') })
    expect(paid).toMatchObject({ decided: true, impact: { amount: '1500.00' } })
    expect((await sheet(c.id, as('manager'))).budget.spent).toBe('1500.00')
    expect(((await sheet(c.id)).cycle as unknown as { kind: string }).kind).toBe('bonus')
    // Once launched the kind stays.
    expect(await status(hr.action('saveCycle', { cycle: c.id, kind: 'review', name: (await hr.collection('cycles').get(c.id))!.name, currency: 'EUR', rates: {}, budgetPercent: 5, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' }))).toBe(409)
  })

  it('[S81][S82] HR sees before completing whether proposals widen a gap between women and men in a category; managers never do', async () => {
    const { cycleGaps } = await import('../shared/gap')
    const r = (sex: 'female' | 'male', category: string, before: number, after: number) => ({ sex, category, before, after })
    expect(cycleGaps([r('female', 'A', 4000, 4000), r('female', 'A', 5000, 5000), r('male', 'A', 5000, 5500), r('male', 'A', 6000, 6600), r('female', 'B', 5000, 5500), r('male', 'B', 5000, 5000)], 2)).toEqual([
      // A: 18.2 % before, 25.6 % after the men's raises; B shows no figure with one of each.
      { category: 'A', women: 2, men: 2, before: 18.2, after: 25.6, widens: true },
      { category: 'B', women: 1, men: 1, before: null, after: null, widens: false },
    ])
    const { core, cycle } = await launched()
    await fakeHolder('personal-details@1', { records: core.employees.refs.map((employee, i) => ({ employee, gender: i % 2 ? 'female' : 'male' })) })
    expect(await status(as('manager').action('cycleGapCheck', { cycle }))).toBe(403)
    const check = await hr.action<{ categories: { currency: string | null; before: number | null }[] }>('cycleGapCheck', { cycle })
    // Pia is paid in PLN: her category is compared on its own in PLN; five or fewer of each sex show no figure.
    expect(check.categories.map((c) => c.currency).sort()).toEqual(['EUR', 'PLN'])
    expect(check.categories.every((c) => c.before === null)).toBe(true)
  })

  it('[S73] the worksheet shows where a proposal puts the person in their band', async () => {
    const core = await company()
    await hr.action('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('50000'), max: eur('70000'), validFrom: '2024-01-01' })
    const c = await hr.action<{ id: string }>('saveCycle', { name: `Review ${crypto.randomUUID().slice(0, 8)}`, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01' })
    await hr.action('launchCycle', { cycle: c.id })
    const erik = rowOf(await sheet(c.id, as('manager')), 'Erik Example')
    expect(erik).toMatchObject({ position: 50 })
    const after = await as('manager').action<Row & { newPosition: number | null }>('propose', { participant: erik.id, newBase: eur('5150') })
    expect(after.newPosition).toBe(59)
  })

  it('[S12] a manager proposes for the people below them within the budget, sees no one else and changes no row above their place; a colleague of nobody reads nothing', async () => {
    const { cycle } = await launched()
    const mine = await sheet(cycle, as('manager'))
    expect(mine.manages).toBe(false)
    expect(mine.rows.map((r) => r.name).sort()).toEqual(['Ada Analyst', 'Erik Example', 'Pia Polska'])
    expect(mine.mine.count).toBe(3)
    const erik = rowOf(mine, 'Erik Example')
    const after = await as('manager').action<Row>('propose', { participant: erik.id, newBase: eur('5150'), newTargetBonus: eur('7000') })
    expect(after.raisePercent).toBe(3)
    const spent = await sheet(cycle, as('manager'))
    expect(spent.budget.spent).toBe('1800.00')
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: eur('4000') }))).toBe(400)
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: { amount: '5150', currency: 'PLN' } }))).toBe(400)
    expect(await status(as('employee').action('worksheet', { cycle }))).toBe(404)
    expect(await status(as('employee').action('propose', { participant: erik.id, newBase: eur('9000') }))).toBe(404)
  })

  it('[S13] submitting hands the rows to the next manager up, who may change them, and from the top to HR; the one who submitted only reads them', async () => {
    const { cycle } = await launched()
    const erik = rowOf(await sheet(cycle, as('manager')), 'Erik Example')
    // Every row needs a decision first: a proposal or no change.
    expect(await status(as('manager').action('submitWorksheet', { cycle }))).toBe(409)
    for (const r of (await sheet(cycle, as('manager'))).rows.filter((x) => x.holder === people.manager.id)) await as('manager').action('propose', { participant: r.id, noChange: true })
    await as('manager').action('submitWorksheet', { cycle })
    expect(rowOf(await sheet(cycle, as('manager')), 'Erik Example')).toMatchObject({ holder: people.colleague.id, editable: false })
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: eur('5200') }))).toBe(403)
    const top = await sheet(cycle, as('colleague'))
    expect(top.rows.map((r) => r.name).sort()).toEqual(['Ada Analyst', 'Erik Example', 'Mara Manager', 'Pia Polska'])
    await as('colleague').action('propose', { participant: erik.id, newBase: eur('5250') })
    await as('colleague').action('propose', { participant: rowOf(top, 'Mara Manager').id, noChange: true })
    await as('colleague').action('submitWorksheet', { cycle })
    expect(rowOf(await sheet(cycle), 'Erik Example')).toMatchObject({ state: 'submitted', holder: null })
    expect(await status(as('manager').action('submitWorksheet', { cycle }))).toBe(409)
  })

  it('[S14][S32] closing sends what is left to HR and takes the pay away from the managers; completing locks it; writing back calls HR Core once per change with a key, and again writes nothing twice', async () => {
    const { core, cycle } = await launched()
    const erik = rowOf(await sheet(cycle), 'Erik Example')
    await hr.action('propose', { participant: erik.id, newBase: eur('5300'), newJob: core.jobs[1], newTargetBonus: eur('7000'), oneTime: eur('1000') })
    expect(await status(as('manager').action('closeCycle', { cycle }))).toBe(403)
    await hr.action('closeCycle', { cycle })
    expect(rowOf(await sheet(cycle), 'Ada Analyst').state).toBe('submitted')
    expect(await status(as('manager').action('worksheet', { cycle }))).toBe(403)
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: eur('5400') }))).toBe(404)
    // HR still adjusts what reached it until the cycle is completed.
    await hr.action('propose', { participant: erik.id, newBase: eur('5300') })
    expect(await status(hr.action('writeBack', { cycle }))).toBe(409)
    // Four eyes: every proposal is HR's own, so without a sign-off a second person in HR completes the cycle.
    expect((await sheet(cycle) as unknown as { soleProposer: boolean }).soleProposer).toBe(true)
    expect(await status(hr.action('completeCycle', { cycle }))).toBe(403)
    await hr.assignRole('hr', people.member.id)
    try {
      await as('member').action('completeCycle', { cycle })
    } finally {
      await hr.revokeRole('hr', people.member.id)
    }
    expect(await status(hr.action('propose', { participant: erik.id, newBase: eur('5400') }))).toBe(409)
    expect((await sheet(cycle)).cycle.state).toBe('completed')
    const first = await hr.action<{ written: number; problems: number }>('writeBack', { cycle })
    expect(first).toEqual({ written: 1, problems: 0 })
    expect(rowOf(await sheet(cycle), 'Erik Example').written).toMatchObject({ job: expect.any(String), base: expect.any(String), target: expect.any(String), oneTime: expect.any(String) })
    const again = await hr.action<{ written: number }>('writeBack', { cycle })
    expect(again.written).toBe(0)
  })

  it('[S91] closing takes back the managers’ notice that their worksheet is open; completing leaves none', async () => {
    const { cycle, name } = await launched()
    const unread = async () => (await as('manager').notifications.list({ unread: true, limit: 100 })).items.filter((n) => (n as { title: string }).title.includes(name))
    expect(await unread()).toHaveLength(1)
    await hr.action('closeCycle', { cycle })
    expect(await unread()).toEqual([])
    await hr.action('completeCycle', { cycle })
    expect((await sheet(cycle)).cycle.state).toBe('completed')
    expect(await unread()).toEqual([])
  })

  it('[S15] a sign-off in the Approvals app holds the cycle until approved', async () => {
    const { cycle } = await launched({ signOff: true })
    await hr.action('closeCycle', { cycle })
    // A record with a fixed id gets the same ref in both holders; the first only tells the ref and goes away again.
    const asked = { id: crypto.randomUUID(), subject: people.admin.id, kind: 'compensation-cycle', title: 'Review' }
    const first = await fakeHolder('approval@1', { records: [asked] })
    const ref = first.refs[0]!
    await first.remove()
    const approvals = await fakeHolder('approval@1', { records: [asked], answers: { request: { result: { id: ref, state: 'pending' } } } })
    await hr.action('completeCycle', { cycle })
    await hr.triggers.settle()
    expect((await approvals.calls()).filter((x) => x.action === 'request').length).toBeGreaterThan(0)
    expect((await sheet(cycle)).cycle.state).toBe('inApproval')
    await approvals.remove()
  })

  it('[S15] without the Approvals app a cycle that needs a sign-off completes at once', async () => {
    const other = await launched({ signOff: true })
    await hr.action('closeCycle', { cycle: other.cycle })
    await hr.action('completeCycle', { cycle: other.cycle })
    await hr.triggers.settle()
    expect((await sheet(other.cycle)).cycle.state).toBe('completed')
  })

  it('[S16] a cycle viewer reads every row and the budget and changes nothing; taken off the cycle, they read nothing', async () => {
    const { cycle } = await launched({ viewers: [people.member.id] })
    const seen = await sheet(cycle, as('member'))
    expect(seen).toMatchObject({ manages: false, views: true })
    expect(seen.rows.map((r) => r.name)).toContain('Ben Boss')
    const erik = rowOf(seen, 'Erik Example')
    expect(erik.editable).toBe(false)
    expect(await status(as('member').action('propose', { participant: erik.id, newBase: eur('9000') }))).toBe(403)
    await hr.action('saveCycle', { cycle, name: (await hr.collection('cycles').get(cycle))!.name, currency: 'EUR', rates: {}, budgetPercent: 3, budgetBasis: 'fullTime', effectiveDate: '2027-04-01', viewers: [] })
    expect(await status(as('member').action('worksheet', { cycle }))).toBe(404)
  })

  it('[S17] HR imports ratings by personnel number or name; a guideline naming a rating adds its percent; lines matching nobody come back', async () => {
    const { cycle } = await launched()
    await hr.action('saveGuideline', { cycle, percent: 1, rating: 'exceeds' })
    const res = await hr.action<{ rated: number; unmatched: string[] }>('importRatings', { cycle, text: 'Personnel number;Rating\n1002;Exceeds\nAda Analyst , Meets\n9999;Exceeds' })
    expect(res).toEqual({ rated: 2, unmatched: ['Personnel number', '9999'] })
    const s = await sheet(cycle)
    expect(rowOf(s, 'Erik Example')).toMatchObject({ rating: 'Exceeds', suggestion: 4 })
    expect(rowOf(s, 'Ada Analyst')).toMatchObject({ rating: 'Meets', suggestion: 3 })
    expect(await status(as('manager').action('importRatings', { cycle, text: '1002;Meets' }))).toBe(403)
  })
})

type Change = { id: string; state: string; raisePercent: number | null; mayWrite: boolean; problem: string | null }
const employmentOf = async (name: string) => (await hr.action<{ people: { employment: string; name: string; payVisible: boolean }[] }>('changeCandidates', {})).people.find((p) => p.name === name)!.employment

describe('pay changes outside a cycle (C8)', () => {
  it('[S18] a manager asks for a raise of a person below them; without the Approvals app it waits for a second person, HR writes it to HR Core once; others and lower pay are refused', async () => {
    await company()
    const erik = await employmentOf('Erik Example')
    const mine = await as('manager').action<{ people: { name: string }[] }>('changeCandidates', {})
    expect(mine.people.map((p) => p.name).sort()).toEqual(['Ada Analyst', 'Erik Example', 'Pia Polska', 'Tom Hourly'])
    expect(await status(as('employee').action('requestChange', { employment: await employmentOf('Ada Analyst'), newBase: eur('4200'), effectiveDate: '2027-03-01' }))).toBe(403)
    expect(await status(as('manager').action('requestChange', { employment: erik, newBase: eur('4000'), effectiveDate: '2027-03-01' }))).toBe(400)
    expect(await status(as('manager').action('requestChange', { employment: erik, effectiveDate: '2027-03-01' }))).toBe(400)
    const asked = await as('manager').action<Change>('requestChange', { employment: erik, newBase: eur('5200'), oneTime: eur('500'), effectiveDate: '2027-03-01', note: 'Took over the on-call rota' })
    expect(asked).toMatchObject({ state: 'inApproval', raisePercent: 4 })
    await hr.triggers.settle()
    const listed = (await hr.action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === asked.id)!
    expect(listed).toMatchObject({ state: 'toCheck', mayWrite: true })
    expect(await status(as('manager').action('writeChange', { change: asked.id }))).toBe(403)
    expect(await hr.action<Change>('writeChange', { change: asked.id })).toMatchObject({ state: 'written', problem: null })
    expect(await status(hr.action('writeChange', { change: asked.id }))).toBe(409)
    expect((await as('manager').action<{ changes: Change[] }>('changeList', {})).changes.map((c) => c.id)).toContain(asked.id)
    expect((await as('colleague').action<{ changes: Change[] }>('changeList', {})).changes.map((c) => c.id)).not.toContain(asked.id)
  })

  it('[S19] with the Approvals app the change waits; approved it can be written, rejected not; whoever asked withdraws an open one', async () => {
    await company()
    const asked = { id: crypto.randomUUID(), subject: people.admin.id, kind: 'compensation-change', title: 'Change' }
    const first = await fakeHolder('approval@1', { records: [asked] })
    const ref = first.refs[0]!
    const approvals = await fakeHolder('approval@1', { records: [asked], answers: { request: { result: { id: ref, state: 'pending' } }, withdraw: { result: { id: ref, state: 'withdrawn' } } } })
    expect(approvals.refs[0]).toBe(ref)
    const erik = await employmentOf('Erik Example')
    const one = await as('manager').action<Change>('requestChange', { employment: erik, newBase: eur('5100'), effectiveDate: '2027-03-01' })
    await hr.triggers.settle()
    expect((await hr.action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === one.id)).toMatchObject({ state: 'inApproval', mayWrite: false })
    expect(await status(hr.action('writeChange', { change: one.id }))).toBe(409)
    await approvals.raise('rejected', ref)
    await hr.triggers.settle()
    expect((await hr.action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === one.id)?.state).toBe('rejected')
    const two = await as('manager').action<Change>('requestChange', { employment: erik, newBase: eur('5150'), effectiveDate: '2027-04-01' })
    await hr.triggers.settle()
    expect(await as('manager').action<Change>('withdrawChange', { change: two.id })).toMatchObject({ state: 'withdrawn' })
    await approvals.remove()
  })

  it('[S30] without the Approvals app HR’s own change waits for a second person in HR: whoever asked cannot write it, another HR person can', async () => {
    await company()
    const erik = await employmentOf('Erik Example')
    const asked = await hr.action<Change>('requestChange', { employment: erik, newBase: eur('5300'), effectiveDate: '2027-05-01' })
    await hr.triggers.settle()
    expect((await hr.action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === asked.id)).toMatchObject({ state: 'toCheck', mayWrite: false })
    expect(await status(hr.action('writeChange', { change: asked.id }))).toBe(403)
    await hr.assignRole('hr', people.member.id)
    try {
      expect((await as('member').action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === asked.id)).toMatchObject({ mayWrite: true })
      expect(await as('member').action<Change>('writeChange', { change: asked.id })).toMatchObject({ state: 'written', problem: null })
    } finally {
      await hr.revokeRole('hr', people.member.id)
    }
  })

  it('[S31] with the Approvals app an approved change of HR’s own is still written by a second person in HR, never by whoever asked', async () => {
    await company()
    const asked0 = { id: crypto.randomUUID(), subject: people.admin.id, kind: 'compensation-change', title: 'Change' }
    const first = await fakeHolder('approval@1', { records: [asked0] })
    const ref = first.refs[0]!
    const approvals = await fakeHolder('approval@1', { records: [asked0], answers: { request: { result: { id: ref, state: 'pending' } } } })
    const erik = await employmentOf('Erik Example')
    const asked = await hr.action<Change>('requestChange', { employment: erik, newBase: eur('5400'), effectiveDate: '2027-06-01' })
    await hr.triggers.settle()
    await approvals.raise('approved', ref)
    await hr.triggers.settle()
    expect((await hr.action<{ changes: Change[] }>('changeList', {})).changes.find((c) => c.id === asked.id)).toMatchObject({ state: 'approved', mayWrite: false })
    expect(await status(hr.action('writeChange', { change: asked.id }))).toBe(403)
    await hr.assignRole('hr', people.member.id)
    try {
      expect(await as('member').action<Change>('writeChange', { change: asked.id })).toMatchObject({ state: 'written' })
    } finally {
      await hr.revokeRole('hr', people.member.id)
      await approvals.remove()
    }
  })
})

describe('a person HR Core erases (OPEN-295)', () => {
  it('[S90] their rows in cycles and their pay changes are gone for good, deleted ones too; the cycle and the others’ rows stay', async () => {
    const { core, cycle } = await launched()
    const erik = core.employees.refs[2]!
    await as('manager').action('requestChange', { employment: await employmentOf('Erik Example'), newBase: eur('5200'), effectiveDate: '2027-03-01' })
    const held = async () => {
      const where = { employee: erik }
      const lists = await Promise.all([hr.collection('participants').list({ where, limit: 10 }), hr.collection('participants').list({ where, deleted: true, limit: 10 }), hr.collection('changes').list({ where, limit: 10 }), hr.collection('changes').list({ where, deleted: true, limit: 10 })])
      return lists.flat()
    }
    expect(await held()).toHaveLength(2)
    await core.employees.raise('erased', erik)
    await hr.triggers.settle()
    expect(await held()).toEqual([])
    const s = await sheet(cycle)
    expect(s.rows.map((r) => r.name)).not.toContain('Erik Example')
    expect(rowOf(s, 'Ada Analyst')).toMatchObject({ state: 'proposing' })
  })
})

describe('reward letters', () => {
  it('[S20] once a cycle is completed HR makes a letter for each approved change in the person’s language and files it into HR Core’s personnel file; before, and for others, nothing', async () => {
    const { core, cycle } = await launched()
    const erik = rowOf(await sheet(cycle), 'Erik Example')
    // Erik's manager proposes and HR completes: four eyes.
    await as('manager').action('propose', { participant: erik.id, newBase: eur('5300'), oneTime: eur('1000') })
    expect(await status(hr.action('makeLetters', { cycle }))).toBe(409)
    await hr.action('closeCycle', { cycle })
    await hr.action('completeCycle', { cycle })
    expect(await status(as('manager').action('makeLetters', { cycle }))).toBe(403)
    expect(await hr.action('makeLetters', { cycle })).toMatchObject({ made: 1, pending: 0, hint: null })
    await hr.triggers.settle()
    const made = await sheet(cycle)
    expect(rowOf(made, 'Erik Example').letter).toBe('ready')
    expect(rowOf(made, 'Ada Analyst').letter).toBeNull()
    expect(await hr.action('fileLetters', { cycle })).toMatchObject({ filed: 1, refused: 0 })
    expect(JSON.stringify((await core.employees.calls()).filter((x) => x.action === 'file'))).toContain('"category":"correspondence"')
    expect(rowOf(await sheet(cycle), 'Erik Example').letter).toBe('filed')
  })

  it('[S86] once letters are made, exactly the managers who read the person’s pay in HR Core read the row and its letter, read only; when HR Core says nobody, nobody', async () => {
    const { core, cycle } = await launched()
    const erik = rowOf(await sheet(cycle), 'Erik Example')
    await as('manager').action('propose', { participant: erik.id, newBase: eur('5300') })
    await hr.action('closeCycle', { cycle })
    await hr.action('completeCycle', { cycle })
    // Completed, before any letter: the supervisor reads no row.
    expect(await status(sheet(cycle, as('manager')))).toBe(403)
    await hr.action('makeLetters', { cycle })
    await hr.triggers.settle()
    const mara = await sheet(cycle, as('manager'))
    expect(mara.rows.map((r) => r.name)).toEqual(['Erik Example'])
    expect(rowOf(mara, 'Erik Example')).toMatchObject({ editable: false, letterFile: expect.anything() })
    expect(await status(as('manager').action('propose', { participant: erik.id, newBase: eur('9000') }))).toBeGreaterThanOrEqual(403)
    // Cora is above Mara, but her company lets only the line manager read pay.
    expect(await status(sheet(cycle, as('colleague')))).toBe(403)
    await core.payManagers([])
    await hr.triggers.fire('letterReadersNightly')
    await hr.triggers.settle()
    expect(await status(sheet(cycle, as('manager')))).toBe(403)
  })

  it('[S20] a letter says what changes from which day in the reader’s words and numbers, and nothing else', () => {
    const row = { name: 'Erik Example', base: eur('5000'), interval: 'month', newBase: eur('5300'), newJobName: 'Senior Software Engineer', newTargetBonus: null, oneTime: eur('1000'), effectiveDate: '2027-04-01' }
    const de = letterHtml(row, 'Gehaltsrunde 2027', 'Acme GmbH', 'de', '2027-03-15')
    expect(de).toContain('Ihre Vergütung ab 1. April 2027')
    expect(de).toContain('Acme GmbH<br>15. März 2027')
    expect(letterHtml(row, 'Review 2027', 'Acme Sp. z o.o.', 'pl', '2027-03-15')).toContain('15 marca 2027')
    expect(de).toContain('5.300,00')
    expect(de).toContain('6 %')
    expect(de).toContain('Senior Software Engineer')
    expect(letterHtml({ ...row, name: '<b>x</b>' }, 'R', 'A', 'en', '2027-03-15')).toContain('&lt;b&gt;x&lt;/b&gt;')
  })

  it('[S77] a letter and a template also give the rating, the currency and on-target earnings before and after with the fixed and variable share', async () => {
    const { letterValues } = await import('../shared/letter-values')
    const row = { name: 'Erik Example', base: eur('5000'), interval: 'month', paymentsPerYear: 12, newBase: eur('5500'), newJobName: null, newTargetBonus: eur('8000'), targetBonus: eur('6000'), targetRecurrence: 'yearly', oneTime: null, effectiveDate: '2027-04-01', rating: 'Übertrifft' }
    const de = letterHtml(row, 'Gehaltsrunde 2027', 'Acme GmbH', 'de', '2027-03-15')
    expect(de).toContain('Ihre Leistungsbewertung in dieser Runde: Übertrifft.')
    // 5,500 × 12 + 8,000 = 74,000: 89.2 % fixed, 10.8 % variable.
    expect(de).toContain('74.000,00')
    expect(de).toContain('89,2 %')
    expect(de).toContain('10,8 %')
    const values = letterValues({ person: 'Erik', employer: 'Acme', cycle: 'R', made: '2027-03-15', ...row }, 'en', (i) => `a ${i}`)
    expect(values).toMatchObject({ rating: 'Übertrifft', 'pay.currency': 'EUR', 'ote.before': '€66,000.00', 'ote.after': '€74,000.00', 'split.base': '89.2\u00a0%', 'split.bonus': '10.8\u00a0%' })
    // Without a target bonus there are no on-target earnings to tell.
    expect(letterHtml({ ...row, targetBonus: null, newTargetBonus: null }, 'R', 'A', 'en', '2027-03-15')).not.toContain('on-target')
  })
})

type Options = { available: boolean; templates: { id: string; keys: string[]; unknown: string[] }[]; settings: { gone: boolean }[]; entities: { ref: string; name: string }[] }
type Made = { made: number; pending: number; hint: string | null }
type PreviewAnswer = { state: string; missing: string[]; unknown: string[]; link: string | null }

const TEMPLATE = { id: crypto.randomUUID(), title: 'Briefbogen Acme', order: 'sequential', roles: ['Employee'], values: [{ key: 'person.name', required: true }, { key: 'pay.after', required: true }, { key: 'job.new', required: true }, { key: 'custom.costCentre', required: false }] }
const RECEIPT = crypto.randomUUID()

describe('reward letters from a template', () => {
  // One completed cycle with Erik's raise for every step; the steps run in order on it.
  let w: { cycle: string; erik: { id: string }; entity: string; employees: Awaited<ReturnType<typeof fakeHolder>> }
  beforeAll(async () => {
    const { core, cycle } = await launched()
    const erik = rowOf(await sheet(cycle), 'Erik Example')
    await as('manager').action('propose', { participant: erik.id, newBase: eur('5300'), oneTime: eur('1000') })
    await hr.action('closeCycle', { cycle })
    await hr.action('completeCycle', { cycle })
    await hr.action('makeLetters', { cycle })
    await hr.triggers.settle()
    const entity = (await hr.action<Options>('letterTemplateOptions', {})).entities.find((e) => e.name === 'Acme GmbH')!.ref
    w = { cycle, erik, entity, employees: core.employees }
    kept.add(cycle)
  })

  /** The template app, answering Erik's current letter PDF as its filled one: a grant is for one version of the file. */
  async function templateApp(signed = false) {
    const grant = await hr.files.grant({ collection: 'participants', id: w.erik.id, field: 'letter' })
    const app = await fakeHolder('signature-request@1', {
      records: [{ id: RECEIPT, title: 'Receipt', ...(signed ? { signed: grant } : {}) }],
      answers: { templates: { result: { templates: [TEMPLATE] } }, preview: { result: { preview: crypto.randomUUID(), status: 'ready', file: grant } }, request: { result: { id: RECEIPT } } },
    })
    return { app, request: app.refs[0]! }
  }
  const filedCalls = async () => (await w.employees.calls()).filter((x) => x.action === 'file')

  it('[S39] without a template, or without a template app, the base letter is used', async () => {
    expect(rowOf(await sheet(w.cycle), 'Erik Example')).toMatchObject({ letter: 'ready', letterFrom: 'base' })
    expect((await hr.action<Options>('letterTemplateOptions', {})).available).toBe(false)
    expect(await status(hr.action('saveLetterTemplate', { legalEntity: 'nowhere', language: 'any', category: 'correspondence' }))).toBe(400)
    expect(await status(as('manager').action('letterTemplateOptions', {}))).toBe(403)
  })

  it('[S40] with a template the letter comes from it, filled in the person’s language, and is filed in the chosen category', async () => {
    const { app } = await templateApp()
    await hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'payroll' })
    expect(await hr.action<Made>('makeLetters', { cycle: w.cycle })).toMatchObject({ made: 1, pending: 0, hint: null })
    expect(rowOf(await sheet(w.cycle), 'Erik Example')).toMatchObject({ letter: 'ready', letterFrom: 'template' })
    const asked = (await app.calls()).filter((x) => x.action === 'preview').at(-1)!
    // Erik reads Polish: amounts and days in his format.
    expect(JSON.stringify(asked.input)).toContain('5300,00')
    expect(JSON.stringify(asked.input)).toContain('"person.name":"Erik Example"')
    expect(await hr.action('fileLetters', { cycle: w.cycle })).toMatchObject({ filed: 1 })
    expect(JSON.stringify((await filedCalls()).at(-1))).toContain('"category":"payroll"')
  })

  it('[S41] the preview shows a needed value the letter leaves empty and keys that are not Compensation’s', async () => {
    await templateApp()
    await hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'payroll' })
    const preview = await hr.action<PreviewAnswer>('previewLetter', { cycle: w.cycle })
    expect(preview).toMatchObject({ state: 'ready', missing: ['job.new'], unknown: ['custom.costCentre'] })
    expect(preview.link).toBeTruthy()
  })

  it('[S42] a template removed after it was chosen falls back to the base letter and tells HR', async () => {
    await templateApp()
    await hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'payroll' })
    await fakeHolder('signature-request@1', { records: [], answers: { templates: { result: { templates: [] } } } })
    expect(await hr.action<Made>('makeLetters', { cycle: w.cycle })).toMatchObject({ made: 1, hint: 'templateGone' })
    await hr.triggers.settle()
    expect((await sheet(w.cycle)).cycle).toMatchObject({ letterHint: 'templateGone' })
    expect((await hr.action<Options>('letterTemplateOptions', {})).settings.some((x) => x.gone)).toBe(true)
    expect(await status(hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'correspondence' }))).toBe(400)
  })

  it('[S43] the person is asked to sign the letter for receipt; until signed it is not filed', async () => {
    await templateApp()
    await hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'correspondence', signForReceipt: true })
    await hr.action('makeLetters', { cycle: w.cycle })
    const { app } = await templateApp()
    expect(await hr.action('sendForReceipt', { cycle: w.cycle })).toMatchObject({ sent: 1 })
    expect(JSON.stringify((await app.calls()).find((x) => x.action === 'request')!.input)).toContain(people.employee.id)
    expect(rowOf(await sheet(w.cycle), 'Erik Example').letter).toBe('sent')
    expect(await hr.action('fileLetters', { cycle: w.cycle })).toMatchObject({ filed: 0, waiting: 1 })
  })

  it('[S43] once signed for receipt the signed copy goes into the personnel file', async () => {
    await templateApp()
    await hr.action('saveLetterTemplate', { legalEntity: w.entity, language: 'any', template: TEMPLATE.id, category: 'correspondence', signForReceipt: true })
    await hr.action('makeLetters', { cycle: w.cycle })
    await hr.action('sendForReceipt', { cycle: w.cycle })
    const { app, request } = await templateApp(true)
    await app.raise('completed', request)
    await hr.triggers.settle()
    expect(rowOf(await sheet(w.cycle), 'Erik Example').letter).toBe('signed')
    const before = (await filedCalls()).length
    expect(await hr.action('fileLetters', { cycle: w.cycle })).toMatchObject({ filed: 1 })
    expect(rowOf(await sheet(w.cycle), 'Erik Example').letter).toBe('filed')
    expect((await filedCalls()).length).toBe(before + 1)
    await app.remove()
  })
})
