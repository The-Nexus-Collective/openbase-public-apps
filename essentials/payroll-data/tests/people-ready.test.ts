import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import help from '../src/help.tsx?raw'
import me from '../src/pages/me.tsx?raw'
import months from '../src/pages/months.tsx?raw'
import peoplePage from '../src/pages/people.tsx?raw'
import setup from '../src/setup.tsx?raw'
import { as, hr } from './helpers'

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the first setup step: people in HR Core', () => {
  it('[S114] is open while HR Core has nobody and done once it has a person with an employment; an employee cannot ask', async () => {
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    const entity = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })
    const persons = await fakeHolder('employee@1', { records: [{ firstName: 'First', lastName: 'Person' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    await fakeHolder('employment@1', { records: [{ employee: persons.refs[0], legalEntity: entity.refs[0], startDate: '2026-01-01', relationship: 'employee' }] })
    expect(await hr.action('peopleReady', {})).toEqual({ people: true })
    await expect(as('employee').action('peopleReady', {})).rejects.toMatchObject({ status: 403 })
  })

  it('says where to add people instead of opening a place, since no link reaches another app', () => {
    expect(setup).toContain("if (s.id === 'people') return setWhere(true)")
    expect(help).toMatch(/export function AddPeopleDialog[\s\S]*t\('setup_people_where'\)/)
    expect(help).toMatch(/export function NoPeople[\s\S]*t\('hrCoreEmpty'\)[\s\S]*t\('hrCoreEmptyHow'\)/)
  })

  it('shows payroll why People, the month close and their own data are empty while HR Core has no people', () => {
    for (const page of [peoplePage, months, me]) {
      expect(page).toContain('usePeopleReady(')
      expect(page).toContain('<NoPeople />')
    }
  })
})
