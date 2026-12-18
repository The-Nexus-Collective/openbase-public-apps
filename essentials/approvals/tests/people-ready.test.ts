import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { admin } from './helpers'

type Listed = { peopleReadable: boolean }

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the setup step: people in HR Core', () => {
  it('[S42] is open while HR Core has nobody and done once Approvals reads a person with an employment', async () => {
    expect((await admin.action<Listed>('callingApps', {})).peopleReadable).toBe(false)
    const empty = await fakeHolder('employment@1', { records: [] })
    expect((await admin.action<Listed>('callingApps', {})).peopleReadable).toBe(false)
    await empty.remove()
    const entity = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })
    const persons = await fakeHolder('employee@1', { records: [{ firstName: 'First', lastName: 'Person' }] })
    await fakeHolder('employment@1', { records: [{ employee: persons.refs[0], legalEntity: entity.refs[0], startDate: '2026-01-01', relationship: 'employee' }] })
    expect((await admin.action<Listed>('callingApps', {})).peopleReadable).toBe(true)
  })
})
