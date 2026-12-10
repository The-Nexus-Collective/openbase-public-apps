import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, company, hr, people, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company('DE')
})

type Line = { year: number; part: string; left: number }
const left = async (year: number, part: string) => (await hr.action<{ lines: Line[] }>('account', { person: people.employee.id })).lines.find((l) => l.year === year && l.part === part)?.left ?? 0

describe('the rest of section 1, 2 and 6', () => {
  it('[S61] HR sets what is left from a day and takes an adjustment back', async () => {
    const set = await hr.action<{ id: string; amount: number }>('adjustAccount', { employment: c.eEmployee, year: 2026, part: 'contractual', setTo: 4, on: '2026-11-02', note: 'Balance agreed with the works council' })
    expect(await left(2026, 'contractual')).toBe(4)
    expect((await hr.collection('ledger').get(set.id)) as unknown).toMatchObject({ on: '2026-11-02', kind: 'adjustment', amount: set.amount })
    await expect(hr.action('adjustAccount', { employment: c.eEmployee, year: 2026, part: 'contractual', setTo: 4, amount: 1, note: 'x' })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('undoAdjustment', { entry: set.id, note: 'x' })).rejects.toMatchObject({ status: 403 })
    await hr.action('undoAdjustment', { entry: set.id, note: 'Entered for the wrong year' })
    expect(await left(2026, 'contractual')).not.toBe(4)
    await expect(hr.action('undoAdjustment', { entry: set.id, note: 'again' })).rejects.toMatchObject({ status: 409 })
    const grant = ((await hr.collection('ledger').list({ where: { employment: c.eEmployee, kind: 'grant' }, limit: 1 })) as { id: string }[])[0]
    if (grant) await expect(hr.action('undoAdjustment', { entry: grant.id, note: 'x' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S61] a changed policy says why', async () => {
    const policy = await hr.action<{ id: string }>('savePolicy', { legalEntity: c.entity, fromYear: 2027, name: 'Standard', negativeDays: 2 })
    await expect(hr.action('savePolicy', { policy: policy.id, legalEntity: c.entity, fromYear: 2027, name: 'Standard', negativeDays: 3 })).rejects.toMatchObject({ status: 400 })
    await hr.action('savePolicy', { policy: policy.id, legalEntity: c.entity, fromYear: 2027, name: 'Standard', negativeDays: 3, changeNote: 'Three days below zero, agreed 2026-12' })
    expect((await hr.collection('policies').get(policy.id)) as unknown).toMatchObject({ negativeDays: 3, changeNote: 'Three days below zero, agreed 2026-12' })
    expect(((await as('employee').collection('policies').get(policy.id)) as { changeNote?: string | null } | null)?.changeNote ?? null).toBeNull()
  })

  it('[S61] a type is offered in some legal entities', async () => {
    await hr.action('saveType', { key: 'c-offsite', name: 'Offsite', counts: 'none', approval: 'none', legalEntities: ['legal-entity@1:00000000-0000-4000-8000-0000000000a1:00000000-0000-4000-8000-0000000000c1'] })
    await expect(as('employee').action('requestAbsence', { type: 'c-offsite', startDate: '2042-03-03', endDate: '2042-03-03' })).rejects.toMatchObject({ status: 400 })
    expect((await as('employee').action<{ types: { key: string }[] }>('account', {})).types.some((x) => x.key === 'c-offsite')).toBe(false)
    await hr.action('saveType', { key: 'c-offsite', legalEntities: [c.entity] })
    const offsite = await as('employee').action<Made>('requestAbsence', { type: 'c-offsite', startDate: '2042-03-03', endDate: '2042-03-03' })
    expect(offsite.id).toBeTruthy()
    await hr.action('saveType', { key: 'c-offsite', legalEntities: [] })
  })

  it('[S61] company leave imports as such', async () => {
    const file = await hr.files.upload(new Blob(['person;type;from;until\nemployee@acme.test;Betriebsferien;2042-12-28;2042-12-30'], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'company-days.csv' }) as FileRef
    const run = await hr.action<{ id: string }>('importStart', { target: 'absences', file })
    await hr.action('importCheck', { run: run.id })
    await settle()
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    const [shutdown] = (await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2042-12-28' }, limit: 1 })) as { type: string; amount: number; state: string }[]
    expect(shutdown).toMatchObject({ type: 'company-leave', amount: 3, state: 'approved' })
  })
})
