import { describe, expect, it, vi } from 'vitest'
import { textFor } from '../src/i18n'
import { statementHtml, statementSections, type Statement } from '../src/statement'
import { addDays, addMonths } from '../shared/dates'
import { employerName, plNoticeOf } from '../shared/statement'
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
    // OPEN-235: a name that carries its legal form already does not get it twice.
    const named = statementSections({ ...terms, employer: { ...terms.employer, name: 'Lindenhof Demo GmbH', legalForm: 'GmbH' } }, t, 'de-DE')
    expect(named.find((s) => s.item === 'employer')?.lines[0]).toBe('Lindenhof Demo GmbH')
  })

  it('[S175] OPEN-235: the employer is named with its legal form once, whether or not HR wrote it into the name', () => {
    expect(employerName('Lindenhof Demo', 'GmbH')).toBe('Lindenhof Demo GmbH')
    expect(employerName('Lindenhof Demo GmbH', 'GmbH')).toBe('Lindenhof Demo GmbH')
    expect(employerName('Lindenhof Demo gmbh', 'GmbH')).toBe('Lindenhof Demo gmbh')
    expect(employerName('Bursztyn Demo sp. z o.o.', 'sp. z o.o.')).toBe('Bursztyn Demo sp. z o.o.')
    expect(employerName('Bursztyn Demo sp.z o.o.', 'sp. z o.o.')).toBe('Bursztyn Demo sp.z o.o.')
    expect(employerName('Bursztyn Demo', 'sp. z o.o.')).toBe('Bursztyn Demo sp. z o.o.')
    // Only the whole form at the end counts: Prag is no AG.
    expect(employerName('Werke Prag', 'AG')).toBe('Werke Prag AG')
    expect(employerName('Acme', null)).toBe('Acme')
    expect(employerName(null, 'GmbH')).toBe('GmbH')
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

  it('[S271] for a Polish legal entity the statement is the information on the terms of employment (art. 29 § 3 KP), with the norm, the part of full time and the notice period', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', {
      name: unique('Informacja'),
      country: 'PL',
      legalForm: 'sp. z o.o.',
      street: 'ul. Marszałkowska 1',
      postalCode: '00-001',
      city: 'Warszawa',
      currency: 'PLN',
      statementTerms: 'Pora nocna: 22:00–6:00.\nInstytucja zabezpieczenia społecznego: ZUS.',
    })
    const made = await hire({ firstName: 'Ola', lastName: unique('Informacja'), legalEntity: entity.id, startDate: day(14) })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(14), ...week(4), leaveEntitlement: 20 })
    await hr.action('setPay', { employment: made.id, validFrom: day(14), amount: { amount: '6000', currency: 'PLN' }, interval: 'month' })
    await hr.action('savePersonalDetails', { employee: made.employee, privateAddress: 'ul. Długa 5', privatePostalCode: '00-002', privateCity: 'Warszawa', privateCountry: 'PL' })
    const trial = await hire({ firstName: 'Piotr', lastName: unique('Próba'), legalEntity: entity.id, startDate: day(14), contractKind: 'trial', contractEndDate: addDays(addMonths(day(14), 3), -1) })

    const terms = await hr.action<Statement>('essentialTerms', { employment: made.id })
    expect(terms).toMatchObject({
      form: 'kp',
      contractKind: 'indefinite',
      norm: { dailyHours: 8, weeklyHours: 40, share: 0.5 },
      notice: { period: 'weeks-2', basis: 'art. 36 § 1 KP', next: { period: 'month-1', from: addMonths(day(14), 6) } },
      missing: [],
    })
    const t = textFor('pl')
    const sections = statementSections(terms, t, 'pl-PL')
    expect(sections.map((x) => x.item)).toEqual(['employer', 'employee', 'workingTime', 'pay', 'leave', 'notice', 'collectiveAgreement', 'furtherTerms'])
    expect(sections.find((x) => x.item === 'workingTime')?.lines.join(' ')).toContain('art. 129 § 1 KP')
    expect(sections.find((x) => x.item === 'notice')?.lines.join(' ')).toContain('2 tygodnie')
    const html = statementHtml(terms, t, 'pl-PL')
    expect(html).toContain('Informacja o warunkach zatrudnienia')
    expect(html).toContain('art. 29 § 3 Kodeksu pracy')
    expect(html).toContain('Pora nocna: 22:00–6:00.')
    expect(statementHtml(terms, textFor('de'), 'de-DE')).toContain('Art. 29 § 3 des polnischen Arbeitsgesetzbuchs')

    expect(await hr.action<Statement>('essentialTerms', { employment: trial.id })).toMatchObject({ form: 'kp', contractKind: 'trial', notice: { period: 'weeks-2', basis: 'art. 34 KP', next: null } })
    const german = await hire({ firstName: 'Gerd', lastName: unique('Nachweis'), startDate: day(14), legalEntity: (await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Nachweis DE'), country: 'DE' })).id })
    expect(await hr.action<Statement>('essentialTerms', { employment: german.id })).toMatchObject({ form: 'nachwg', norm: null, notice: null })
  })

  it('[S271] the Polish notice period counts earlier employments with the same employer and rises after six months and three years', () => {
    const earlier = { id: 'a', startDate: '2022-01-01', exitDate: '2024-06-30' }
    const now = { id: 'b', startDate: '2026-01-01' }
    expect(plNoticeOf(now, [earlier, now], '2026-01-01')).toEqual({ period: 'month-1', basis: 'art. 36 § 1 KP', next: { period: 'months-3', from: '2026-07-04' } })
    expect(plNoticeOf(now, [earlier, now], '2026-07-04').period).toBe('months-3')
    expect(plNoticeOf(now, [now], '2026-06-30')).toMatchObject({ period: 'weeks-2', next: { period: 'month-1', from: '2026-07-01' } })
    expect(plNoticeOf({ ...now, contractEndDate: '2026-05-31' }, [now], '2026-01-01')).toMatchObject({ period: 'weeks-2', next: null })
    expect(plNoticeOf({ id: 't', startDate: '2026-01-01', contractKind: 'trial', contractEndDate: '2026-01-14' }, [], '2026-01-01').period).toBe('days-3')
    expect(plNoticeOf({ id: 't', startDate: '2026-01-01', contractKind: 'trial', contractEndDate: '2026-02-28' }, [], '2026-01-01').period).toBe('week-1')
    expect(plNoticeOf({ id: 't', startDate: '2026-01-01', contractKind: 'trial', contractEndDate: '2026-03-31' }, [], '2026-01-01').period).toBe('weeks-2')
  })
})
