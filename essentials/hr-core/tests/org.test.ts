import { describe, expect, it } from 'vitest'
import { as, day, hire, hr, unique } from './helpers'

type Team = { id: string; name: string; parent: string | null; lead: string | null; costCenter: string | null }

describe('teams, locations and legal entities', () => {
  it('[S23] HR builds teams inside each other with a lead and cost centre, and deletes one nobody uses', async () => {
    const company = await hr.action<Team>('saveTeam', { name: unique('Engineering'), costCenter: '4000' })
    const chief = await hire({ firstName: 'Katherine', lastName: unique('Johnson'), startDate: day(-30) })
    const sub = await hr.action<Team>('saveTeam', { name: unique('Mobile'), parent: company.id, lead: chief.employee })
    expect(sub).toMatchObject({ parent: company.id, lead: chief.employee })
    const renamed = await hr.action<Team>('saveTeam', { team: sub.id, name: 'Mobile apps', costCenter: '4100' })
    expect(renamed).toMatchObject({ name: 'Mobile apps', costCenter: '4100', parent: company.id })
    const spare = await hr.action<Team>('saveTeam', { name: unique('Spare') })
    expect(await hr.action('deleteTeam', { team: spare.id })).toEqual({ removed: spare.id })
    expect(await as('member').collection('teams').get(company.id)).toMatchObject({ name: company.name })
    await expect(as('member').collection('teams').update(company.id, { name: 'Mine' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S24] a team cannot sit inside itself, and a team, location or legal entity still in use is not deleted', async () => {
    const top = await hr.action<Team>('saveTeam', { name: unique('Top') })
    const below = await hr.action<Team>('saveTeam', { name: unique('Below'), parent: top.id })
    await expect(hr.action('saveTeam', { team: top.id, parent: below.id })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('deleteTeam', { team: top.id })).rejects.toMatchObject({ status: 409 })
    const place = await hr.action<{ id: string }>('saveLocation', { name: unique('Hamburg'), country: 'DE', holidayCalendar: 'DE-HH' })
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Holding SE'), country: 'DE' })
    await hire({ firstName: 'Ada', lastName: unique('Yonath'), startDate: day(-1), team: below.id, location: place.id, legalEntity: entity.id })
    await expect(hr.action('deleteTeam', { team: below.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('deleteLocation', { location: place.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('deleteLegalEntity', { legalEntity: entity.id })).rejects.toMatchObject({ status: 409 })
    const runner = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Acme Real Estate GmbH'), country: 'DE' })
    await hr.action('saveLocation', { name: unique('Kiel'), country: 'DE', legalEntity: runner.id })
    await expect(hr.action('deleteLegalEntity', { legalEntity: runner.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S25] HR keeps locations with their address, holiday calendar and the legal entity running them, and removes unused ones', async () => {
    const place = await hr.action<{ id: string; timeZone?: string | null; holidayCalendar: string }>('saveLocation', { name: unique('Leipzig'), country: 'de', holidayCalendar: 'de-sn' })
    expect(place).toMatchObject({ holidayCalendar: 'DE-SN' })
    // Without a time zone of its own, its people's days count in the legal entity's.
    expect(place.timeZone ?? null).toBeNull()
    const moved = await hr.action<{ holidayCalendar: string; name: string }>('saveLocation', { location: place.id, name: 'Dresden' })
    expect(moved).toMatchObject({ name: 'Dresden', holidayCalendar: 'DE-SN' })
    const entity = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Acme Polska sp. z o.o.'), country: 'PL' })
    const addressed = await hr.action('saveLocation', { location: place.id, street: ' Prager Straße 10 ', postalCode: '01069', city: 'Dresden', legalEntity: entity.id })
    expect(addressed).toMatchObject({ street: 'Prager Straße 10', postalCode: '01069', city: 'Dresden', legalEntity: entity.id, holidayCalendar: 'DE-SN' })
    const shared = await hr.action<{ street?: string | null; postalCode: string; legalEntity?: string | null }>('saveLocation', { location: place.id, street: null, legalEntity: null })
    expect({ street: shared.street ?? null, postalCode: shared.postalCode, legalEntity: shared.legalEntity ?? null }).toEqual({ street: null, postalCode: '01069', legalEntity: null })
    await expect(hr.action('saveLocation', { location: place.id, legalEntity: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ status: 404 })
    expect(await hr.action('deleteLocation', { location: place.id })).toEqual({ removed: place.id })
    const renamed = await hr.action<{ name: string }>('saveLegalEntity', { legalEntity: entity.id, name: 'Acme Polska' })
    expect(renamed.name).toBe('Acme Polska')
    expect(await hr.action('deleteLegalEntity', { legalEntity: entity.id })).toEqual({ removed: entity.id })
  })

  it('[S26] a holiday calendar must exist and belong to the location’s country, and the time zone must be real', async () => {
    await expect(hr.action('saveLocation', { name: unique('Atlantis'), holidayCalendar: 'DE-XX' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveLocation', { name: unique('Vienna'), country: 'AT', holidayCalendar: 'DE-BY' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveLocation', { name: unique('Nowhere'), timeZone: 'Mars/Olympus' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveLegalEntity', { name: unique('Bad'), country: 'Germany' })).rejects.toMatchObject({ status: 400 })
  })
})
