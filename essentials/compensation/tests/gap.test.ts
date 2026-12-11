import { describe, expect, it } from 'vitest'
import { categoriesOf, flagged, gapOf, indicatorsOf, type GapMember } from '../shared/gap'

const p = (sex: GapMember['sex'], base: number, extra: number, category: string | null = 'A'): GapMember => ({ sex, base, extra, category })

describe('gap report indicators', () => {
  it('[S44] computes the mean and median gaps, the components gaps and shares, the quartiles and the gap per category; small groups stay hidden', () => {
    const staff = [
      p('female', 4000, 0), p('female', 5000, 500), p('female', 6000, 0), p('female', 5000, 500, 'B'), p('female', 5000, 0, 'B'),
      p('male', 5000, 1000), p('male', 6000, 0), p('male', 7000, 1000), p('male', 6000, 0, 'B'), p('male', 6000, 1000, 'B'),
      p('diverse', 9000, 0), p(null, 1000, 0),
    ]
    const ind = indicatorsOf(staff, 2)
    expect(ind).toMatchObject({ women: 5, men: 5 })
    // Women 5000 + 200 on average, men 6000 + 600: (6600 − 5200) / 6600.
    expect(ind.meanGap).toBe(21.2)
    expect(ind.medianGap).toBe(8.3)
    // CE2: with the same full-time week the hourly basis gives the same gaps.
    expect(ind).toMatchObject({ meanGapHourly: 21.2, medianGapHourly: 8.3 })
    // The same yearly pay where men's full-time week is 35 hours and women's 40: men earn 12.5 % more per hour.
    const byHour = indicatorsOf([p('female', 5000, 0), { ...p('male', 5000, 0), hours: 35 * 52 }], 1)
    expect(byHour).toMatchObject({ meanGap: 0, meanGapHourly: 12.5, medianGapHourly: 12.5 })
    expect(ind.meanGapExtra).toBe(50)
    expect(ind).toMatchObject({ extraShareWomen: 40, extraShareMen: 60 })
    expect(ind.quartiles).toHaveLength(4)
    expect(ind.quartiles![0]).toEqual({ women: 100, men: 0 })
    const cats = categoriesOf(staff, 2)
    expect(cats.map((c) => c.category)).toEqual(['A', 'B'])
    expect(cats[0]).toMatchObject({ women: 3, men: 3, gapBase: 16.7, hidden: false })
    expect(cats[1]).toMatchObject({ women: 2, men: 2, gapBase: 16.7 })
    expect(categoriesOf(staff, 3)[1]).toMatchObject({ hidden: true, women: 0, gapBase: null })
    expect(indicatorsOf(staff, 6)).toMatchObject({ meanGap: null, quartiles: null, extraShareWomen: null })
    expect(flagged(cats, 5).map((c) => c.category)).toEqual(['A', 'B'])
    expect(flagged([{ category: 'C', women: 5, men: 5, gapBase: 4.9, gapExtra: -2, hidden: false }], 5)).toEqual([])
    expect(gapOf([100], [0], (x) => x[0]!, 1)).toBeNull()
  })
})

describe('pay of a year beyond base pay', () => {
  it('[S44] counts recurring components in force for a year and one-time payments of the year, never a target bonus or another currency', async () => {
    const { extraOfYear } = await import('../shared/gap')
    const eur = (amount: string) => ({ amount, currency: 'EUR' })
    const list = [
      { kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: '2025-01-01' },
      { kind: 'bonus', amount: eur('1000'), recurrence: 'once', validFrom: '2026-06-30' },
      { kind: 'bonus', amount: eur('999'), recurrence: 'once', validFrom: '2025-06-30' },
      { kind: 'target-bonus', amount: eur('5000'), recurrence: 'yearly', validFrom: '2025-01-01' },
      { kind: 'allowance', amount: { amount: '50', currency: 'PLN' }, recurrence: 'monthly', validFrom: '2025-01-01' },
      { kind: 'commission', amount: eur('300'), recurrence: 'quarterly', validFrom: '2025-01-01', validTo: '2026-03-31' },
    ]
    expect(extraOfYear(list, 2026, '2026-12-31', 'EUR')).toBe(220000)
  })
})

type Report = { id: string; state: string; people: number; left: number; min: number; indicators: { meanGap: number | null; women: number; men: number }; categories: { category: string; gapBase: number | null; hidden: boolean }[]; shared?: boolean; submittedOn?: string }
type Finding = { id: string; report: string; category: string; state: string; assessmentDue?: string | null }
type Question = { id: string; report: string; asker: string; question: string; asRepresentative: boolean; answer?: string | null; answeredOn?: string | null }
type GapData = { hr: boolean; reports: Report[]; findings: Finding[]; questions: Question[]; entities: { ref: string; duty: { applies: string } | null }[] }

