import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, people, type Company } from './helpers'

type Saved = { id: string; name: string; owner: string; kind: string; template: string | null; settings: Record<string, unknown>; sharedWith: string[] | null }
type Ran = { kind: string; settings: Record<string, unknown>; result: Record<string, unknown> }

const member = as('member')
const manager = as('manager')

let c: Company
beforeAll(async () => {
  c = await company()
})

describe('saved reports', () => {
  it('[S12] a template runs as of a day, its timeframe counted back from that day', async () => {
    const ran = await hr.action<Ran>('runReport', { template: 'turnover', date: '2025-12-31' })
    expect(ran).toMatchObject({ kind: 'trend', settings: { period: 'last12Months' }, result: { from: '2025-01-01', until: '2025-12-31', hires: 1, exits: 1 } })
    const exits = await hr.action<Ran>('runReport', { template: 'exits', date: '2025-12-31' })
    expect((exits.result as { changes: { name: string }[] }).changes.map((x) => x.name)).toEqual(['Cy Chen'])
    await expect(hr.action('runReport', { template: 'salaryBands' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S13] someone saves a report with their settings, keeps only what the app knows, and runs it later', async () => {
    const saved = await hr.action<Saved>('saveReport', {
      name: '  Sales headcount  ',
      kind: 'snapshot',
      template: 'headcount',
      settings: { groupBy: 'location', filter: { team: c.sales, colour: 'red' }, salary: true },
    })
    expect(saved).toMatchObject({ name: 'Sales headcount', owner: people.admin.id, kind: 'snapshot', template: 'headcount' })
    expect(Object.keys(saved.settings).sort()).toEqual(['filter', 'groupBy'])
    const ran = await hr.action<Ran>('runReport', { report: saved.id, date: '2025-10-01' })
    expect(ran.result).toMatchObject({ headcount: 2, groups: [{ label: 'Berlin', headcount: 1 }, { label: 'London', headcount: 1 }] })
    await expect(hr.action('saveReport', { name: '   ', kind: 'trend' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S14][S23] a report is the saver’s own until they share it; only they change or delete it', async () => {
    const saved = await hr.action<Saved>('saveReport', { name: 'Exits this year', kind: 'changes', settings: { period: 'thisYear', kinds: ['left'] } })
    expect(await member.collection('reports').get(saved.id)).toBeNull()
    await expect(member.action('runReport', { report: saved.id })).rejects.toMatchObject({ status: 404 })
    const shared = await hr.action<Saved>('saveReport', { report: saved.id, name: 'Exits this year', kind: 'changes', settings: saved.settings, sharedWith: [people.member.id, people.admin.id] })
    // The saver is never on the list of those it is shared with.
    expect(shared.sharedWith).toEqual([people.member.id])
    expect((await member.collection('reports').get(saved.id))?.name).toBe('Exits this year')
    expect(await manager.collection('reports').get(saved.id)).toBeNull()
    await expect(member.action('saveReport', { report: saved.id, name: 'Mine now', kind: 'changes' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('deleteReport', { report: saved.id })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('deleteReport', { report: saved.id })).toEqual({ deleted: true })
    expect(await member.collection('reports').get(saved.id)).toBeNull()
  })
})
