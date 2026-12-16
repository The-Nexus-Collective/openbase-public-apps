import { describe, expect, it } from 'vitest'
import { categoriesOf, firstRead, flagged, gapOf, indicatorsOf, pairwise, segmentGaps, tenureBand, type GapMember } from '../shared/gap'
import { methodHtml, reportHtml } from '../shared/method'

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

type Report = { id: string; state: string; approval?: string | null; method?: { id: string } | null; people: number; left: number; min: number; indicators: { meanGap: number | null; women: number; men: number }; categories: { category: string; gapBase: number | null; hidden: boolean }[]; shared?: boolean; submittedOn?: string }
type Finding = { id: string; report: string; category: string; state: string; assessmentDue?: string | null }
type Question = { id: string; report: string; asker: string; question: string; asRepresentative: boolean; answer?: string | null; answeredOn?: string | null }
type GapData = { hr: boolean; reports: Report[]; findings: Finding[]; questions: Question[]; entities: { ref: string; headcount: number; duty: { applies: string } | null }[] }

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

  it('[S85] HR counts the women and men who came back from maternity, paternity, parental or carers’ leave in the report’s year and got a raise of base pay at full time within a year; only the counts; nobody else', async () => {
    const { raisedAfter } = await import('../shared/leave-return')
    expect(raisedAfter('2026-03-02', [{ validFrom: '2024-01-01', yearly: 100, currency: 'PLN' }, { validFrom: '2026-05-01', yearly: 100, currency: 'PLN' }], '2026-12-11')).toBe(false)
    expect(raisedAfter('2025-01-02', [{ validFrom: '2024-01-01', yearly: 100, currency: 'PLN' }, { validFrom: '2026-02-01', yearly: 120, currency: 'PLN' }], '2026-12-11')).toBe(false)
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2026 })
    const monthly = (a: string, validFrom: string, i: number) => ({ employment: core.employments[i], validFrom, validTo: null, amount: pln(a), interval: 'month', paymentsPerYear: 12 })
    await fakeHolder('compensation@1', {
      records: [
        ...core.employments.slice(0, 10).map((_, i) => monthly('9000', '2024-01-01', i)),
        monthly('9500', '2026-09-01', 0),
        monthly('9900', '2026-04-01', 5),
        monthly('9600', '2026-10-01', 6),
      ],
    })
    const back = (i: number, returnedOn: string) => ({ employment: core.employments[i], legalEntity: core.entities[1], returnedOn })
    await fakeHolder('leave-return@1', { records: [back(0, '2026-03-02'), back(0, '2026-11-02'), back(1, '2026-02-02'), back(5, '2026-06-01'), back(6, '2026-08-03'), back(7, '2025-05-04')] })
    type Shares = { available: boolean; year: number; women: { returned: number; raised: number }; men: { returned: number; raised: number } }
    expect(await hr.action<Shares>('leaveReturnShares', { report: report.id })).toEqual({ available: true, year: 2026, women: { returned: 2, raised: 1 }, men: { returned: 2, raised: 1 } })
    expect(await status(as('member').action('leaveReturnShares', { report: report.id }))).toBe(403)
  })

  it('[S46] confirmed, a category with a gap of 5 % or more must be justified or remedied; sent to the authority it gets the six-month clock; shared, every member reads the report', async () => {
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2025 })
    expect(await status(hr.action('saveGapReport', { report: report.id, shared: true }))).toBe(409)
    await hr.action('confirmGapReport', { report: report.id, consultedWith: 'Rada pracowników' })
    // Without the Approvals app the report is confirmed at once.
    await hr.triggers.settle()
    expect(await status(hr.action('runGapReport', { legalEntity: core.entities[1], year: 2025 }))).toBe(409)
    expect(await status(hr.action('confirmGapReport', { report: report.id }))).toBe(409)
    await hr.action('saveGapReport', { report: report.id, submittedOn: '2026-06-01' })
    const data = await hr.action<GapData>('gapData', {})
    const finding = data.findings.find((g) => g.report === report.id)!
    expect(finding).toMatchObject({ category: 'grade:G6', state: 'open', assessmentDue: '2026-12-01' })
    expect((await as('member').action<GapData>('gapData', {})).reports.map((r) => r.id)).not.toContain(report.id)
    // S87: the pay gap page is in a member's navigation only once HR shared a report.
    expect(await as('member').action('myMenu', {})).toMatchObject({ gap: false })
    await hr.action('saveGapReport', { report: report.id, shared: true })
    expect((await as('member').action<GapData>('gapData', {})).reports.map((r) => r.id)).toContain(report.id)
    expect(await as('member').action('myMenu', {})).toMatchObject({ gap: true })
  })

  it('[S47] a gap is justified only with a reason and remedied only with a remedy and a day; the joint assessment is recorded; only HR', async () => {
    const { hr, core } = await polishStaff()
    const { as } = await import('./helpers')
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2024 })
    await hr.action('confirmGapReport', { report: report.id })
    await hr.triggers.settle()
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
    await hr.triggers.settle()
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

