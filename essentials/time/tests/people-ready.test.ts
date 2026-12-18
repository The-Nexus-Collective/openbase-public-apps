import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import checklist from '../src/pages/setup-checklist.tsx?raw'
import home from '../src/pages/home.tsx?raw'
import months from '../src/pages/months.tsx?raw'
import team from '../src/pages/team.tsx?raw'
import en from '../strings/en.json'
import { as, hr } from './helpers'

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the first setup step: people in HR Core', () => {
  it('[S168] is open while HR Core has nobody and done once it has a person with an employment; an employee cannot ask', async () => {
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    const entity = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })
    const persons = await fakeHolder('employee@1', { records: [{ firstName: 'First', lastName: 'Person' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    await fakeHolder('employment@1', { records: [{ employee: persons.refs[0], legalEntity: entity.refs[0], startDate: '2026-01-01', relationship: 'employee' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: true })
    await expect(as('employee').action('peopleReady', {})).rejects.toMatchObject({ status: 403 })
  })

  it('starts the checklist with it and says where to add people, since no link reaches another app', () => {
    const steps = [...checklist.matchAll(/step\('([A-Za-z]+)'/g)].map((m) => m[1]!)
    expect(steps[0]).toBe('people')
    expect(checklist).toContain("step('people', people === true, () => setWhere(true))")
    expect((en as Record<string, string>).setup_people_where).toContain('App Store')
  })

  it('shows HR why My time, Team and Months are empty while HR Core has no people', () => {
    for (const page of [home, team, months]) {
      expect(page).toContain('usePeopleReady(')
      expect(page).toContain('<NoPeople />')
    }
  })
})
