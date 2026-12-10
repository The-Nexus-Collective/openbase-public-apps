import { describe, expect, it } from 'vitest'
import { exitLabel, modeLabel, reasonLabel, relationshipLabel, valueLabel, type NameOf } from '../src/format'
import { textFor } from '../src/i18n'
import { hrName, namesOf } from '../shared/hr-names'
import { hr } from './helpers'

const fields = namesOf({
  relationship: { intern: { en: 'Intern', pl: 'Praktykant' } },
  exitType: { 'mutual-agreement': { en: 'Mutual agreement', pl: 'Porozumienie stron' } },
  workMode: { office: { en: 'At the location', pl: 'W lokalizacji' } },
  reason: { raise: { en: 'Raise', pl: 'Podwyżka' } },
})
const pl = textFor('pl')
const named: NameOf = (field, value, own) => hrName(fields, field, value, 'pl', own)

describe('HR Core’s names (OPEN-267 #32)', () => {
  it('[S37] relationships, exit types, work modes and reasons read HR Core’s words; HR Analytics’ own while HR Core names none', async () => {
    expect(relationshipLabel(pl, 'intern', named)).toBe('Praktykant')
    expect(valueLabel(pl, 'relationship', 'intern', null, named)).toBe('Praktykant')
    expect(exitLabel(pl, 'mutual-agreement', named)).toBe('Porozumienie stron')
    expect(modeLabel(pl, 'office', named)).toBe('W lokalizacji')
    expect(reasonLabel(pl, 'raise', named)).toBe('Podwyżka')
    expect(relationshipLabel(pl, 'apprentice', named)).toBe(relationshipLabel(pl, 'apprentice'))
    expect(exitLabel(pl, null, named)).toBe(pl('exit_unknown'))
    expect(relationshipLabel(pl, null, named)).toBe(pl('none'))
    // The test environment's HR Core is a fake that names nothing: HR Analytics' own words stand.
    expect(await hr.action('hrNames', {})).toEqual({ fields: {} })
  })
})
