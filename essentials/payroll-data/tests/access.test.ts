import { fakeHolder, TEST_EMAILS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../server/index'
import { as, hr, hrCore, people, settle } from './helpers'

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
  await fakeHolder('compensation@1', { records: [{ employment: job.employeeJob, validFrom: '2020-01-01', amount: { amount: '3100.00', currency: 'EUR' }, interval: 'month', paymentsPerYear: 12 }] })
  await hr.action('saveMasterData', { employment: job.employeeJob, area: 'bank', validFrom: '2026-01-01', values: { iban: 'DE89370400440532013000' } })
})

describe('payroll per legal entity and advisors (section 13)', () => {
  it('[S61] someone named for the German legal entity’s payroll works on it, and on nothing else', async () => {
    await expect(as('manager').action('saveTeam', { legalEntity: job.de, kind: 'payroll', people: [people.manager.id] })).rejects.toMatchObject({ status: 403 })
    await hr.action('saveTeam', { legalEntity: job.de, kind: 'payroll', people: [people.manager.id] })
    await settle()
    expect(await as('manager').action('myAccess', {})).toMatchObject({ admin: false, payroll: false, teams: [expect.objectContaining({ legalEntity: job.de, kind: 'payroll' })] })
    const { items } = await as('manager').action<{ items: { ref: string }[] }>('legalEntityList', {})
    expect(items.map((e) => e.ref)).toEqual([job.de])
    // The record written before the team was named is stamped now: the platform lets them read it.
    expect(await as('manager').collection('records').list({ where: { employment: job.employeeJob }, limit: 5 })).toEqual([expect.objectContaining({ area: 'bank' })])
    await as('manager').action('saveMasterData', { employment: job.employeeJob, area: 'category', validFrom: '2026-01-01', values: { category: 'de.regular' } })
    await expect(as('manager').action('saveMasterData', { employment: job.colleagueJob, area: 'category', validFrom: '2026-01-01', values: { category: 'pl.employment' } })).rejects.toMatchObject({ status: 403 })
    await as('manager').action('monthOverview', { legalEntity: job.de, month: '2026-06' })
    await expect(as('manager').action('monthOverview', { legalEntity: job.pl, month: '2026-06' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S62] the accounting office, invited as a guest, reads the closed months and makes their files, nothing open and nothing else', async () => {
    const invited = await hr.action<{ person: string; guest: boolean }>('inviteAdvisor', { legalEntity: job.de, email: TEST_EMAILS.guest })
    expect(invited).toEqual({ person: people.guest.id, guest: true })
    await settle()
    await expect(as('guest').action('monthOverview', { legalEntity: job.de, month: '2026-06' })).rejects.toMatchObject({ status: 403 })
    await expect(as('guest').action('makeExport', { legalEntity: job.de, month: '2026-06', kind: 'pay' })).rejects.toMatchObject({ status: 403 })
    await hr.action('closeMonth', { legalEntity: job.de, month: '2026-06' })
    expect(await as('guest').action<{ data: { state: string; people: unknown[] } }>('monthOverview', { legalEntity: job.de, month: '2026-06' })).toMatchObject({ data: { state: 'closed', people: [expect.anything()] } })
    expect(await as('guest').action('makeExport', { legalEntity: job.de, month: '2026-06', kind: 'pay', language: 'pl' })).toMatchObject({ status: 'final' })
    const { items } = await as('guest').action<{ items: { kind: string; status: string }[] }>('listExports', { legalEntity: job.de })
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'pay', status: 'final' })]))
    await expect(as('guest').action('listExports', { legalEntity: job.pl })).rejects.toMatchObject({ status: 403 })
    await expect(as('guest').action('masterData', { employment: job.employeeJob })).rejects.toMatchObject({ status: expect.any(Number) })
    expect(await as('guest').collection('records').list({ limit: 5 })).toEqual([])
  })

  it('[S63] a payroll admin holds an employment’s records; the nightly purge keeps what its period still covers', async () => {
    await expect(as('manager').action('holdRecords', { employment: job.employeeJob, note: 'Audit' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('holdRecords', { employment: job.employeeJob, note: ' ' })).rejects.toMatchObject({ status: 400 })
    await hr.action('holdRecords', { employment: job.employeeJob, note: 'Social security audit 2027' })
    await hr.triggers.fire('purge')
    await settle()
    expect((await hr.collection('records').list({ where: { employment: job.employeeJob }, limit: 10 })).length).toBeGreaterThan(0)
  })

  it('[S64] the API offers the reads a payroll provider needs, with a key that runs as the key’s person', () => {
    const contracts = (worker as unknown as { __openbaseManifest: { actionContracts: Record<string, { api?: boolean }> } }).__openbaseManifest.actionContracts
    for (const name of ['legalEntityList', 'lawValues', 'masterData', 'payrollPeople', 'closeList', 'monthOverview', 'personMonth', 'listExports']) expect(contracts[name]?.api, name).toBe(true)
    expect(contracts.closeMonth?.api).toBeUndefined()
    expect(contracts.saveMasterData?.api).toBeUndefined()
  })
})
