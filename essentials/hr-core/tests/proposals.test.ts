import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, day, hire, hr, people, personOf, settle, unique, week } from './helpers'

type Proposal = { id: string; area: string; state: string; reason?: string | null; note?: string | null; decidedBy?: string | null; approval?: string | null; changes?: Record<string, unknown> | null; readers?: string[] }
type Proposed = { proposal: Proposal }
type Call = { action: string; input: Record<string, unknown> }

const APPROVAL = '7c0ffee0-0000-4000-8000-0000000000a1'
const employee = as('employee')
const colleague = as('colleague')

let entity = ''
let mine: { id: string; employee: string } = { id: '', employee: '' }

const settings = (patch: Record<string, unknown>) => hr.action('saveLegalEntity', { legalEntity: entity, ...patch })
const proposal = async (id: string) => (await hr.collection('proposals').get(id)) as unknown as Proposal

/** Approvals as a fake holder: it answers a request with a pending approval, whose record then names the proposal. */
async function approvals(target?: string, extra: Record<string, unknown> = {}) {
  return fakeHolder('approval@1', {
    records: target ? [{ id: APPROVAL, subject: people.employee.id, kind: 'working-time', title: 'x', target, ...extra }] : [],
    answers: { request: { result: { id: APPROVAL, state: 'pending' } }, withdraw: { result: { id: APPROVAL, state: 'withdrawn' } } },
  })
}

const requests = async (fake: { calls: () => Promise<unknown> }) => ((await fake.calls()) as Call[]).filter((c) => c.action === 'request')

beforeAll(async () => {
  mine = await personOf('employee')
  entity = ((await hr.collection('employments').get(mine.id)) as { legalEntity: string }).legalEntity
})

afterAll(async () => {
  await settings({ selfContact: null, selfDetails: null, selfWorkingTime: null, approveOrgChanges: null })
  await settle()
})

