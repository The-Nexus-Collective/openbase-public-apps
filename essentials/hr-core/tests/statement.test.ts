import { describe, expect, it, vi } from 'vitest'
import { textFor } from '../src/i18n'
import { statementHtml, statementSections, type Statement } from '../src/statement'
import { as, day, hire, hr, people, settle, unique, week } from './helpers'

vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => ({ locale: 'de-DE' }) }))

const eur = (amount: string) => ({ amount, currency: 'EUR' })

describe('statement of the essential terms (NachwG)', () => {
  it('[S175] HR reads every item HR Core holds for the statement, and the document names them in the order of the law', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', {
      name: unique('Nachweis'),
      legalForm: 'GmbH',
      street: 'Hauptstraße 1',
      postalCode: '80331',
      city: 'München',
      currency: 'EUR',
      statementTerms: 'Das Gehalt wird am letzten Bankarbeitstag des Monats überwiesen.\nKündigung schriftlich; Klage binnen drei Wochen (§ 4 KSchG).',
    })
    const location = await hr.action<{ id: string }>('saveLocation', { name: unique('Büro'), street: 'Marienplatz 2', postalCode: '80331', city: 'München', country: 'DE', legalEntity: entity.id })
    const made = await hire({
      firstName: 'Nora',
      lastName: unique('Nachweis'),
      legalEntity: entity.id,
      location: location.id,
      startDate: day(14),
      probationMonths: 6,
      contractEndDate: day(380),
      jobTitle: 'Buchhalterin',
      jobDescription: 'Kreditoren & <Debitoren>',
      collectiveAgreement: 'TV Metall Bayern',
      workMode: 'hybrid',
    })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(14), ...week(8), leaveEntitlement: 30 })
    await hr.action('setPay', { employment: made.id, validFrom: day(14), amount: eur('4200'), interval: 'month', paymentsPerYear: 13 })
    await hr.action('savePayComponent', { employment: made.id, kind: 'allowance', name: 'Jobticket', amount: eur('49'), recurrence: 'monthly', validFrom: day(14) })
    await hr.action('savePersonalDetails', { employee: made.employee, privateAddress: 'Lindwurmstraße 9', privatePostalCode: '80337', privateCity: 'München', privateCountry: 'DE' })
    await settle()

    const terms = await hr.action<Statement>('essentialTerms', { employment: made.id })
    expect(terms).toMatchObject({
      on: day(14),
      employer: { name: expect.stringContaining('Nachweis'), legalForm: 'GmbH', address: { street: 'Hauptstraße 1', city: 'München' } },
      employee: { address: { street: 'Lindwurmstraße 9', postalCode: '80337' } },
      startDate: day(14),
      contractEndDate: day(380),
      place: { address: { street: 'Marienplatz 2' } },
      jobTitle: 'Buchhalterin',
      collectiveAgreement: 'TV Metall Bayern',
      pay: { base: { amount: eur('4200.00'), interval: 'month', paymentsPerYear: 13 }, components: [{ kind: 'allowance', name: 'Jobticket' }] },
      workingTime: { kind: 'fixed', weeklyHours: 40, daysPerWeek: 5 },
      leaveDays: 30,
      missing: [],
    })
    expect(terms.probationEndDate).toBeTruthy()

    const t = textFor('de')
    const sections = statementSections(terms, t, 'de-DE')
    expect(sections.map((s) => s.item)).toEqual(['employer', 'employee', 'start', 'fixedTerm', 'place', 'work', 'probation', 'pay', 'workingTime', 'leave', 'collectiveAgreement', 'furtherTerms'])
    expect(sections.find((s) => s.item === 'pay')?.lines.join(' ')).toContain('13 Gehälter')
    const html = statementHtml(terms, t, 'de-DE')
    expect(html).toContain('Nachweis der wesentlichen Vertragsbedingungen')
    expect(html).toContain('Kreditoren &amp; &lt;Debitoren&gt;')
    expect(html).toContain('Klage binnen drei Wochen')
  })

  it('[S176] what the reader may not read stays out and is named missing; only HR of the person writes a statement', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Lücke'), currency: 'EUR' })
    const made = await hire({ firstName: 'Lars', lastName: unique('Lücke'), legalEntity: entity.id, startDate: day(-30) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-30), amount: eur('3000'), interval: 'month' })
    await hr.action('savePersonalDetails', { employee: made.employee, privateAddress: 'Weg 1', privatePostalCode: '10115', privateCity: 'Berlin' })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Lücke'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      await settle()
      const seen = await as('member').action<Statement>('essentialTerms', { employment: made.id })
      expect(seen.pay).toBeNull()
      expect(seen.employee.address).toBeNull()
      expect(seen.missing).toEqual(expect.arrayContaining(['employer', 'employee', 'place', 'work', 'pay', 'workingTime', 'leave', 'furtherTerms']))
      expect(seen.on).toBe(day(0))
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
    await expect(as('colleague').action('essentialTerms', { employment: made.id })).rejects.toBeTruthy()
  })
})
