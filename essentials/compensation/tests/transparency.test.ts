import { beforeEach, describe, expect, it } from 'vitest'
import { PACKS, problemsOf, rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor, type Duty } from '../shared/duties'
import { fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { as, clean, eur, hr, hrCore, people } from './helpers'

type Policy = { id: string; legalEntity: string; criteria: string; published: boolean; publishedOn: string | null }
type Mine = { legalEntity: string; jobName: string | null; band: { min: { amount: string } } | null; standing: string; ranges: { id: string }[] }
type Data = { hr: boolean; mine: Mine[]; ranges: { legalEntity: string; bands: { id: string }[] }[]; today: string | null; entities: { ref: string; name: string; country: string; headcount: number; duties: Duty[] }[]; policies: Policy[]; rangeApps: string[] }

const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
const duties = (country: string, headcount: number, day: string) => Object.fromEntries(dutiesFor(country, headcount, day, valuesFor(country), rowsFor(country)).map((d) => [d.key, d]))

beforeEach(async () => {
  await clean()
})

describe('country packs and duties', () => {
  it('[S21] each legal entity gets the duties of its country packs and headcount, with the source and whether it is law or only the Directive', async () => {
    for (const pack of Object.values(PACKS)) expect(problemsOf(pack)).toEqual([])
    for (const row of PACKS.EU!.values) {
      if (row.basis === 'default') expect(row.note).toContain('Not law')
      else expect(row).toMatchObject({ basis: 'directive', note: expect.stringContaining('Directive, not national law') })
    }

    const de = duties('DE', 240, '2026-12-10')
    expect(de.requestDe).toMatchObject({ applies: 'yes', basis: 'law', params: { threshold: 200, months: 3, minOtherSex: 6 }, source: expect.stringContaining('EntgTranspG') })
    expect(de.requestDirective).toMatchObject({ applies: 'yes', basis: 'directive', params: { months: 2 } })
    expect(de.report).toMatchObject({ applies: 'yes', params: { every: 3, due: '2027-06-07', year: 2026 } })
    expect(de.jointAssessment).toMatchObject({ applies: 'yes', params: { percent: 5, months: 6 } })
    expect(duties('DE', 200, '2026-12-10').requestDe).toMatchObject({ applies: 'no' })
    expect(duties('DE', 300, '2026-12-10').report).toMatchObject({ params: { every: 1 } })
    expect(duties('DE', 120, '2026-12-10').report).toMatchObject({ params: { every: 3, due: '2031-06-07', year: 2030 } })

    const pl = duties('PL', 40, '2026-12-10')
    expect(pl.progression).toMatchObject({ applies: 'option', params: { below: 50 } })
    expect(pl.report).toMatchObject({ applies: 'voluntary' })
    expect(pl.jointAssessment).toBeUndefined()
    expect(pl.payRegulationPl).toMatchObject({ applies: 'onRequest', basis: 'law' })
    expect(pl.applicantInfoPl).toMatchObject({ applies: 'yes', source: expect.stringContaining('18³ᶜᵃ') })
    expect(duties('PL', 60, '2026-12-10').payRegulationPl).toMatchObject({ applies: 'yes' })
    expect(duties('PL', 60, '2025-12-23').applicantInfoPl).toBeUndefined()
    expect(dutiesFor('PL', 60, '2025-12-23', valuesFor('PL'), rowsFor('PL'))).toEqual([])
    expect(duties('FR', 60, '2026-12-10')).toMatchObject({ requestDirective: { applies: 'yes' } })
    expect(duties('FR', 60, '2026-12-10').requestDe).toBeUndefined()

    const core = await hrCore([
      { first: 'Ada', last: 'Berlin', job: 0 },
      { first: 'Ben', last: 'Berlin', job: 0 },
      { first: 'Cem', last: 'Left', job: 0, exitDate: '2025-01-31' },
      { first: 'Dora', last: 'Warsaw', job: 2, entity: 1 },
    ])
    const data = await hr.action<Data>('transparencyData', {})
    const acme = data.entities.find((e) => e.ref === core.entities[0])!
    expect(acme).toMatchObject({ country: 'DE', headcount: 2 })
    expect(acme.duties.find((d) => d.key === 'requestDe')).toMatchObject({ applies: 'no' })
    expect(data.entities.find((e) => e.ref === core.entities[1])).toMatchObject({ country: 'PL', headcount: 1 })
    expect(await as('member').action<Data>('transparencyData', {})).toMatchObject({ hr: false, entities: [], today: null })
  })
})

describe('pay criteria', () => {
  it('[S22] HR writes the pay criteria of a legal entity; a draft only HR reads, published every member reads; others are refused', async () => {
    const core = await hrCore()
    const draft = await hr.action<Policy>('savePolicy', { legalEntity: core.entities[0], criteria: 'Pay follows the band of the job.', published: false })
    expect(draft).toMatchObject({ published: false })
    expect(draft.publishedOn ?? null).toBeNull()
    const mine = (list: { legalEntity: string }[]) => list.filter((p) => p.legalEntity === core.entities[0])
    expect(mine((await as('member').action<Data>('transparencyData', {})).policies)).toEqual([])
    expect(mine(await as('member').collection('policies').list({ limit: 100 }))).toEqual([])

    const published = await hr.action<Policy>('savePolicy', { legalEntity: core.entities[0], criteria: 'Pay follows the band of the job; raises every April.', published: true })
    expect(published).toMatchObject({ id: draft.id, published: true, publishedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    const seen = await as('member').action<Data>('transparencyData', {})
    expect(mine(seen.policies)).toEqual([expect.objectContaining({ legalEntityName: 'Acme GmbH', criteria: 'Pay follows the band of the job; raises every April.' })])

    expect(await status(hr.action('savePolicy', { legalEntity: core.entities[1], criteria: '  ', published: true }))).toBe(400)
    expect(await status(hr.action('savePolicy', { legalEntity: core.jobs[0], criteria: 'x', published: false }))).toBe(400)
    expect(await status(as('member').action('savePolicy', { legalEntity: core.entities[0], criteria: 'x', published: true }))).toBe(403)
  })
})

describe('pay ranges for other apps', () => {
  it('[S23] HR names the apps that read pay-range@1 as themselves; every band, also a later one, carries them; nobody else may', async () => {
    const core = await hrCore()
    const before = await hr.action<{ id: string }>('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    const id = TEST_APPS.caller.id
    try {
      expect(await hr.action('saveRangeApps', { apps: [id] })).toEqual({ apps: [id] })
      expect((await hr.collection('bands').get(before.id))?.readerApps).toEqual([id])
      const after = await hr.action<{ id: string }>('saveBand', { job: core.jobs[1], min: eur('70000'), max: eur('90000'), validFrom: '2026-01-01' })
      expect((await hr.collection('bands').get(after.id))?.readerApps).toEqual([id])
      expect((await hr.action<Data>('transparencyData', {})).rangeApps).toEqual([id])
      expect(await status(hr.action('saveRangeApps', { apps: ['0e5a7000-0000-4000-8000-00000000dead'] }))).toBe(400)
      expect(await status(as('member').action('saveRangeApps', { apps: [] }))).toBe(403)
    } finally {
      await hr.action('saveRangeApps', { apps: [] })
    }
    expect((await hr.collection('bands').get(before.id))?.readerApps ?? []).toEqual([])
  })
})

describe('all ranges for employees', () => {
  it('[S24] a legal entity shows all its ranges only when HR turns it on: then members read its bands, later ones too; off again, none', async () => {
    const core = await hrCore([{ first: 'Erik', last: 'Self', job: 0, account: people.employee.id }])
    const de = await hr.action<{ id: string }>('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' })
    const pl = await hr.action<{ id: string }>('saveBand', { job: core.jobs[0], legalEntity: core.entities[1], min: eur('40000'), max: eur('50000'), validFrom: '2026-01-01' })
    const erik = as('employee')
    const reads = async (band: string) => (await erik.collection('bands').get(band).catch(() => null)) !== null
    expect(await reads(de.id)).toBe(false)
    try {
      await hr.action('savePolicy', { legalEntity: core.entities[0], criteria: '', published: false, showRanges: true })
      expect((await erik.action<Data>('transparencyData', {})).ranges).toEqual([expect.objectContaining({ legalEntity: core.entities[0], bands: [expect.objectContaining({ id: de.id })] })])
      expect(await reads(de.id)).toBe(true)
      expect(await reads(pl.id)).toBe(false)
      const later = await hr.action<{ id: string }>('saveBand', { job: core.jobs[1], legalEntity: core.entities[0], min: eur('70000'), max: eur('90000'), validFrom: '2026-01-01' })
      expect(await reads(later.id)).toBe(true)
    } finally {
      await hr.action('savePolicy', { legalEntity: core.entities[0], criteria: '', published: false, showRanges: false })
    }
    expect(await reads(de.id)).toBe(false)
  })
})

type Copy = { id: string; person: string; employment: string; band: string; jobName: string; min: { amount: string }; validFrom: string }

/**
 * Erik (employee) and Cara (colleague) at Acme GmbH, with records of fixed ids so HR Core can be "changed" by
 * registering the holders again: the refs stay the same.
 */
async function ownWorld(jobOfErik = 0) {
  const core = await hrCore()
  const ids = { erik: crypto.randomUUID(), cara: crypto.randomUUID(), erikJob: crypto.randomUUID(), caraJob: crypto.randomUUID() }
  const people0 = [
    { id: ids.erik, firstName: 'Erik', lastName: 'Own', account: people.employee.id },
    { id: ids.cara, firstName: 'Cara', lastName: 'Own', account: people.colleague.id },
  ]
  const employees = await fakeHolder('employee@1', { records: people0 })
  const employment = (job: number) => [
    { id: ids.erikJob, employee: employees.refs[0], legalEntity: core.entities[0], location: null, startDate: '2024-01-01', exitDate: null, job: core.jobs[job], jobTitle: 'x' },
    { id: ids.caraJob, employee: employees.refs[1], legalEntity: core.entities[0], location: null, startDate: '2024-01-01', exitDate: null, job: core.jobs[1], jobTitle: 'y' },
  ]
  const employments = await fakeHolder('employment@1', { records: employment(jobOfErik) })
  const bands = [
    await hr.action<{ id: string }>('saveBand', { job: core.jobs[0], legalEntity: core.entities[0], min: eur('52000'), max: eur('68000'), validFrom: '2026-01-01' }),
    await hr.action<{ id: string }>('saveBand', { job: core.jobs[1], legalEntity: core.entities[0], min: eur('70000'), max: eur('90000'), validFrom: '2026-01-01' }),
  ]
  const turn = async (on: boolean) => {
    await hr.action('savePolicy', { legalEntity: core.entities[0], criteria: '', published: false, showOwnBand: on })
    await hr.triggers.settle()
  }
  const copies = async (who: 'employee' | 'colleague' | 'admin') => (await as(who).collection('ownBands').list({ limit: 100 })) as unknown as Copy[]
  const erikCopy = async () => (await copies('employee')).find((c) => c.employment === employments.refs[0])
  const rehire = (job: number) => fakeHolder('employment@1', { records: employment(job) })
  return { core, ids, employees, employments, bands, turn, copies, erikCopy, rehire }
}

describe('each person’s own band', () => {
  it('[S33][S34] only the person reads their own band; HR and colleagues read nothing of it; with the setting off there are no copies', async () => {
    const w = await ownWorld()
    expect(await w.erikCopy()).toBeUndefined()
    try {
      await w.turn(true)
      expect(await w.erikCopy()).toMatchObject({ person: people.employee.id, band: w.bands[0]!.id, min: { amount: '52000.00' }, validFrom: '2026-01-01' })
      expect((await w.copies('colleague')).map((c) => c.employment)).toEqual([w.employments.refs[1]])
      expect((await w.copies('admin')).filter((c) => c.employment === w.employments.refs[0])).toEqual([])
      const seen = await as('employee').action<Data>('transparencyData', {})
      expect(seen.mine).toEqual([expect.objectContaining({ legalEntity: w.core.entities[0], band: expect.objectContaining({ min: expect.objectContaining({ amount: '52000.00' }) }) })])
      await w.turn(false)
      expect(await w.erikCopy()).toBeUndefined()
    } finally {
      await w.turn(false)
    }
  })

  it('[S35][S36] a job change in HR Core shows the new job’s band; a band edit updates every copy it affects', async () => {
    const w = await ownWorld()
    try {
      await w.turn(true)
      await w.rehire(1)
      await w.employments.raise('changed', w.employments.refs[0]!)
      await hr.triggers.settle()
      expect(await w.erikCopy()).toMatchObject({ band: w.bands[1]!.id, min: { amount: '70000.00' } })
      await hr.action('saveBand', { band: w.bands[1]!.id, job: w.core.jobs[1], legalEntity: w.core.entities[0], min: eur('72000'), max: eur('92000'), validFrom: '2026-01-01' })
      await hr.triggers.settle()
      expect(await w.erikCopy()).toMatchObject({ min: { amount: '72000.00' } })
      expect((await w.copies('colleague'))[0]).toMatchObject({ min: { amount: '72000.00' } })
    } finally {
      await w.turn(false)
    }
  })

  it('[S37][S38] erasure in HR Core removes the person’s copy; the nightly reconcile fixes a copy that missed an event', async () => {
    const w = await ownWorld()
    try {
      await w.turn(true)
      // A job change no event reported: the copy is stale until the nightly reconcile.
      await w.rehire(1)
      expect(await w.erikCopy()).toMatchObject({ band: w.bands[0]!.id })
      await hr.triggers.fire('ownBandsNightly')
      await hr.triggers.settle()
      expect(await w.erikCopy()).toMatchObject({ band: w.bands[1]!.id })
      await w.employees.raise('erased', w.employees.refs[0]!)
      await hr.triggers.settle()
      expect(await w.erikCopy()).toBeUndefined()
      expect((await w.copies('colleague')).length).toBe(1)
    } finally {
      await w.turn(false)
    }
  })
})