describe('a person HR Core erases (OPEN-295)', () => {
  it('[S90] their question on a shared gap report goes with their pay information request; a colleague’s question stays', async () => {
    const { as, hr, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const pln = (amount: string) => ({ amount: { amount, currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 })
    const staff = ['8000', '9000', '10000', '9000', '9000', '10000', '10000', '11000', '10000', '9000'].map((a, i) => ({ first: `Q${i}`, last: 'Gap', job: 0, entity: 1, pay: pln(a), hours: { weeklyHours: 40, fullTimeHours: 40 }, ...(i === 0 ? { account: people.member.id } : {}) }))
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i < 5 ? 'female' : 'male' })) })
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2023 })
    await hr.action('confirmGapReport', { report: report.id })
    await hr.triggers.settle()
    await hr.action('saveGapReport', { report: report.id, shared: true })
    const mine = await as('member').action<Question>('askGapQuestion', { report: report.id, question: 'Why is the gap above 5 %?' })
    const theirs = await as('colleague').action<Question>('askGapQuestion', { report: report.id, question: 'And in my grade?' })
    await hr.action('askPayInfo', { employee: core.employees[0], channel: 'representative' })
    await core.raise('erased', core.employees[0]!)
    await hr.triggers.settle()
    const questions = (await hr.action<GapData>('gapData', {})).questions.map((q) => q.id)
    expect(questions).not.toContain(mine.id)
    expect(questions).toContain(theirs.id)
    expect(await hr.collection('gapQuestions').list({ where: { asker: people.member.id }, deleted: true, limit: 10 })).toEqual([])
    expect(await hr.collection('requests').list({ where: { employee: core.employees[0]! }, limit: 10 })).toEqual([])
  })
})

describe('gap report sign-off and method', () => {
  const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

  it('[S66] the method document names who was counted, what counts as pay, the smallest group, the threshold and who was consulted, in the language asked for', () => {
    const r = { legalEntityName: 'Acme <GmbH>', year: 2025, day: '2025-12-31', people: 40, left: 2, min: 6, threshold: 5, consultedWith: 'Betriebsrat' }
    const de = methodHtml(r, 'de', '2026-03-01')
    expect(de).toContain('<html lang="de">')
    expect(de).toContain('Acme &lt;GmbH&gt;')
    expect(de).toContain('40 Personen')
    expect(de).toContain('weniger als 6 Frauen')
    expect(de).toMatch(/5\s%/)
    expect(de).toContain('angehört: Betriebsrat')
    expect(de).toContain('Richtlinie (EU) 2023/970')
    expect(methodHtml({ ...r, consultedWith: null }, 'en', '2026-03-01')).toContain('No consultation of the workers')
  })

  it('[S65] confirming asks management to sign the report off in the Approvals app; rejected it is a draft again, approved it is confirmed with its gaps; HR makes the method as a PDF and records when the assessment went to the monitoring body', async () => {
    const { hr, as, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const pln = (amount: string) => ({ amount: { amount, currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const staff = [...['4000', '4100', '4200', '4300', '4400'].map((a, i) => ({ first: `Ana${i}`, last: 'K', job: 0, entity: 1, pay: pln(a), hours: full })), ...['5000', '5100', '5200', '5300', '5400'].map((a, i) => ({ first: `Jan${i}`, last: 'M', job: 0, entity: 1, pay: pln(a), hours: full }))]
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i < 5 ? 'female' : 'male' })) })
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2025 })
    // A record with a fixed id gets the same ref in both holders: the first only tells the ref the answer names.
    const asked = { id: crypto.randomUUID(), subject: people.admin.id, kind: 'compensation-gap-report', title: 'Report' }
    const first = await fakeHolder('approval@1', { records: [asked] })
    const ref = first.refs[0]!
    const approvals = await fakeHolder('approval@1', { records: [asked], answers: { request: { result: { id: ref, state: 'pending' } } } })
    expect(approvals.refs[0]).toBe(ref)
    await hr.action('confirmGapReport', { report: report.id, consultedWith: 'Rada pracowników' })
    await hr.triggers.settle()
    expect((await approvals.calls()).filter((x) => x.action === 'request').length).toBeGreaterThan(0)
    const waiting = await hr.collection('gapReports').get(report.id)
    expect(waiting).toMatchObject({ state: 'inApproval', approval: ref })
    expect(await status(hr.action('runGapReport', { legalEntity: core.entities[1], year: 2025 }))).toBe(409)
    expect(await status(hr.action('confirmGapReport', { report: report.id }))).toBe(409)
    await approvals.raise('rejected', ref)
    await hr.triggers.settle()
    const back = await hr.collection('gapReports').get(report.id)
    expect(back?.state).toBe('draft')
    expect(back?.approval ?? null).toBeNull()
    await hr.action('confirmGapReport', { report: report.id, consultedWith: 'Rada pracowników' })
    await hr.triggers.settle()
    await approvals.raise('approved', ref)
    await hr.triggers.settle()
    expect(await hr.collection('gapReports').get(report.id)).toMatchObject({ state: 'confirmed', confirmedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    const gap = (await hr.action<GapData>('gapData', {})).findings.find((g) => g.report === report.id)!
    expect(gap).toMatchObject({ state: 'open' })
    await approvals.remove()
    // The method, as a PDF on the report.
    expect(await status(as('member').action('makeMethodDocument', { report: report.id }))).toBe(403)
    await hr.action('makeMethodDocument', { report: report.id })
    await hr.triggers.settle()
    expect((await hr.collection('gapReports').get(report.id))?.method).toMatchObject({ id: expect.any(String) })
    const sent = await hr.action<Finding & { assessmentSentOn: string }>('saveGapFinding', { finding: gap.id, state: 'open', assessmentOn: '2026-05-01', assessmentSentOn: '2026-05-15' })
    expect(sent.assessmentSentOn).toBe('2026-05-15')
  })
})