describe('gender pay gap report', () => {
  const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
  const pln = (amount: string) => ({ amount, currency: 'PLN' })

  async function polishStaff() {
    const { hr, hrCore } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (a: string) => ({ amount: pln(a), interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const women = ['8000', '9000', '10000', '9000', '9000']
    const men = ['10000', '10000', '11000', '10000', '9000']
    const staff = [...women, ...men].map((a, i) => ({ first: `P${i}`, last: 'Gap', job: 0, entity: 1, pay: monthly(a), hours: full }))
    staff.push({ first: 'Other', last: 'Currency', job: 0, entity: 1, pay: { amount: { amount: '2000', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, hours: full })
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i < 5 ? 'female' : i < 10 ? 'male' : 'female' })) })
    return { hr, core }
  }

  it('[S45] HR computes the indicators for a legal entity and year from pay and gender read as HR, and keeps only figures', async () => {
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2026 })
    // Women 9000 a month on average, men 10000: 10 %. The EUR salary is not counted.
    expect(report).toMatchObject({ state: 'draft', people: 10, left: 1, min: 5, indicators: { women: 5, men: 5, meanGap: 10, meanGapHourly: 10 } })
    expect(report.categories).toEqual([expect.objectContaining({ category: 'grade:G6', gapBase: 10, hidden: false })])
    expect(JSON.stringify(report)).not.toContain('female')
    expect(await status(hr.action('runGapReport', { legalEntity: core.entities[1], year: 2099 }))).toBe(400)
    expect(await status(as('member').action('runGapReport', { legalEntity: core.entities[1], year: 2026 }))).toBe(403)
    const again = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2026 })
    expect(again.id).toBe(report.id)
  })

  it('[S46] confirmed, a category with a gap of 5 % or more must be justified or remedied; sent to the authority it gets the six-month clock; shared, every member reads the report', async () => {
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2025 })
    expect(await status(hr.action('saveGapReport', { report: report.id, shared: true }))).toBe(409)
    await hr.action('confirmGapReport', { report: report.id, consultedWith: 'Rada pracowników' })
    expect(await status(hr.action('runGapReport', { legalEntity: core.entities[1], year: 2025 }))).toBe(409)
    expect(await status(hr.action('confirmGapReport', { report: report.id }))).toBe(409)
    await hr.action('saveGapReport', { report: report.id, submittedOn: '2026-06-01' })
    const data = await hr.action<GapData>('gapData', {})
    const finding = data.findings.find((g) => g.report === report.id)!
    expect(finding).toMatchObject({ category: 'grade:G6', state: 'open', assessmentDue: '2026-12-01' })
    expect((await as('member').action<GapData>('gapData', {})).reports.map((r) => r.id)).not.toContain(report.id)
    await hr.action('saveGapReport', { report: report.id, shared: true })
    expect((await as('member').action<GapData>('gapData', {})).reports.map((r) => r.id)).toContain(report.id)
  })

  it('[S47] a gap is justified only with a reason and remedied only with a remedy and a day; the joint assessment is recorded; only HR', async () => {
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2024 })
    await hr.action('confirmGapReport', { report: report.id })
    const finding = (await hr.action<GapData>('gapData', {})).findings.find((g) => g.report === report.id)!
    expect(await status(hr.action('saveGapFinding', { finding: finding.id, state: 'justified' }))).toBe(400)
    expect(await status(hr.action('saveGapFinding', { finding: finding.id, state: 'remedied', remedy: 'Raise in April' }))).toBe(400)
    expect(await status(as('member').action('saveGapFinding', { finding: finding.id, state: 'open' }))).toBe(403)
    const done = await hr.action<Finding & { reasons: string }>('saveGapFinding', { finding: finding.id, state: 'remedied', remedy: 'Raise in April', remedyBy: '2025-04-01', assessmentOn: '2025-03-01', representatives: 'Rada pracowników', reasons: 'Starting pay set before the bands' })
    expect(done).toMatchObject({ state: 'remedied', reasons: 'Starting pay set before the bands' })
  })

  it('[S63][S64] a worker or representative asks HR about a shared report, including the reasons for a difference; only they and HR read it, HR answers once', async () => {
    const { hr, core } = await polishStaff()
    const { as, people } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2023 })
    // Members read no draft and no report HR did not share.
    expect(await status(as('member').action('askGapQuestion', { report: report.id, question: 'Why?' }))).toBe(404)
    expect(await status(hr.action('askGapQuestion', { report: report.id, question: 'Why?' }))).toBe(409)
    await hr.action('confirmGapReport', { report: report.id })
    await hr.action('saveGapReport', { report: report.id, shared: true })
    expect(await status(as('member').action('askGapQuestion', { report: report.id, question: '  ' }))).toBe(400)
    const asked = await as('member').action<Question>('askGapQuestion', { report: report.id, question: 'Why is the gap in grade G6 above 5 %?', asRepresentative: true })
    expect(asked).toMatchObject({ report: report.id, asker: people.member.id, asRepresentative: true })
    expect((await as('member').action<GapData>('gapData', {})).questions.map((q) => q.id)).toContain(asked.id)
    expect((await as('employee').action<GapData>('gapData', {})).questions.map((q) => q.id)).not.toContain(asked.id)
    expect((await hr.action<GapData>('gapData', {})).questions.map((q) => q.id)).toContain(asked.id)
    expect(await status(as('member').action('answerGapQuestion', { question: asked.id, answer: 'Because.' }))).toBe(403)
    expect(await status(hr.action('answerGapQuestion', { question: asked.id, answer: ' ' }))).toBe(400)
    const answered = await hr.action<Question>('answerGapQuestion', { question: asked.id, answer: 'Starting pay was set before the bands; the remedy is planned for April.' })
    expect(answered).toMatchObject({ answer: 'Starting pay was set before the bands; the remedy is planned for April.', answeredOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect((await as('member').action<GapData>('gapData', {})).questions.find((q) => q.id === asked.id)).toMatchObject({ answer: answered.answer })
    expect(await status(hr.action('answerGapQuestion', { question: asked.id, answer: 'Again' }))).toBe(409)
  })
})
