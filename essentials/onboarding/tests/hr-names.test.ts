import { describe, expect, it } from 'vitest'
import { hrName, namesOf } from '../shared/hr-names'
import { hr } from './helpers'

const answer = { relationship: { intern: { en: 'Intern', de: 'Praktikum', pl: 'Praktykant', nb: 'Praktikant' }, contractor: { en: 'Contractor', de: ' ' } }, broken: 'x', exitType: { death: 7 } }

describe('HR Core’s names (OPEN-267 #32)', () => {
  it('[S99] a template’s rule names the relationship as HR Core does, and keeps Onboarding’s own word while HR Core names none', async () => {
    const names = namesOf(answer)
    expect(names).toEqual({ relationship: { intern: answer.relationship.intern, contractor: { en: 'Contractor' } }, exitType: {} })
    expect(hrName(names, 'relationship', 'intern', 'pl', 'Stażysta')).toBe('Praktykant')
    expect(hrName(names, 'relationship', 'contractor', 'de', 'Freelancer')).toBe('Freelancer')
    expect(hrName(names, 'relationship', 'apprentice', 'nb', 'Lærling')).toBe('Lærling')
    expect(hrName(names, 'relationship', 'intern', 'fr', 'Stagiaire')).toBe('Stagiaire')
    expect(hrName(names, 'constructor', 'intern', 'en', 'Intern')).toBe('Intern')
    expect(hrName(null, 'relationship', 'intern', 'pl', 'Stażysta')).toBe('Stażysta')
    expect(namesOf(null)).toEqual({})
    // The test environment's HR Core is a fake that names nothing: Onboarding's own words stand.
    expect(await hr.action('hrNames', {})).toEqual({ fields: {} })
  })
})
