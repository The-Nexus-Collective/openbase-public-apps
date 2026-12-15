import { describe, expect, it } from 'vitest'
import { addDays, addMonths, comparedSexes, componentsIssue, dueSoon, figureOf, lockedUntil, mainlyBy, ownRequests, statisticOf, type Member } from '../shared/requests'
import { averageMonth } from '../shared/year-pay'

const m = (sex: Member['sex'], yearly: number, hourly: number | null = null): Member => ({ sex, yearly, hourly })

describe('pay information: due dates and figures', () => {
  it('[S25] counts months to the due day, keeps groups too small to show, and compares with the other sex under the EntgTranspG', () => {
    expect(addMonths('2026-12-10', 2)).toBe('2027-02-10')
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28')
    expect(addMonths('2027-12-31', 2)).toBe('2028-02-29')
    expect(lockedUntil('2025-03-01', 2)).toBe('2027-03-01')
    expect(lockedUntil(null, 2)).toBeNull()
    const group = [m('female', 100), m('female', 200), m('female', 600), m('male', 300), m('male', 500), m('diverse', 999), m(null, 50)]
    expect(figureOf(group, 'female', 'mean', 1)).toEqual({ count: 3, yearly: 300, hourly: null })
    expect(figureOf(group, 'female', 'median', 1)).toEqual({ count: 3, yearly: 200, hourly: null })
    expect(figureOf(group, 'male', 'median', 1)).toEqual({ count: 2, yearly: 400, hourly: null })
    expect(figureOf(group, 'male', 'median', 6)).toBeNull()
    expect(figureOf([m('female', 100, 5), m('female', 300, 7)], 'female', 'mean', 2)).toEqual({ count: 2, yearly: 200, hourly: 6 })
    expect(comparedSexes('entgtranspg', 'female')).toEqual(['male'])
    expect(comparedSexes('entgtranspg', 'diverse')).toEqual(['female', 'male'])
    expect(comparedSexes('directive', 'female')).toEqual(['female', 'male'])
  })

  it('[S58] averages a person’s month of a calendar year at full time, with each component kind', () => {
    const eur = (amount: string) => ({ amount, currency: 'EUR' })
    const monthly = (amount: string, validFrom: string, validTo: string | null = null) => ({ amount: eur(amount), interval: 'month' as const, paymentsPerYear: 12, validFrom, validTo })
    const full = [{ weeklyHours: 40, fullTimeHours: 40, validFrom: '2024-01-01' }]
    const allowance = { kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: '2024-01-01' }
    const bonus = { kind: 'bonus', amount: eur('1200'), recurrence: 'once', validFrom: '2025-03-15' }
    const target = { kind: 'target-bonus', amount: eur('9000'), recurrence: 'yearly', validFrom: '2024-01-01' }
    const year = { year: 2025, currency: 'EUR', start: '2024-01-01', exit: null }
    // A rise in July: six months of 4,000 and six of 5,000.
    expect(averageMonth({ ...year, pay: [monthly('4000', '2024-01-01', '2025-06-30'), monthly('5000', '2025-07-01')], time: full, components: [allowance, bonus, target] })).toEqual({ months: 12, base: 450000, total: 470000, components: { allowance: 10000, bonus: 10000 } })
    // Half time counts at full time, its allowance too.
    expect(averageMonth({ ...year, pay: [monthly('2500', '2024-01-01')], time: [{ weeklyHours: 20, fullTimeHours: 40, validFrom: '2024-01-01' }], components: [{ ...allowance, amount: eur('50') }] })).toMatchObject({ base: 500000, components: { allowance: 10000 } })
    // Joined in July: six months, the bonus paid in August spread over them.
    expect(averageMonth({ ...year, start: '2025-07-01', pay: [monthly('5000', '2025-07-01')], time: full, components: [{ ...bonus, amount: eur('600'), validFrom: '2025-08-01' }] })).toEqual({ months: 6, base: 500000, total: 510000, components: { bonus: 10000 } })
    // Left at the end of March: three months.
    expect(averageMonth({ ...year, exit: '2025-03-31', pay: [monthly('5000', '2024-01-01')], time: full, components: [] })).toMatchObject({ months: 3, base: 500000 })
    expect(averageMonth({ ...year, pay: [{ ...monthly('5000', '2024-01-01'), amount: { amount: '5000', currency: 'PLN' } }], time: full, components: [] })).toBeNull()
    expect(averageMonth({ ...year, start: '2026-01-01', pay: [monthly('5000', '2024-01-01')], time: full, components: [] })).toBeNull()
    expect(statisticOf([100, 300, 200], 'median', 3)).toBe(200)
    expect(statisticOf([100, 300], 'mean', 3)).toBeNull()
    expect(componentsIssue(['bonus', 'allowance'])).toBeNull()
    expect(componentsIssue(['bonus', 'allowance', 'benefit'])).not.toBeNull()
    expect(componentsIssue(['bonus', 'bonus'])).not.toBeNull()
    expect(componentsIssue(['target-bonus'])).not.toBeNull()
  })

  it('[S61][S62] reminds HR once of unanswered requests due within two weeks; the comparison job is done mainly by a sex when more than half are of it', () => {
    const r = (dueOn: string, state = 'open', remindedOn: string | null = null) => ({ id: `${dueOn}-${state}`, dueOn, state, remindedOn })
    const today = '2026-12-07'
    expect(dueSoon([r('2026-12-21'), r('2026-12-22'), r('2026-12-01'), r('2026-12-10', 'answered'), r('2026-12-10', 'drafted'), r('2026-12-10', 'open', '2026-12-01')], today)).toEqual([r('2026-12-21'), r('2026-12-01'), r('2026-12-10', 'drafted')])
    expect(dueSoon([r('2026-12-21'), r('2026-12-01')], today, new Set(['2026-12-01-open']))).toEqual([r('2026-12-21')])
    expect(addDays('2026-12-25', 14)).toBe('2027-01-08')
    expect(mainlyBy(['male', 'male', 'female'], 'male')).toBe(true)
    expect(mainlyBy(['male', 'female'], 'male')).toBe(false)
    expect(mainlyBy(['male', 'female', 'diverse', null], 'female')).toBe(false)
    expect(mainlyBy([], 'female')).toBe(false)
  })
})

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
type Req = { id: string; kind: string; state: string; receivedOn: string; dueOn: string; channel: string; requester: string; comparisonJob?: string | null; components?: string[] | null; followUpOf?: string | null; substituteJob?: string | null; delayToldOn?: string | null; delayReason?: string | null; remindedOn?: string | null; answer?: { statistic: string; min: number; year: number; figures: Record<string, { count: number; yearly: number } | null>; components: Record<string, Record<string, number | null>>; own: { yearly: number } }; answerText?: string; answeredOn?: string }
type List = { hr: boolean; requests: (Req & { late: boolean })[] }