describe('pairwise view', () => {
  const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

  it('[S68] each woman and man against the colleagues of the other sex in their category paid more; one is enough, group sizes do not matter', () => {
    const m = (employee: string, sex: GapMember['sex'], base: number, extra = 0, category: string | null = 'A') => ({ employee, sex, base, extra, category })
    const rows = pairwise([m('ana', 'female', 4000), m('eva', 'female', 5500), m('jan', 'male', 5000, 500), m('ole', 'male', 4500), m('kim', 'diverse', 9000), m('bea', 'female', 3000, 0, 'B'), m('tom', 'male', 6000, 0, 'C')])
    // Ana: Jan (5500) and Ole (4500) above her; Jan's 5500 is 37.5 % more. Ole: Eva (5500) above him. Jan earns as much as Eva, not less.
    expect(rows).toEqual([
      { employee: 'ana', category: 'A', sex: 'female', total: 4000, higher: 2, largest: 37.5 },
      { employee: 'ole', category: 'A', sex: 'male', total: 4500, higher: 1, largest: 22.2 },
    ])
  })

  it('[S69] HR reads the pairwise view of a legal entity as themselves; nobody else', async () => {
    const { hr, as, hrCore } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const pln = (amount: string) => ({ amount: { amount, currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const core = await hrCore([{ first: 'Ana', last: 'Pair', job: 0, entity: 1, pay: pln('4000'), hours: full }, { first: 'Jan', last: 'Pair', job: 0, entity: 1, pay: pln('5000'), hours: full }])
    await fakeHolder('personal-details@1', { records: [{ employee: core.employees[0], gender: 'female' }, { employee: core.employees[1], gender: 'male' }] })
    expect(await status(as('member').action('pairwiseCheck', { legalEntity: core.entities[1] }))).toBe(403)
    const view = await hr.action<{ people: number; rows: { name: string; higher: number; largest: number }[] }>('pairwiseCheck', { legalEntity: core.entities[1] })
    expect(view).toMatchObject({ people: 2, rows: [{ name: 'Ana Pair', higher: 1, largest: 25 }] })
  })
})

describe('the legal entity HR starts on', () => {
  it('[S89] HR who reads no one of the first legal entity starts on one they read; there the pairwise view and the analysis count nobody, which the page says instead of a result', async () => {
    const { hr, hrCore } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (amount: string, currency: string) => ({ amount: { amount, currency }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const core = await hrCore([
      { first: 'Greta', last: 'Hidden', job: 0, entity: 0, pay: monthly('5000', 'EUR'), hours: full, hidden: true },
      { first: 'Ana', last: 'Read', job: 0, entity: 1, pay: monthly('4000', 'PLN'), hours: full },
      { first: 'Jan', last: 'Read', job: 0, entity: 1, pay: monthly('5000', 'PLN'), hours: full },
    ])
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i === 2 ? 'male' : 'female' })) })
    const data = await hr.action<GapData>('gapData', {})
    expect(data.entities.map((e) => [e.ref, e.headcount])).toEqual([[core.entities[0], 0], [core.entities[1], 2]])
    expect(firstRead(data.entities)).toBe(core.entities[1])
    expect(firstRead(data.entities.map((e) => ({ ...e, headcount: 0 })))).toBe(core.entities[0])
    expect(firstRead([])).toBe('')
    expect(await hr.action('pairwiseCheck', { legalEntity: core.entities[0] })).toMatchObject({ people: 0, rows: [] })
    expect(await hr.action('pairwiseCheck', { legalEntity: core.entities[1] })).toMatchObject({ people: 2 })
    expect(await hr.action('gapAnalysis', { legalEntity: core.entities[0], year: 2025, pay: 'total', segment: 'none' })).toMatchObject({ people: 0, rows: [] })
  })
})

