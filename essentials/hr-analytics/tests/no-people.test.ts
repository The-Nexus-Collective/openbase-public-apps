import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import overview from '../src/pages/overview.tsx?raw'
import help from '../src/help.tsx?raw'
import i18n from '../src/i18n.ts?raw'
import { hr } from './helpers'

type Counted = { readable: number; onlySelf: boolean; headcount: number }

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('an HR Core without people', () => {
  it('[S39] leaves the overview with nothing to count and nothing failing, until HR Core has a first person with an employment', async () => {
    expect(await hr.action<Counted>('analyticsOverview', { date: '2026-06-01' })).toMatchObject({ readable: 0, onlySelf: false, headcount: 0 })
    const entity = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })
    const persons = await fakeHolder('employee@1', { records: [{ firstName: 'First', lastName: 'Person' }] })
    await fakeHolder('employment@1', { records: [{ employee: persons.refs[0], legalEntity: entity.refs[0], startDate: '2026-01-01', relationship: 'employee' }] })
    expect(await hr.action<Counted>('analyticsOverview', { date: '2026-06-01' })).toMatchObject({ readable: 1, onlySelf: false })
  })

  it('says on the overview that HR adds people in HR Core first, and where, since no link reaches another app', () => {
    expect(overview).toContain('<NothingToCount />')
    expect(help).toMatch(/export function NothingToCount[\s\S]*t\('nothingToSeeHint'\)[\s\S]*t\('addPeopleHow'\)[\s\S]*t\('addPeopleWhere'\)/)
    expect(i18n).toMatch(/addPeopleWhere: 'Open HR Core[^']*People[^']*Import[^']*App Store/)
  })
})
