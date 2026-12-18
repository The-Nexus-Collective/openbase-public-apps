import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, hr } from './helpers'

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the first setup step: people in HR Core', () => {
  it('[S140] is open while HR Core has nobody and done once it has a person with an employment; an employee cannot ask', async () => {
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    const entity = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })
    const persons = await fakeHolder('employee@1', { records: [{ firstName: 'First', lastName: 'Person' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    await fakeHolder('employment@1', { records: [{ employee: persons.refs[0], legalEntity: entity.refs[0], startDate: '2026-01-01', relationship: 'employee' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: true })
    await expect(as('employee').action('peopleReady', {})).rejects.toMatchObject({ status: 403 })
  })
})
