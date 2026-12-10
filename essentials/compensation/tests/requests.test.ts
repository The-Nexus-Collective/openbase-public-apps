import { describe, expect, it } from 'vitest'
import { addMonths, comparedSexes, figureOf, lockedUntil, type Member } from '../shared/requests'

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
})

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
type Req = { id: string; kind: string; state: string; receivedOn: string; dueOn: string; channel: string; requester: string; answer?: { statistic: string; min: number; figures: Record<string, { count: number; yearly: number } | null>; own: { yearly: number } }; answerText?: string; answeredOn?: string }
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

  it('[S27][S29] HR drafts the answer from pay and gender read as HR, keeps only figures, leaves out groups too small, and sends it in the person’s language', async () => {
    const { hr: hrClient, as, hrCore, people } = await import('./helpers')
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const monthly = (amount: string) => ({ amount: { amount, currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 })
    const full = { weeklyHours: 40, fullTimeHours: 40 }
    const staff = [
      { first: 'Erik', last: unique('Answer'), job: 0, account: people.employee.id, pay: monthly('5000'), hours: full },
      ...['4000', '5000', '6000', '4000', '6000'].map((a, i) => ({ first: `Frau${i}`, last: 'W', job: 0, pay: monthly(a), hours: full })),
      ...['5000', '5000', '5000'].map((a, i) => ({ first: `Herr${i}`, last: 'M', job: 0, pay: monthly(a), hours: full })),
    ]
    const core = await hrCore(staff)
    await fakeHolder('personal-details@1', { records: core.employees.map((employee, i) => ({ employee, gender: i === 0 || i > 5 ? 'male' : 'female' })) })
    const asked = await as('employee').action<Req>('askPayInfo', {})
    expect(await status(hrClient.action('sendAnswer', { request: asked.id, answerText: 'x' }))).toBe(409)
    expect(await status(as('member').action('draftAnswer', { request: asked.id }))).toBe(403)
    const draft = await hrClient.action<Req>('draftAnswer', { request: asked.id })
    // Nine people at Acme GmbH: not over 200, so the Directive applies, with its mean and our minimum of five.
    expect(draft).toMatchObject({ kind: 'directive', state: 'drafted', answer: { statistic: 'mean', min: 5, own: { yearly: 6000000 } } })
    expect(draft.answer!.figures.female).toEqual({ count: 5, yearly: 6000000, hourly: 2885 })
    expect(draft.answer!.figures.male).toBeNull()
    expect(JSON.stringify(draft.answer)).not.toContain('Frau')
    // The test person reads Polish.
    expect(draft.answerText).toContain('Średnie wynagrodzenie kobiet')
    expect(draft.answerText).toContain('mniej niż 5 osób')
    expect(await status(as('member').action('sendAnswer', { request: asked.id, answerText: 'x' }))).toBe(403)
    const sent = await hrClient.action<Req>('sendAnswer', { request: asked.id, answerText: `${draft.answerText}\n\nHR` })
    expect(sent).toMatchObject({ state: 'answered', answeredOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    const seen = (await as('employee').action<List>('requestList', {})).requests.find((r) => r.id === asked.id)
    expect(seen?.answerText?.endsWith('HR')).toBe(true)
    expect(await status(hrClient.action('draftAnswer', { request: asked.id }))).toBe(409)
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
