import { beforeAll, describe, expect, it } from 'vitest'
import { approve, asked, goneFrom, matches, namesNobody, plan, reassign, resolve, substitute } from '../shared/rules'
import { contractApprovers, type ContractItem, type ContractReader } from '../shared/sources'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { allowCaller, as, ask, people, person, policy, settle, type Decided } from './helpers'

beforeAll(allowCaller)

/** HR Core as approval@1's reader sees it: a person, their manager, a team with leads (ADR 0007). */
function hrCore(): ContractReader {
  const items: ContractItem[] = [
    { ref: 'employee@1:hr:ada', format: 'employee@1', state: 'active', account: 'ada-account' },
    { ref: 'employee@1:hr:boss', format: 'employee@1', state: 'active', account: 'boss-account' },
    { ref: 'employee@1:hr:lead', format: 'employee@1', state: 'active', account: 'lead-account' },
    { ref: 'employee@1:hr:co', format: 'employee@1', state: 'active', account: null },
    { ref: 'team@1:hr:sales', format: 'team@1', state: null, lead: 'employee@1:hr:lead', coLead: 'employee@1:hr:co' },
    { ref: 'employment@1:hr:old', format: 'employment@1', state: 'left', employee: 'employee@1:hr:ada', manager: 'employee@1:hr:lead' },
    { ref: 'employment@1:hr:now', format: 'employment@1', state: 'active', employee: 'employee@1:hr:ada', manager: 'employee@1:hr:boss', team: 'team@1:hr:sales' },
  ]
  return {
    get: async (ref) => items.find((i) => i.ref === ref) ?? null,
    list: async (format, query) => ({ items: items.filter((i) => i.format === format && Object.entries(query.where ?? {}).every(([k, v]) => i[k] === v)) }),
  }
}

const none: ContractReader = { get: async () => null, list: async () => ({ items: [] }) }

describe('approvers from contracts', () => {
  it('[S25] the manager of the subject’s running employment and the leads of its team are asked, read through each employee’s account; without a holder nobody', async () => {
    const hr = hrCore()
    expect(await contractApprovers(hr, 'manager', 'ada-account', [])).toEqual(['boss-account'])
    expect(await contractApprovers(hr, 'teamLead', 'ada-account', [])).toEqual(['lead-account'])
    expect(await contractApprovers(hr, 'teamCoLead', 'ada-account', [])).toEqual([])
    expect(await contractApprovers(hr, 'teamDeputyLead', 'ada-account', [])).toEqual([])
    expect(await contractApprovers(hr, 'manager', 'ada-account', ['employment@1:hr:old'])).toEqual(['lead-account'])
    expect(await contractApprovers(hr, 'manager', 'someone-else', [])).toEqual([])
    expect(await contractApprovers(none, 'manager', 'ada-account', ['employment@1:hr:now'])).toEqual([])
    const refusing: ContractReader = { get: async () => Promise.reject(new Error('forbidden')), list: async () => Promise.reject(new Error('forbidden')) }
    expect(await contractApprovers(refusing, 'teamLead', 'ada-account', [])).toEqual([])
  })

  it('[S26] the rules of a step: conditions compare attributes, approvals count for substitutes, the excluded never stay', () => {
    expect(matches(undefined, {})).toBe(true)
    expect(matches({ attribute: 'days', op: 'above', value: 5 }, { days: 6 })).toBe(true)
    expect(matches({ attribute: 'days', op: 'above', value: 5 }, { days: 5 })).toBe(false)
    expect(matches({ attribute: 'days', op: 'atLeast', value: 5 }, { days: 5 })).toBe(true)
    expect(matches({ attribute: 'type', op: 'equals', value: 'holiday' }, { type: 'holiday' })).toBe(true)
    expect(matches({ attribute: 'type', op: 'equals', value: 'holiday' }, {})).toBe(false)
    expect(resolve([['a', 'b'], ['b', 'me']], ['me'])).toEqual(['a', 'b'])
    const step = substitute(plan({ mode: 'all', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }, ['a', 'b'], ['x']), [{ from: 'a', to: 's' }, { from: 'a', to: 'me' }, { from: 'z', to: 'q' }], ['me']).step
    expect(asked(step)).toEqual(['a', 'b', 's'])
    const bySub = approve(step, 's')!
    expect(bySub.done).toBe(false)
    expect(asked(bySub.step)).toEqual(['b'])
    expect(approve(bySub.step, 'a')).toBeNull()
    expect(approve(bySub.step, 'b')!.done).toBe(true)
    expect(approve({ ...step, escalated: true }, 'x')!.done).toBe(true)
  })
})

describe('approvers who left', () => {
  it('[S29] an approver who is no longer a member is dropped and the step asks its sources again, or escalates when they name nobody; nobody outside the workspace is asked', async () => {
    const step = substitute(plan({ mode: 'all', sources: [], escalation: [], remindAfter: 2, escalateAfter: 5 }, ['a', 'b'], ['x']), [{ from: 'a', to: 's' }], []).step
    const done = approve(step, 'b')!.step
    expect(goneFrom(done, (p) => p !== 'a')).toEqual(['a'])
    const again = reassign(done, ['b', 'c'], ['a'])
    expect(again.approvers).toEqual(['b', 'c'])
    expect(again.covered).toEqual(['b'])
    expect(again.substitutes).toEqual({})
    expect(asked(again)).toEqual(['c'])
    expect(namesNobody(reassign(done, [], ['a', 'b', 'x']))).toBe(true)

    const kind = await policy([{ sources: [person('guest')] }])
    const made = await ask({ kind })
    expect(made.approvers).not.toContain(people.guest.id)
    expect(made.approvers).toContain(people.admin.id)
  })
})

describe('approvers from HR Core', () => {
  it('[S30] a request whose steps name the manager and the team lead asks them as HR Core holds them, through employee@1, employment@1 and team@1', async () => {
    const staff = await fakeHolder('employee@1', {
      records: [
        { firstName: 'Mia', lastName: 'Member', account: people.member.id },
        { firstName: 'Max', lastName: 'Manager', account: people.manager.id },
        { firstName: 'Cleo', lastName: 'Colleague', account: people.colleague.id },
      ],
    })
    const [mia, max, cleo] = staff.refs as [string, string, string]
    const teams = await fakeHolder('team@1', { records: [{ name: 'Sales', kind: 'team', lead: cleo }] })
    const [sales] = teams.refs as [string]
    const jobs = await fakeHolder('employment@1', { records: [{ employee: mia, legalEntity: `legal-entity@1:${crypto.randomUUID()}:${crypto.randomUUID()}`, startDate: '2024-01-01', manager: max, team: sales }] })
    const [job] = jobs.refs as [string]
    // Approvals does not ask for legal-entity@1, so the employment names one no holder of this test answers for.

    const kind = await policy([{ sources: [{ type: 'manager' }] }, { sources: [{ type: 'teamLead' }] }])
    // The subject is not the one other tests ask about, so their requests still find no holder's records.
    const about = { subject: people.member.id, requestedBy: people.member.id }
    const made = await ask({ kind, records: [job], ...about })
    expect(made.approvers).toEqual([people.manager.id])
    const first = await as('manager').action<Decided>('decide', { approval: made.id, decision: 'approve' })
    await settle()
    expect(first.step).toBe(2)
    expect(first.approvers).toEqual([people.colleague.id])
    expect((await as('colleague').action<Decided>('decide', { approval: made.id, decision: 'approve' })).state).toBe('approved')
    await settle()

    const bySubject = await ask({ kind, ...about })
    expect(bySubject.approvers).toEqual([people.manager.id])
  })
})
