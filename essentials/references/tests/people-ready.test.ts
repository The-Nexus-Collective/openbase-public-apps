import { describe, expect, it } from 'vitest'
import help from '../src/help.tsx?raw'
import list from '../src/pages/list.tsx?raw'
import checklist from '../src/pages/setup-checklist.tsx?raw'
import { as, hr, hrCore } from './helpers'

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the first setup step: people in HR Core', () => {
  it('[S33] is open while HR Core has nobody and done once it has a person with an employment; a manager cannot ask', async () => {
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    await hrCore([])
    expect(await hr.action('peopleReady', {})).toEqual({ people: false })
    await hrCore([{}])
    expect(await hr.action('peopleReady', {})).toEqual({ people: true })
    await expect(as('manager').action('peopleReady', {})).rejects.toMatchObject({ status: 403 })
  })

  it('comes first in the checklist, says where to add people, since no link reaches another app, and replaces HR’s empty list', () => {
    expect([...checklist.matchAll(/\{ id: '([a-z]+)', title:/g)].map((m) => m[1])[0]).toBe('people')
    expect(checklist).toContain("how: { label: 'noPeopleHow', text: 'setup_people_where' }")
    expect(list).toContain('<NoPeople />')
    expect(help).toMatch(/export function NoPeople[\s\S]*t\('noPeople'\)[\s\S]*label="noPeopleHow"/)
  })
})