describe('pay information requests', () => {
  it('[S26] a person asks for pay information about themselves, due by the shortest period of their country, sees only their own and withdraws it; others are refused', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const core = await hrCore([{ first: 'Erik', last: unique('Ask'), job: 0, account: people.employee.id, pay: { amount: { amount: '5000', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } }])
    const erik = as('employee')
    const asked = await erik.action<Req>('askPayInfo', { question: 'How does my pay compare?' })
    expect(asked).toMatchObject({ kind: 'entgtranspg', state: 'open', channel: 'self', requester: people.employee.id })
    const months = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))
    expect(months(asked.receivedOn, asked.dueOn)).toBe(2)
    expect(await status(erik.action('askPayInfo', { employee: core.employees[0] }))).toBe(403)
    expect(await status(as('member').action('askPayInfo', {}))).toBe(400)
    expect(await status(erik.action('askPayInfo', { comparisonJob: 'not-a-job' }))).toBe(400)
    const mine = await erik.action<List>('requestList', {})
    expect(mine.requests.map((r) => r.id)).toContain(asked.id)
    expect((await as('member').action<List>('requestList', {})).requests.map((r) => r.id)).not.toContain(asked.id)
    expect((await hrClient.action<List>('requestList', {})).requests.find((r) => r.id === asked.id)).toMatchObject({ late: false })
    expect(await status(as('member').action('withdrawRequest', { request: asked.id }))).toBe(404)
    expect(await erik.action('withdrawRequest', { request: asked.id })).toMatchObject({ state: 'withdrawn' })
    expect(await status(erik.action('withdrawRequest', { request: asked.id }))).toBe(409)
  })

  it('[S88] a request just sent is in the person’s own list at once, from the answer, and only once when the list has it; a request through the works council or of someone else is not', async () => {
    const { as, hrCore, people } = await import('./helpers')
    await hrCore([{ first: 'Erik', last: unique('Sent'), job: 0, account: people.employee.id, pay: { amount: { amount: '5000', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } }])
    const me = people.employee.id
    const asked = await as('employee').action<Req>('askPayInfo', {})
    expect(asked).toMatchObject({ id: expect.any(String), requester: me, channel: 'self', state: 'open', receivedOn: expect.any(String), dueOn: expect.any(String) })
    expect(ownRequests([], [asked], me).map((r) => r.id)).toEqual([asked.id])
    const listed = (await as('employee').action<List>('requestList', {})).requests
    expect(ownRequests(listed, [asked], me).filter((r) => r.id === asked.id)).toHaveLength(1)
    expect(ownRequests([], [asked], people.member.id)).toEqual([])
    expect(ownRequests([{ ...asked, id: 'council', channel: 'worksCouncil' }], [], me)).toEqual([])
  })

  it('[S27][S29] HR drafts the answer from pay and gender read as HR, keeps only figures, leaves out groups too small, and sends it in the person’s language', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (amount: string) => ({ amount: { amount, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const staff = [
      { first: 'Erik', last: unique('Answer'), job: 0, account: people.employee.id, pay: monthly('5000'), hours: full },
      ...['4000', '5000', '6000', '4000', '6000', '5000'].map((a, i) => ({ first: `Frau${i}`, last: 'W', job: 0, pay: monthly(a), hours: full })),
      ...['5000', '5000', '5000'].map((a, i) => ({ first: `Herr${i}`, last: 'M', job: 0, pay: monthly(a), hours: full })),
    ]
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i === 0 || i > 6 ? 'male' : 'female' })) })
    const asked = await as('employee').action<Req>('askPayInfo', {})
    expect(await status(hrClient.action('sendAnswer', { request: asked.id, answerText: 'x' }))).toBe(409)
    expect(await status(as('member').action('draftAnswer', { request: asked.id }))).toBe(403)
    const draft = await hrClient.action<Req>('draftAnswer', { request: asked.id })
    // Ten people at Acme GmbH: not over 200, so the Directive applies, with its mean; Germany's six is the minimum for every answer.
    expect(draft).toMatchObject({ kind: 'directive', state: 'drafted', answer: { statistic: 'mean', min: 6, own: { yearly: 6000000 } } })
    expect(draft.answer!.figures.female).toEqual({ count: 6, yearly: 6000000, hourly: 2885 })
    expect(draft.answer!.figures.male).toBeNull()
    expect(JSON.stringify(draft.answer)).not.toContain('Frau')
    // The test person reads Polish.
    expect(draft.answerText).toContain('Średnie wynagrodzenie kobiet')
    expect(draft.answerText).toContain('mniej niż 6 osób')
    expect(await status(as('member').action('sendAnswer', { request: asked.id, answerText: 'x' }))).toBe(403)
    const sent = await hrClient.action<Req>('sendAnswer', { request: asked.id, answerText: `${draft.answerText}\n\nHR` })
    expect(sent).toMatchObject({ state: 'answered', answeredOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    const seen = (await as('employee').action<List>('requestList', {})).requests.find((r) => r.id === asked.id)
    expect(seen?.answerText?.endsWith('HR')).toBe(true)
    expect(await status(hrClient.action('draftAnswer', { request: asked.id }))).toBe(409)
  })

  it('[S59] a person names a comparison job and up to two pay components; the answer gives each component among those who receive it', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (amount: string) => ({ amount: { amount, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const staff = [
      { first: 'Erik', last: unique('Parts'), job: 1, account: people.employee.id, pay: monthly('5000'), hours: full },
      ...['4000', '5000', '6000', '4000', '6000', '5000'].map((a, i) => ({ first: `Frau${i}`, last: 'W', job: 0, pay: monthly(a), hours: full })),
    ]
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i === 0 ? 'male' : 'female' })) })
    const erik = as('employee')
    expect(await status(erik.action('askPayInfo', { components: ['bonus', 'allowance', 'benefit'] }))).toBe(400)
    expect(await status(erik.action('askPayInfo', { components: ['bonus', 'bonus'] }))).toBe(400)
    expect(await status(erik.action('askPayInfo', { components: ['target-bonus'] }))).toBe(400)
    const asked = await erik.action<Req>('askPayInfo', { comparisonJob: core.jobs[0], components: ['allowance', 'bonus'] })
    expect(asked).toMatchObject({ comparisonJob: core.jobs[0], components: ['allowance', 'bonus'] })
    const last = Number(asked.receivedOn.slice(0, 4)) - 1
    const women = core.employments.slice(1)
    await fakeHolder('pay-component@1', {
      records: [
        ...women.map((employment) => ({ employment, kind: 'allowance', amount: { amount: '100', currency: 'EUR' }, recurrence: 'monthly', validFrom: `${last}-01-01` })),
        ...women.slice(0, 3).map((employment) => ({ employment, kind: 'bonus', amount: { amount: '1200', currency: 'EUR' }, recurrence: 'once', validFrom: `${last}-03-15` })),
      ],
    })
    const draft = await hrClient.action<Req>('draftAnswer', { request: asked.id })
    // Nine people are not over 200: the Directive's mean, a year at full time, minimum five.
    expect(draft.answer).toMatchObject({ statistic: 'mean', year: last, components: { allowance: { female: 120000, male: null }, bonus: { female: null, male: null } } })
    expect(draft.answerText).toContain(`rok kalendarzowy ${last}`)
    // No figure for either sex: one line for the bonus, not one per sex.
    expect(draft.answerText!.split(`Premia, rok kalendarzowy ${last}`).length - 1).toBe(1)
  })

  it('[S60] a person asks HR to clarify an answer, linked to it; HR tells of a delay with a reason and answers for a comparable job instead of the one named, saying why', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (amount: string) => ({ amount: { amount, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const core = await hrCore([{ first: 'Erik', last: unique('Clarify'), job: 0, account: people.employee.id, pay: monthly('5000'), hours: full }])
    await fakeHolder('personal-details@1', { records: [{ employee: core.employees[0], gender: 'male' }] })
    const erik = as('employee')
    const asked = await erik.action<Req>('askPayInfo', { comparisonJob: core.jobs[1] })
    // Clarifying needs an answered request of one's own and a question.
    expect(await status(erik.action('askPayInfo', { followUpOf: asked.id, question: 'Why?' }))).toBe(409)
    expect(await status(as('member').action('tellDelay', { request: asked.id, reason: 'Busy' }))).toBe(403)
    expect(await status(hrClient.action('tellDelay', { request: asked.id, reason: ' ' }))).toBe(400)
    const late = await hrClient.action<Req>('tellDelay', { request: asked.id, reason: 'The pay data of the year is checked first.' })
    expect(late).toMatchObject({ delayToldOn: asked.receivedOn, delayReason: 'The pay data of the year is checked first.' })
    expect(await status(hrClient.action('draftAnswer', { request: asked.id, substituteJob: core.jobs[2] }))).toBe(400)
    expect(await status(hrClient.action('draftAnswer', { request: asked.id, substituteJob: 'not-a-job', substituteReason: 'x' }))).toBe(400)
    const draft = await hrClient.action<Req>('draftAnswer', { request: asked.id, substituteJob: core.jobs[2], substituteReason: 'It leads a team.' })
    expect(draft).toMatchObject({ substituteJob: core.jobs[2], substituteReason: 'It leads a team.' })
    expect(draft.answerText).toContain('It leads a team.')
    expect(draft.answerText).toContain('Senior Software Engineer')
    // The group the substitute job belongs to says which job brought the person into it.
    expect(draft.answerText).toContain('Financial Analyst')
    // Drafted under the Directive here (one person, not over 200): its two months have no extension.
    expect(draft.kind).toBe('directive')
    expect(await status(hrClient.action('tellDelay', { request: asked.id, reason: 'Later' }))).toBe(409)
    await hrClient.action('sendAnswer', { request: asked.id, answerText: draft.answerText })
    expect(await status(hrClient.action('tellDelay', { request: asked.id, reason: 'Late' }))).toBe(409)
    expect(await status(erik.action('askPayInfo', { followUpOf: asked.id }))).toBe(400)
    // Within two years and still no lock: it clarifies the answer, it is no new request.
    const again = await erik.action<Req>('askPayInfo', { followUpOf: asked.id, question: 'Which jobs are in the group?' })
    expect(again).toMatchObject({ followUpOf: asked.id, kind: draft.kind, state: 'open' })
    expect(await status(as('member').action('askPayInfo', { followUpOf: asked.id, question: 'x' }))).toBe(400)
  })

  it('[S61] the daily run reminds HR of no request due later than two weeks', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    await hrCore([{ first: 'Erik', last: unique('Due'), job: 0, account: people.employee.id, pay: { amount: { amount: '5000', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } }])
    const asked = await as('employee').action<Req>('askPayInfo', {})
    await hrClient.triggers.fire('remindDue')
    await hrClient.triggers.settle()
    const [run] = await hrClient.triggers.runs({ trigger: 'remindDue', limit: 1 })
    expect(run).toMatchObject({ status: 'done', error: null })
    // Due in two months: the run leaves it; the days a reminder falls on are S61's pure part above.
    expect((await hrClient.action<List>('requestList', {})).requests.find((r) => r.id === asked.id)?.remindedOn ?? null).toBeNull()
    expect(await hrClient.collection('reminders').list({ limit: 10 })).toEqual([])
  })

  it('[S28] HR tells everyone of a legal entity of their right once a year and keeps when and how many; sent again it updates the same year', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const core = await hrCore([{ first: 'Erik', last: unique('Notice'), job: 0, account: people.employee.id }, { first: 'Ola', last: 'Nobody', job: 0 }])
    const first = await hrClient.action<{ id: string; people: number; year: number }>('sendNotice', { legalEntity: core.entities[0] })
    expect(first).toMatchObject({ people: 1, year: expect.any(Number) })
    const again = await hrClient.action<{ id: string }>('sendNotice', { legalEntity: core.entities[0] })
    expect(again.id).toBe(first.id)
    expect(await status(as('member').action('sendNotice', { legalEntity: core.entities[0] }))).toBe(403)
    expect(await status(hrClient.action('sendNotice', { legalEntity: 'nowhere' }))).toBe(400)
  })
})

function unique(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 7)}`
}
