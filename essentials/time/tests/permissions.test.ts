import { beforeAll, describe, expect, it } from 'vitest'
import { as, berlin, daysAgo, hr, hrCore, people, settle, warsaw, type EntryRow } from './helpers'

/** Separate rights and HR for some legal entities (§17). The colleague holds each right only inside its test. */
let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

const colleague = () => as('colleague')

describe('separate rights', () => {
  it('[S88] Time setup keeps settings and policies, but neither closes months nor reads anyone’s time', async () => {
    await hr.assignRole('timeSetup', people.colleague.id)
    try {
      await colleague().action('saveSettings', { legalEntity: job.de, validFrom: '2029-01-01', editDays: 10 })
      await colleague().action('savePolicy', { name: `Setup ${Date.now()}` })
      await expect(colleague().action('exportMonth', { legalEntity: job.de, month: '2026-01' })).rejects.toMatchObject({ status: 403 })
      await expect(colleague().action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'adjustment', hours: 1, date: daysAgo(3), note: 'No' })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.revokeRole('timeSetup', people.colleague.id)
    }
  })

  it('[S89] Time payroll books on accounts and exports, but changes no settings', async () => {
    await hr.assignRole('timePayroll', people.colleague.id)
    try {
      await colleague().action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'adjustment', hours: 1, date: daysAgo(3), note: 'Correction by payroll' })
      await colleague().action('exportMonth', { legalEntity: job.de, month: daysAgo(3).slice(0, 7) })
      await expect(colleague().action('saveSettings', { legalEntity: job.de, validFrom: '2029-02-01', editDays: 10 })).rejects.toMatchObject({ status: 403 })
    } finally {
      await hr.revokeRole('timePayroll', people.colleague.id)
    }
  })
})

describe('HR for some legal entities', () => {
  it('[S90][S91] HR for the German GmbH reads and corrects its people’s time, and nothing outside it', async () => {
    const day = daysAgo(9)
    const de = await as('employee').action<{ id: string }>('saveEntry', { start: berlin(day, '12:00'), end: berlin(day, '13:00') })
    const pl = await as('member').action<{ id: string }>('saveEntry', { start: warsaw(day, '12:00'), end: warsaw(day, '13:00') })
    await hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [job.de] })
    await settle()
    try {
      expect(await colleague().collection('entries').get(de.id)).toMatchObject({ person: people.employee.id })
      const fixed = await colleague().action<{ state: string }>('saveEntry', { id: de.id, start: berlin(day, '12:00'), end: berlin(day, '13:30'), reason: 'HR for the GmbH: corrected end' })
      expect(fixed.state).toBe('confirmed')
      expect(((await hr.collection('entries').get(de.id)) as unknown as EntryRow).changedBy).toBe(people.colleague.id)
      expect(await colleague().collection('entries').get(pl.id)).toBeNull()
    } finally {
      await hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [] })
      await settle()
    }
    expect(await colleague().collection('entries').get(de.id)).toBeNull()
  })
})
