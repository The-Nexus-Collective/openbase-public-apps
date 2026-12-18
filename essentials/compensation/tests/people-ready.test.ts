import { describe, expect, it } from 'vitest'
import help from '../src/help.tsx?raw'
import positions from '../src/pages/positions.tsx?raw'
import settings from '../src/pages/settings.tsx?raw'
import { hr, hrCore } from './helpers'

// A file of its own: its environment starts with no HR Core records, as a new workspace does.
describe('the first setup step: people in HR Core', () => {
  it('[S93] is open and Positions in band says so while HR Core has nobody; done once it has a person with an employment', async () => {
    expect(await hr.action('setupState', {})).toMatchObject({ people: false })
    expect(await hr.action('positions', {})).toMatchObject({ people: false, positions: [] })
    await hrCore([{ first: 'First', last: 'Person', job: 0 }])
    expect(await hr.action('setupState', {})).toMatchObject({ people: true })
    expect(await hr.action('positions', {})).toMatchObject({ people: true })
  })

  it('comes first in the checklist, says where to add people, since no link reaches another app, and replaces the empty Positions table', () => {
    expect([...settings.matchAll(/\{ id: '([a-z]+)', title:/g)].map((m) => m[1])[0]).toBe('people')
    expect(settings).toContain("how: { label: 'noPeopleHow', text: 'setup_people_where' }")
    expect(positions).toContain('<NoPeople />')
    expect(help).toMatch(/export function NoPeople[\s\S]*t\('noPeople'\)[\s\S]*label="noPeopleHow"/)
  })
})