describe('analysis and the report as a PDF', () => {
  const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)

  it('[S79] the gap per segment for all pay, base pay or one component kind; small segments show no figure; years in the company as bands', () => {
    const m = (sex: GapMember['sex'], base: number, extra: number, category: string, kinds: Record<string, number> = {}) => ({ sex, base, extra, category, kinds })
    const staff = [m('female', 4000, 0, 'A'), m('female', 5000, 500, 'A', { bonus: 500 }), m('male', 5000, 1000, 'A', { bonus: 1000 }), m('male', 6000, 0, 'A'), m('female', 3000, 0, 'B'), m('diverse', 9000, 0, 'A')]
    const byCategory = (x: GapMember) => x.category
    expect(segmentGaps(staff, 'base', byCategory, 2)).toEqual([
      { segment: 'A', women: 2, men: 2, meanGap: 18.2, medianGap: 18.2, hidden: false },
      { segment: 'B', women: 1, men: 0, meanGap: null, medianGap: null, hidden: true },
    ])
    expect(segmentGaps(staff, 'kind:bonus', () => 'all', 1)).toEqual([{ segment: 'all', women: 1, men: 1, meanGap: 50, medianGap: 50, hidden: false }])
    expect(segmentGaps(staff, 'total', () => 'all', 2)[0]).toMatchObject({ women: 3, men: 2 })
    expect(tenureBand('2025-06-01', '2025-12-31')).toBe('tenure:0-1')
    expect(tenureBand('2020-01-01', '2025-12-31')).toBe('tenure:5-10')
    expect(tenureBand(null, '2025-12-31')).toBeNull()
  })

  it('[S80] HR analyses a legal entity and year and makes the report as a PDF; nobody else does either', async () => {
    const { hr, as, hrCore } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const pln = (amount: string) => ({ amount: { amount, currency: 'PLN' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const core = await hrCore([...['4000', '4100', '4200', '4300', '4400'].map((a, i) => ({ first: `Ola${i}`, last: 'K', job: 0, entity: 1, pay: pln(a), hours: full })), ...['5000', '5100', '5200', '5300', '5400'].map((a, i) => ({ first: `Piotr${i}`, last: 'M', job: 0, entity: 1, pay: pln(a), hours: full }))])
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i < 5 ? 'female' : 'male' })) })
    expect(await status(as('member').action('gapAnalysis', { legalEntity: core.entities[1], year: 2025, pay: 'total', segment: 'none' }))).toBe(403)
    expect(await status(hr.action('gapAnalysis', { legalEntity: core.entities[1], year: 2025, pay: 'kind:salary', segment: 'none' }))).toBe(400)
    const all = await hr.action<{ people: number; rows: { segment: string; meanGap: number | null }[] }>('gapAnalysis', { legalEntity: core.entities[1], year: 2025, pay: 'base', segment: 'tenure' })
    expect(all).toMatchObject({ people: 10, rows: [{ segment: 'tenure:1-3', meanGap: 19.2 }] })
    const report = await hr.action<Report>('runGapReport', { legalEntity: core.entities[1], year: 2021 + 4 })
    expect(await status(as('member').action('makeReportPdf', { report: report.id }))).toBe(403)
    await hr.action('makeReportPdf', { report: report.id })
    await hr.triggers.settle()
    expect((await hr.collection('gapReports').get(report.id))?.pdf).toMatchObject({ id: expect.any(String) })
    const html = reportHtml({ legalEntityName: 'Acme', year: 2025, day: '2025-12-31', people: 10, left: 0, min: 5, threshold: 5, consultedWith: null, indicators: { meanGap: 18.5 }, categories: [{ category: 'grade:G6', women: 5, men: 5, gapBase: 18.5, gapExtra: null, hidden: false }] }, 'de', '2026-01-10')
    expect(html).toContain('<th scope="row">(a) Gefälle der Gesamtvergütung, Mittelwert</th>')
    expect(html).toContain('Gehaltsstufe G6')
  })

})
