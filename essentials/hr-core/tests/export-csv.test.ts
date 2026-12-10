import { describe, expect, it, vi } from 'vitest'
import type { CustomField } from '@openbase/app-sdk'
import { disabilityCsv, peopleCsv } from '../src/export'
import type { PersonRow } from '../src/hr'
import { textFor } from '../src/i18n'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'de' }) }))

const lines = (text: string) => text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')

const row = (over: Partial<PersonRow>): PersonRow =>
  ({
    id: 'p1',
    name: 'Zoë Łukasiewicz',
    firstName: 'Zoë',
    lastName: 'Łukasiewicz',
    workEmail: 'zoe@example.test',
    state: 'active',
    jobTitle: 'Engineer',
    teamName: 'Platform',
    locationName: 'Berlin',
    legalEntityName: 'Acme GmbH',
    startDate: '2026-01-02',
    exitDate: null,
    custom: { person: {}, employment: {} },
    ...over,
  }) as unknown as PersonRow

describe('the people list export', () => {
  it('[S295] opens as a table in the reader’s language: separator, days, numbers, umlauts, and a name never runs as a formula', () => {
    const fields = [
      { key: 'shoe', label: 'Schuhgröße', type: 'number' },
      { key: 'badge', label: 'Ausweis bis', type: 'date' },
    ] as unknown as CustomField[]
    const custom = { person: fields, employment: [], names: new Map<string, string>() }
    const people = [row({ custom: { person: { $shoe: 42.5, $badge: '2027-03-31' }, employment: {} } } as Partial<PersonRow>), row({ id: 'p2', name: '=HYPERLINK("x")', lastName: '=HYPERLINK("x")', startDate: '2026-12-10' })]
    const text = peopleCsv(people, textFor('de'), 'de', custom)
    expect(text.startsWith('\uFEFF')).toBe(true)
    const [head, first, second] = lines(text)
    expect(head!.split(';')).toHaveLength(13)
    expect(head!.endsWith(';Schuhgröße;Ausweis bis')).toBe(true)
    expect(first).toContain('Łukasiewicz;Zoë;Zoë Łukasiewicz;')
    expect(first).toContain(';02.01.2026;;42,5;31.03.2027')
    expect(second!.startsWith('"\'=HYPERLINK(""x"")";')).toBe(true)
    // In English the separator is a comma and days read month first.
    const [enHead, enFirst] = lines(peopleCsv(people, textFor('en'), 'en', custom))
    expect(enHead!.split(',')).toHaveLength(13)
    expect(enFirst).toContain(',01/02/2026,,42.5,03/31/2027')
  })

  it('[S295] the yearly disability list writes its degree as a number and its days as the reader writes them', () => {
    const [, first] = lines(disabilityCsv([{ name: 'Ada', personnelNumber: '0042', legalEntity: 'Acme GmbH', degree: 50, equalStatus: false, validUntil: null, from: '2026-01-01', to: '2026-12-31' }], textFor('pl'), 'pl'))
    expect(first).toMatch(/^Ada;0042;Acme GmbH;50;[^;]+;;01\.01\.2026;31\.12\.2026$/)
  })
})
