import { fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { asksCouncil } from '../shared/requests'
import { as, eur, hr, hrCore, people } from './helpers'

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
const monthly = (amount: string) => ({ amount: eur(amount), interval: 'month', paymentsPerYear: 12 })
type Council = { id: string; state: string; requester: string; answerText?: string; member: boolean; answerReady: boolean; routed?: boolean; request?: string }
type Req = { id: string; state: string; receivedOn: string; channel: string; employee?: string; employeeName?: string; requester: string; answerText?: string; answer?: { own: unknown; figures: Record<string, unknown> } }
type Notice = { id: string; comparisonJob: string | null; receivedOn: string; answeredOn?: string | null; requester?: string }
type List = { requests: Req[]; council: Council[]; councilNotices: Notice[]; councilRoutes: boolean }

/** HR Core's works council of the legal entity as one establishment, the test manager its member, in office since 2024 (until `until`). */
const inOffice = (legalEntity: string, until: string | null = null) => fakeHolder('works-council@1', { records: [{ legalEntity, validFrom: '2024-01-01', validTo: until, members: [people.manager.id] }] })

describe('works council (EntgTranspG §§ 13, 14)', () => {
  it('[S70][S71] where the employer took answering over, the request goes to HR and the works council is told of it and of the answer, never who asked', async () => {
    const core = await hrCore([{ first: 'Erik', last: 'Uebernahme', job: 0, account: people.employee.id, pay: monthly('5000') }], { collectiveBinding: 'bound', worksCouncil: true })
    await fakeHolder('personal-details@1', { records: [{ employee: core.employees[0], gender: 'male' }] })
    await inOffice(core.entities[0]!)
    expect(await status(as('member').action('saveAnswering', { legalEntity: core.entities[0], employerAnswers: true }))).toBe(403)
    expect(await status(hr.action('saveAnswering', { legalEntity: core.entities[1], employerAnswers: true }))).toBe(400)
    await hr.action('saveAnswering', { legalEntity: core.entities[0], employerAnswers: true })
    expect((await as('employee').action<List>('requestList', {})).councilRoutes).toBe(false)
    const asked = await as('employee').action<Req & { routed?: boolean }>('askPayInfo', { comparisonJob: core.jobs[0] })
    expect(asked.routed ?? false).toBe(false)
    expect(asked).toMatchObject({ channel: 'self', state: 'open', requester: people.employee.id })
    await hr.triggers.settle()
    const told = await as('manager').action<List>('requestList', {})
    expect(told.councilNotices).toEqual([expect.objectContaining({ comparisonJob: core.jobs[0], receivedOn: asked.receivedOn })])
    expect(JSON.stringify(told.councilNotices)).not.toContain(people.employee.id)
    expect(JSON.stringify(told.councilNotices)).not.toContain('Uebernahme')
    expect((await as('employee').action<List>('requestList', {})).councilNotices).toEqual([])
    const draft = await hr.action<Req>('draftAnswer', { request: asked.id })
    await hr.action('sendAnswer', { request: asked.id, answerText: draft.answerText })
    expect((await as('manager').action<List>('requestList', {})).councilNotices[0]?.answeredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('[S55] with a works council route a person asks the works council; it passes the request on without the name, HR answers, the works council passes the answer back', async () => {
    const core = await hrCore(
      [
        { first: 'Erik', last: 'Rat', job: 0, account: people.employee.id, pay: monthly('5000') },
        { first: 'Frida', last: 'X', job: 0, pay: monthly('5200') },
      ],
      { collectiveBinding: 'bound', worksCouncil: true },
    )
    await fakeHolder('personal-details@1', { records: core.employees.slice(0, 1).map((employee) => ({ employee, gender: 'male' })) })
    await inOffice(core.entities[0]!)
    const asked = await as('employee').action<Council>('askPayInfo', { question: 'Wie liege ich?', viaCouncil: true })
    expect(asked).toMatchObject({ routed: true, state: 'atCouncil' })
    expect((await hr.action<List>('requestList', {})).requests.filter((r) => r.employee === core.employees[0])).toEqual([])
    const council = await as('manager').action<List>('requestList', {})
    expect(council.council).toEqual([expect.objectContaining({ id: asked.id, member: true, requester: people.employee.id })])
    const forwarded = await as('manager').action<Req>('forwardCouncilRequest', { councilRequest: asked.id, askerSex: 'male', comparisonJob: core.jobs[0] })
    expect(forwarded).toMatchObject({ channel: 'worksCouncil', requester: people.manager.id, state: 'open' })
    expect(forwarded.employee ?? null).toBeNull()
    const draft = await hr.action<Req>('draftAnswer', { request: forwarded.id })
    expect(draft.answer).toMatchObject({ own: null })
    // A small establishment: the Directive, with both sexes compared.
    expect(Object.keys(draft.answer!.figures).sort()).toEqual(['female', 'male'])
    expect(draft.answerText).not.toContain('Erik')
    await hr.action('sendAnswer', { request: forwarded.id, answerText: draft.answerText })
    expect((await as('manager').action<List>('requestList', {})).council[0]).toMatchObject({ answerReady: true })
    await as('manager').action('passOnCouncilAnswer', { councilRequest: asked.id })
    expect((await as('employee').action<List>('requestList', {})).council[0]).toMatchObject({ state: 'answered', answerText: draft.answerText })
  })

  it('[S84] an executive (§ 5(3) BetrVG) asks the employer: no works council route, the request goes to HR and the works council is not told (§ 13(4))', async () => {
    const core = await hrCore([{ first: 'Erik', last: 'Rat', job: 0, account: people.employee.id, pay: monthly('9000'), executive: true }], { collectiveBinding: 'bound', worksCouncil: true })
    await inOffice(core.entities[0]!)
    expect((await as('employee').action<List>('requestList', {})).councilRoutes).toBe(false)
    expect(await status(as('employee').action('askPayInfo', { viaCouncil: true }))).toBe(400)
    const asked = await as('employee').action<Req & { routed?: boolean; councilInformed?: string[] | null }>('askPayInfo', {})
    expect(asked).toMatchObject({ state: 'open', channel: 'self', kind: 'entgtranspg' })
    expect(asked.routed).toBeUndefined()
    expect(asked.councilInformed ?? null).toBeNull()
    expect((await hr.action<List>('requestList', {})).requests.some((r) => r.id === asked.id)).toBe(true)
  })

  it('[S56] where the German right applies the works council route is required, elsewhere chosen; HR never reads the works council’s requests; only its members pass them on; without the route the person asks HR directly', async () => {
    expect(asksCouncil(true, true, false)).toBe(true)
    expect(asksCouncil(true, false, false)).toBe(false)
    expect(asksCouncil(true, false, true)).toBe(true)
    expect(asksCouncil(false, true, true)).toBe(false)
    const core = await hrCore([{ first: 'Erik', last: 'Rat', job: 0, account: people.employee.id, pay: monthly('5000') }], { collectiveBinding: 'applying', worksCouncil: true })
    await fakeHolder('works-council@1', { records: [] })
    expect(await status(as('employee').action('askPayInfo', { viaCouncil: true }))).toBe(400)
    await inOffice(core.entities[0]!)
    const asked = await as('employee').action<Council>('askPayInfo', { viaCouncil: true })
    expect(await hr.collection('councilRequests').list({ limit: 10 }).then((r) => r.length, () => 0)).toBe(0)
    expect(await status(hr.action('forwardCouncilRequest', { councilRequest: asked.id, askerSex: 'male', comparisonJob: core.jobs[0] }))).toBeGreaterThanOrEqual(403)
    expect(await status(as('employee').action('forwardCouncilRequest', { councilRequest: asked.id, askerSex: 'male', comparisonJob: core.jobs[0] }))).toBe(403)
    expect(await status(as('manager').action('passOnCouncilAnswer', { councilRequest: asked.id }))).toBe(409)
    // The term ended in HR Core: the person asks HR directly.
    await inOffice(core.entities[0]!, '2025-12-31')
    const direct = await as('employee').action<Req & { routed?: boolean }>('askPayInfo', {})
    expect(direct).toMatchObject({ state: 'open', channel: 'self' })
    expect(direct.routed).toBeUndefined()
  })

  it('[S57] HR makes the pay list for the works council: gross pay by job and sex with every component, no names; nobody else', async () => {
    const core = await hrCore([
      { first: 'Ada', last: 'Liste', job: 0, pay: monthly('5000') },
      { first: 'Ben', last: 'Liste', job: 0, pay: monthly('4000') },
    ])
    await fakeHolder('personal-details@1', { records: [{ employee: core.employees[0], gender: 'female' }, { employee: core.employees[1], gender: 'male' }] })
    await fakeHolder('pay-component@1', { records: [{ employment: core.employments[1], kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: '2024-01-01', validTo: null }] })
    const list = await hr.action<{ currency: string; kinds: string[]; rows: { job: string; sex: string; base: number; components: Record<string, number>; total: number }[] }>('payList', { legalEntity: core.entities[0] })
    expect(list).toMatchObject({ currency: 'EUR', kinds: ['allowance'] })
    expect(list.rows).toEqual([
      expect.objectContaining({ job: 'Software Engineer', sex: 'female', base: 6000000, total: 6000000 }),
      expect.objectContaining({ job: 'Software Engineer', sex: 'male', base: 4800000, components: { allowance: 120000 }, total: 4920000 }),
    ])
    expect(JSON.stringify(list)).not.toContain('Liste')
    expect(await status(as('member').action('payList', { legalEntity: core.entities[0] }))).toBe(403)
  })
})
