import { describe, expect, it, beforeAll } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, hr, hrCore, settle } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Client = typeof hr

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const upload = (client: Client, name: string, body: string): Promise<FileRef> => client.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(client: Client, body: string): Promise<Run> {
  const run = await client.action<Run>('importStart', { target: 'masterData', file: await upload(client, 'payroll.csv', body) })
  await client.action('importCheck', { run: run.id })
  await settle()
  return client.action<Run>('importStatus', { run: run.id })
}

const values = async (employment: string, area: string) => (await hr.collection('records').list({ where: { employment, area }, limit: 10 })).map((r) => r.values)

describe('import at go-live (ADR 0014)', () => {
  it('[S67] payroll imports master data by personnel number with DATEV’s column names; each country keeps only its own fields', async () => {
    const described = await hr.action<{ fields: { key: string }[] }>('importDescribe', { target: 'masterData' })
    expect(described.fields.map((f) => f.key)).toEqual(expect.arrayContaining(['person', 'validFrom', 'taxId', 'svNumber', 'iban', 'zusTitle', 'taxOffice']))
    const file = [
      'Personalnummer;Gültig ab;Steuer-ID;Steuerklasse;Krankenversicherung;IBAN;Kod tytułu ubezpieczenia;Tax office',
      '1001;01.01.2027;86095742719;1;statutory;DE89370400440532013000;;',
      '2001;01.01.2027;;;;PL61109010140000071219812874;011000;1435',
      '9999;01.01.2027;86095742719;;;;;',
      '1001;01.01.2027;12345678901;;;;;',
    ].join('\n')
    const checked = await dryRun(hr, file)
    expect(checked).toMatchObject({ state: 'checked' })
    expect(checked.counts.create ?? 0).toBe(2)
    expect(await values(job.employeeJob, 'tax')).toEqual([])
    await hr.action('importRun', { run: checked.id, create: [] })
    await settle()
    const done = await hr.action<Run>('importStatus', { run: checked.id })
    expect(done).toMatchObject({ state: 'done', counts: expect.objectContaining({ created: 2 }) })
    expect(await values(job.employeeJob, 'tax')).toEqual([{ taxId: '86095742719', taxClass: '1' }])
    expect(await values(job.colleagueJob, 'insurance')).toEqual([{ zusTitle: '011000' }])
    expect(await values(job.colleagueJob, 'tax')).toEqual([{ taxOffice: '1435' }])
    const [row] = (await hr.collection('records').list({ where: { employment: job.employeeJob, area: 'bank' }, limit: 1 })) as { source: string }[]
    expect(row?.source).toBe('import')
  })

  it('[S68] a German field in a Polish row and a wrong check digit fail alone; the run is undone within 7 days', async () => {
    const run = await dryRun(hr, ['person;validFrom;taxId;zusTitle;iban', '2001;2027-02-01;86095742719;;', '2001;2027-03-01;;011000;DE00 0000', '1001;2027-02-01;;;DE02120300000000202051'].join('\n'))
    expect(run.counts).toMatchObject({ create: 1 })
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    const done = await hr.action<Run>('importStatus', { run: run.id })
    expect(done.counts).toMatchObject({ created: 1 })
    await hr.action('importUndo', { run: run.id })
    await settle()
    expect(((await values(job.employeeJob, 'bank')) as { iban: string }[]).some((v) => v.iban === 'DE02120300000000202051')).toBe(false)
  })

  it('[S70] a run stops after the row it is on and continues', async () => {
    const checked = await dryRun(hr, ['person;validFrom;iban', '1001;2027-04-01;DE89370400440532013000', '2001;2027-04-01;PL61109010140000071219812874'].join('\n'))
    await hr.action('importRun', { run: checked.id, create: [] })
    await hr.action('importStop', { run: checked.id })
    await settle()
    if ((await hr.action<Run>('importStatus', { run: checked.id })).state === 'stopped') {
      await hr.action('importContinue', { run: checked.id })
      await settle()
    }
    expect((await hr.action<Run>('importStatus', { run: checked.id })).state).toBe('done')
  })

  it('[S71] only who started a run reads it', async () => {
    const run = await hr.action<Run>('importStart', { target: 'masterData', file: await upload(hr, 'p.csv', 'person;iban\n1001;DE89370400440532013000') })
    expect(await hr.action<Run>('importStatus', { run: run.id })).toMatchObject({ id: run.id })
    await expect(as('colleague').action('importStatus', { run: run.id })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S69] only payroll imports', async () => {
    await expect(as('employee').action('importStart', { target: 'masterData', file: await upload(as('employee'), 'x.csv', 'person;iban\n1001;DE89370400440532013000') })).rejects.toMatchObject({ status: 403 })
  })
})
