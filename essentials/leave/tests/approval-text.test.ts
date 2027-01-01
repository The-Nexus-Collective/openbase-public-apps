import { fakeHolder } from '@openbase/app-sdk/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'
import { as, company, hr, people, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
})

afterAll(async () => {
  await hr.fakeHolders.remove('approval@1')
})

type Summary = { label: string; labels?: Record<string, string>; value: string; format?: string; confidential?: boolean }
type Asked = { titles?: Record<string, string>; title: string; period?: { from: string; to: string }; summary?: Summary[]; target?: string }

describe('approvers read a leave request in their language (OPEN-226)', () => {
  it('[S101] Leave asks Approvals with its words in every language, the period and typed values; the days left are what the person’s page shows', async () => {
    const dummy = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }] })
    const approvals = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }], answers: { request: { result: { id: dummy.refs[0], state: 'pending' } } } })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-11-22`, endDate: `${YEAR}-11-24`, comment: 'Family' })
    await settle()
    const asked = (await approvals.calls()).filter((x) => x.action === 'request').map((x) => x.input as Asked).find((x) => x.target === made.id)
    expect(asked).toBeDefined()
    expect(asked!.title).toBe('Vacation')
    expect(asked!.titles).toEqual(strings.byLanguage('type_vacation'))
    expect(asked!.titles?.de).toBe(strings.for('de')('type_vacation'))
    expect(asked!.period).toEqual({ from: `${YEAR}-11-22`, to: `${YEAR}-11-24` })
    const [from, until, days, left] = asked!.summary!
    expect(from).toEqual({ label: 'From', labels: strings.byLanguage('from'), value: `${YEAR}-11-22`, format: 'date' })
    expect(until).toMatchObject({ labels: { de: 'Bis' }, value: `${YEAR}-11-24`, format: 'date' })
    expect(days).toMatchObject({ label: 'Days', labels: { de: 'Tage', pl: 'Dni' }, value: '3', format: 'number' })
    const account = await as('employee').action<{ available: number }>('account', {})
    expect(left).toMatchObject({ label: 'Days left after', labels: { de: 'Danach übrige Tage' }, value: String(account.available), format: 'number' })
    expect(asked!.summary!.find((l) => l.confidential)).toMatchObject({ labels: { de: 'Kommentar' }, value: 'Family' })
  })

  it('[S102] a decision Approvals made reaches the person once, from Approvals; one the manager makes in Leave Leave tells', async () => {
    const dummy = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }] })
    await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x' }], answers: { request: { result: { id: dummy.refs[0], state: 'pending' } } } })
    const made = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-11-29`, endDate: `${YEAR}-11-30` })
    await settle()
    const decided = await fakeHolder('approval@1', { records: [{ subject: people.employee.id, kind: 'vacation', title: 'x', target: made.id, decidedBy: people.manager.id }] })
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    const told = await as('employee').notifications.list({ limit: 100 })
    expect(told.items.filter((n) => n.record.id === made.id)).toEqual([])

    await hr.fakeHolders.remove('approval@1')
    const own = await as('employee').action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR}-12-01`, endDate: `${YEAR}-12-01` })
    await settle()
    await as('manager').action('decideAbsence', { absence: own.id, decision: 'approve' })
    await settle()
    const mine = (await as('employee').notifications.list({ limit: 100 })).items.filter((n) => n.record.id === own.id)
    expect(mine).toHaveLength(1)
    // The person reads Polish: the date as Polish writes it, no ISO date.
    expect(mine[0]!.title).toBe(`Twoja nieobecność 1 gru ${YEAR} została zatwierdzona`)
  })
})