describe('proposed changes', () => {
  it('[S138] without the Approvals app a proposal needing approval waits for HR, and HR’s own org change goes ahead', async () => {
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(30), ...week(6) })
    await settle()
    expect(await proposal(asked.proposal.id)).toMatchObject({ area: 'workingTime', state: 'declined', reason: 'noApprovals' })

    await settings({ approveOrgChanges: true })
    const planned = await hr.action<Proposed>('assign', { employment: mine.id, validFrom: day(31), jobTitle: unique('Analyst') })
    await settle()
    expect(await proposal(planned.proposal.id)).toMatchObject({ area: 'org', state: 'applied', reason: 'noApprovals' })
    await settings({ approveOrgChanges: false })
  })

  it('[S139] a person proposes their working time; the manager’s approval applies it, nothing changes before', async () => {
    const fake = await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(40), ...week(6), language: 'de' })
    await settle()
    const [call] = await requests(fake)
    expect(call?.input).toMatchObject({ subject: people.employee.id, requestedBy: people.employee.id, kind: 'working-time', target: asked.proposal.id, fallback: [{ mode: 'any', sources: [{ type: 'manager' }] }] })
    expect(String(call?.input.title)).toContain('Arbeitszeit')
    expect((call?.input.summary as { label: string; value: string }[]).find((l) => l.label === 'Montag')?.value).toContain('6')
    expect((await hr.collection('workingTimes').list({ where: { employment: mine.id, validFrom: day(40) } })).length).toBe(0)

    const decided = await approvals(asked.proposal.id, { decidedBy: people.manager.id })
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    expect(await proposal(asked.proposal.id)).toMatchObject({ state: 'applied', decidedBy: people.manager.id })
    const [entry] = await hr.collection('workingTimes').list({ where: { employment: mine.id, validFrom: day(40) } })
    expect(entry).toMatchObject({ hoursMon: 6, weeklyHours: 30 })
  })

  it('[S140] a rejected proposal changes nothing and keeps the reason; a second one of the same kind waits only after the first is closed', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(50), ...week(5) })
    await expect(employee.action('proposeWorkingTime', { employment: mine.id, validFrom: day(51), ...week(4) })).rejects.toMatchObject({ status: 409 })
    await settle()
    const decided = await approvals(asked.proposal.id, { decidedBy: people.manager.id, note: 'Team is short then' })
    await decided.raise('rejected', decided.refs[0]!)
    await settle()
    expect(await proposal(asked.proposal.id)).toMatchObject({ state: 'declined', note: 'Team is short then' })
    expect((await hr.collection('workingTimes').list({ where: { employment: mine.id, validFrom: day(50) } })).length).toBe(0)
  })

  it('[S141] personal details with approval: health values never reach the request, lines are confidential, sharing the birthday never waits', async () => {
    await settings({ selfDetails: 'approval' })
    const fake = await approvals()
    const asked = await employee.action<Proposed>('savePersonalDetails', { employee: mine.employee, privateCity: 'Kraków', nationality: 'IN', disabilityDegree: 50, shareBirthday: true, language: 'pl' })
    await settle()
    const [call] = await requests(fake)
    const lines = call?.input.summary as { label: string; value: string; confidential?: boolean }[]
    expect(lines.every((l) => l.confidential)).toBe(true)
    expect(JSON.stringify(lines)).not.toContain('50')
    expect(lines.find((l) => l.label === 'Niepełnosprawność')?.value).toContain('HR Core')
    // OPEN-229: a country reads as its name in the approver's language, not as its code.
    expect(lines.find((l) => l.label === 'Obywatelstwo')?.value).toMatch(/→ Indie$/)
    const [details] = await hr.collection('personalDetails').list({ where: { employee: mine.employee }, limit: 1 })
    expect(details).toMatchObject({ shareBirthday: true })
    expect(details?.privateCity ?? null).not.toBe('Kraków')

    const decided = await approvals(asked.proposal!.id)
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    const [after] = await hr.collection('personalDetails').list({ where: { employee: mine.employee }, limit: 1 })
    expect(after).toMatchObject({ privateCity: 'Kraków', nationality: 'IN', disabilityDegree: 50 })
    await settings({ selfDetails: null })
  })

  it('[S142] a person changes how they are called and their work phone at once by default, never more, and not at all where only HR may', async () => {
    const done = await employee.action<Proposed>('updatePerson', { employee: mine.employee, workPhone: '+48 12 3456789' })
    await settle()
    expect(await proposal(done.proposal.id)).toMatchObject({ area: 'contact', state: 'applied', reason: 'direct' })
    expect(await hr.collection('employees').get(mine.employee)).toMatchObject({ workPhone: '+48 12 3456789' })
    await expect(employee.action('updatePerson', { employee: mine.employee, workEmail: 'me@example.com' })).rejects.toMatchObject({ status: 403 })
    await settings({ selfContact: 'hr' })
    await expect(employee.action('updatePerson', { employee: mine.employee, displayName: 'Testy' })).rejects.toMatchObject({ status: 403 })
    await settings({ selfContact: null })
  })

  it('[S143] whoever proposed it withdraws it, and the request in Approvals is withdrawn too', async () => {
    const fake = await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(60), ...week(7) })
    await settle()
    await expect(colleague.action('withdrawProposal', { proposal: asked.proposal.id })).rejects.toBeTruthy()
    await employee.action('withdrawProposal', { proposal: asked.proposal.id, note: 'Changed my mind' })
    await settle()
    expect(await proposal(asked.proposal.id)).toMatchObject({ state: 'withdrawn', note: 'Changed my mind' })
    expect(((await fake.calls()) as Call[]).some((c) => c.action === 'withdraw')).toBe(true)
  })

  it('[S144] a proposal is read by the person who made it and by HR', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(70), ...week(7) })
    await settle()
    expect(await employee.collection('proposals').get(asked.proposal.id)).toMatchObject({ area: 'workingTime' })
    expect(await hr.collection('proposals').get(asked.proposal.id)).toMatchObject({ area: 'workingTime' })
    expect((await employee.action<{ open: { id: string }[]; modes: Record<string, string> | null }>('personProposals', { employee: mine.employee })).open.map((p) => p.id)).toContain(asked.proposal.id)
    await employee.action('withdrawProposal', { proposal: asked.proposal.id })
    await settle()
  })

  it('[S147] a colleague reads nobody else’s proposals', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(75), ...week(7) })
    await settle()
    expect(await colleague.collection('proposals').get(asked.proposal.id)).toBeNull()
    await expect(colleague.action('personProposals', { employee: mine.employee })).rejects.toMatchObject({ status: 404 })
    await employee.action('withdrawProposal', { proposal: asked.proposal.id })
    await settle()
  })

  it('[S145] where the legal entity wants org changes approved, HR’s change waits for approval and a bulk change is refused', async () => {
    await settings({ approveOrgChanges: true })
    const fake = await approvals()
    const title = unique('Lead')
    const planned = await hr.action<Proposed>('assign', { employment: mine.id, validFrom: day(80), jobTitle: title })
    await settle()
    expect(planned.proposal.area).toBe('org')
    const [call] = await requests(fake)
    expect(call?.input).toMatchObject({ kind: 'org-change', subject: people.employee.id, fallback: [{ sources: [{ type: 'manager' }] }] })
    expect((await hr.collection('orgAssignments').list({ where: { employment: mine.id, validFrom: day(80) } })).length).toBe(0)
    await expect(hr.action('bulkAssign', { employments: [mine.id], validFrom: day(81), jobTitle: 'X' })).rejects.toMatchObject({ status: 409 })

    const decided = await approvals(planned.proposal.id)
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    const [entry] = await hr.collection('orgAssignments').list({ where: { employment: mine.id, validFrom: day(80) } })
    expect(entry).toMatchObject({ jobTitle: title })
    await settings({ approveOrgChanges: false })
  })

  it('[S171] an org change with pay waits as one: HR without the pay right does not read it, approvers read pay confidentially, approved both take effect from the date', async () => {
    await settings({ approveOrgChanges: true })
    await hr.action('setPay', { employment: mine.id, validFrom: day(84), amount: { amount: '4000', currency: 'EUR' }, interval: 'month' })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR ohne Lohn'), people: [people.member.id], legalEntities: [entity] })
    try {
      await settle()
      const fake = await approvals()
      const title = unique('Senior')
      const planned = await hr.action<Proposed>('assign', { employment: mine.id, validFrom: day(85), jobTitle: title, payAmount: { amount: '4400', currency: 'EUR' }, payReason: 'promotion', language: 'de' })
      await settle()
      expect(planned.proposal.readers ?? []).not.toContain(people.member.id)
      expect(await as('member').collection('proposals').get(planned.proposal.id)).toBeNull()
      const [call] = await requests(fake)
      expect(call?.input).toMatchObject({ kind: 'org-change', attributes: { pay: 'yes', payChange: 10 } })
      const lines = (call?.input.summary ?? []) as { label: string; value: string; confidential?: boolean }[]
      expect(lines.find((l) => l.label === 'Grundgehalt')).toMatchObject({ confidential: true })
      expect(lines.find((l) => l.label === 'Grundgehalt')?.value).toContain('→')
      expect(lines.find((l) => l.label === 'Stelle')?.confidential).toBeFalsy()
      expect(await hr.collection('payEntries').list({ where: { employment: mine.id, validFrom: day(85) } })).toEqual([])

      const decided = await approvals(planned.proposal.id)
      await decided.raise('approved', decided.refs[0]!)
      await settle()
      expect(await proposal(planned.proposal.id)).toMatchObject({ state: 'applied' })
      const [entry] = await hr.collection('orgAssignments').list({ where: { employment: mine.id, validFrom: day(85) } })
      expect(entry).toMatchObject({ jobTitle: title })
      const [pay] = await hr.collection('payEntries').list({ where: { employment: mine.id, validFrom: day(85) } })
      expect(pay).toMatchObject({ amount: { amount: '4400.00', currency: 'EUR' }, reason: 'promotion', interval: 'month' })

      const plain = await hr.action<Proposed>('assign', { employment: mine.id, validFrom: day(86), jobTitle: unique('Lead') })
      await settle()
      expect(plain.proposal.readers).toContain(people.member.id)
      expect((await requests(fake)).at(-1)?.input).toMatchObject({ attributes: { pay: 'no' } })
      await hr.action('withdrawProposal', { proposal: plain.proposal.id })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settings({ approveOrgChanges: false })
      await settle()
    }
  })

  it('[S174] the history names who proposed a change and who approved it, with what changed; only HR of the person reads it', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(97), ...week(7) })
    await settle()
    const decided = await approvals(asked.proposal.id, { decidedBy: people.manager.id })
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    type Change = { id: string; state: string; requestedBy: string; decidedBy: string | null; decidedAt: string | null; requestedAt: string; lines: { label: string; value: string }[] }
    const { changes } = await hr.action<{ changes: Change[] }>('proposalHistory', { employee: mine.employee, language: 'de' })
    const change = changes.find((c) => c.id === asked.proposal.id)
    expect(change).toMatchObject({ state: 'applied', requestedBy: people.employee.id, decidedBy: people.manager.id })
    expect(change?.decidedAt).toBeTruthy()
    expect(change?.lines.find((l) => l.label === 'Montag')?.value).toContain('7')
    await expect(employee.action('proposalHistory', { employee: mine.employee })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('proposalHistory', { employee: mine.employee })).rejects.toMatchObject({ status: 404 })
  })

  it('[S148] nobody moves a proposal by hand: not the person, not a colleague', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(90), ...week(7) })
    await settle()
    for (const transition of ['apply', 'decline', 'fail'] as const) await expect(employee.collection('proposals').transition(asked.proposal.id, transition)).rejects.toBeTruthy()
    await expect(colleague.collection('proposals').transition(asked.proposal.id, 'withdraw')).rejects.toBeTruthy()
    expect(await proposal(asked.proposal.id)).toMatchObject({ state: 'inApproval' })
    await employee.action('withdrawProposal', { proposal: asked.proposal.id })
    await settle()
  })

  it('[S149] an approved change that no longer fits fails with the reason, and what HR planned stays', async () => {
    await approvals()
    const asked = await employee.action<Proposed>('proposeWorkingTime', { employment: mine.id, validFrom: day(95), ...week(5) })
    await settle()
    await hr.action('setWorkingTime', { employment: mine.id, validFrom: day(95), ...week(8) })
    const decided = await approvals(asked.proposal.id)
    await decided.raise('approved', decided.refs[0]!)
    await settle()
    const failed = await proposal(asked.proposal.id)
    expect(failed.state).toBe('failed')
    expect(failed.note).toContain(day(95))
    const [entry] = await hr.collection('workingTimes').list({ where: { employment: mine.id, validFrom: day(95) } })
    expect(entry).toMatchObject({ hoursMon: 8 })
  })

  it('[S146] a person without HR rights proposes nothing for someone else', async () => {
    const other = await hire({ firstName: 'Ola', lastName: unique('Nowak'), startDate: day(-30) })
    await expect(employee.action('proposeWorkingTime', { employment: other.id, validFrom: day(10), ...week(8) })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('updatePerson', { employee: other.employee, workPhone: '+48 12 0000000' })).rejects.toMatchObject({ status: 404 })
  })
})
