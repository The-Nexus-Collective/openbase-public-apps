import { describe, expect, it } from 'vitest'
import { hrFor, keeps } from '../server/scopes'
import { as, day, hr, hrCore, officeTemplate, people, settle } from './helpers'

const [GRETA, D02, P02] = ['greta', 'd02', 'p02']
const GMBH = 'legal-entity@1:gmbh'
const SPZOO = 'legal-entity@1:spzoo'
const BV = 'legal-entity@1:bv'

describe('HR per legal entity (OPEN-242)', () => {
  it('[S87] each legal entity’s notices, HR steps and run list go to its own HR; nobody named falls to company-wide HR; only HR names them, only role holders and shared legal entities', async () => {
    const all = [GRETA, D02, P02]
    const scopes = new Map([
      [D02, [GMBH]],
      [P02, [SPZOO]],
    ])
    expect(hrFor(all, scopes, GMBH)).toEqual([D02])
    expect(hrFor(all, scopes, SPZOO)).toEqual([P02])
    expect(hrFor(all, scopes, BV)).toEqual([GRETA])
    expect(hrFor(all, scopes, null)).toEqual([GRETA])
    // Nobody company-wide: a legal entity nobody is named for still has HR.
    expect(hrFor([D02, P02], scopes, BV)).toEqual([D02, P02])
    expect(hrFor(all, new Map(), SPZOO)).toEqual(all)
    expect(keeps(D02, all, scopes, GMBH)).toBe(true)
    expect(keeps(D02, all, scopes, SPZOO)).toBe(false)
    expect(keeps(P02, all, scopes, GMBH)).toBe(false)
    expect(keeps(GRETA, all, scopes, SPZOO)).toBe(true)
    expect(keeps(D02, [D02, P02], scopes, BV)).toBe(true)

    // In the app the test workspace's admin is the only holder of HR (onboarding).
    const core = await hrCore([{ start: day(15), country: 'SE' }])
    const { template } = await officeTemplate({ country: 'SE', legalEntity: core.se })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template })
    await expect(as('manager').action('saveHrScope', { person: people.manager.id, legalEntities: [core.se] })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveHrScope', { person: people.manager.id, legalEntities: [core.se] })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveHrScope', { person: people.admin.id, legalEntities: ['legal-entity@1:elsewhere'] })).rejects.toMatchObject({ status: 400 })
    try {
      expect(await hr.action('saveHrScope', { person: people.admin.id, legalEntities: [core.de] })).toEqual({ legalEntities: 1 })
      await settle()
      const listed = await hr.action<{ people: { id: string; legalEntities: string[] }[]; legalEntities: { ref: string }[] }>('listHrScopes', {})
      expect(listed.people.find((p) => p.id === people.admin.id)).toMatchObject({ legalEntities: [core.de] })
      expect(listed.legalEntities.map((e) => e.ref)).toEqual(expect.arrayContaining([core.de, core.pl, core.se]))
      // Nobody is named for the Swedish entity and nobody is company-wide: its run stays with the only HR.
      const runs = await hr.action<{ items: { id: string }[] }>('listRuns', { legalEntity: core.se })
      expect(runs.items.map((r) => r.id)).toContain(run)
      const steps = await hr.action<{ steps: { people: string[] }[] }>('getRun', { run })
      expect(steps.steps.some((s) => s.people.includes(people.admin.id))).toBe(true)
    } finally {
      expect(await hr.action('saveHrScope', { person: people.admin.id, legalEntities: [] })).toEqual({ legalEntities: 0 })
    }
    expect((await hr.action<{ people: { id: string; legalEntities: string[] }[] }>('listHrScopes', {})).people.find((p) => p.id === people.admin.id)).toMatchObject({ legalEntities: [] })
  })
})
