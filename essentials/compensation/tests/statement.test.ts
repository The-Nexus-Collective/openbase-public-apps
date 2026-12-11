import { describe, expect, it } from 'vitest'
import { statementOf } from '../shared/statement'

const eur = (amount: string) => ({ amount, currency: 'EUR' })

describe('total compensation statement', () => {
  it('[S48] lists base pay, components for a year, one-time payments of the year, the target bonus apart and the employer contributions HR entered, with the total', () => {
    const s = statementOf({
      base: 6000000,
      components: [
        { kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: '2025-01-01' },
        { kind: 'bonus', amount: eur('1000'), recurrence: 'once', validFrom: '2026-06-30' },
        { kind: 'bonus', amount: eur('999'), recurrence: 'once', validFrom: '2025-06-30' },
        { kind: 'target-bonus', amount: eur('5000'), recurrence: 'yearly', validFrom: '2026-01-01' },
        { kind: 'company-car', amount: { amount: '400', currency: 'PLN' }, recurrence: 'monthly', validFrom: '2025-01-01' },
      ],
      year: 2026,
      day: '2026-12-31',
      currency: 'EUR',
      contributions: [{ label: 'Rentenversicherung', kind: 'percent', value: 9.3 }, { label: 'Jobticket', kind: 'amount', value: 600 }],
    })
    expect(s.lines.map((l) => [l.key, l.label, l.cents])).toEqual([
      ['base', null, 6000000],
      ['component', 'allowance', 120000],
      ['oneTime', 'bonus', 100000],
      ['target', null, 500000],
      ['contribution', 'Rentenversicherung', 578460],
      ['contribution', 'Jobticket', 60000],
    ])
    expect(s.pay).toBe(6220000)
    expect(s.total).toBe(6858460)
  })
})

type Data = { hr: boolean; own: { id: string; year: number; link: string | null }[]; entities: { ref: string; contributions: unknown[]; made: { year: number; count: number }[] }[] }

describe('yearly statements', () => {
  const status = (call: Promise<unknown>) => call.then(() => 200, (err: { status?: number }) => err.status)
  const eur = (amount: string) => ({ amount, currency: 'EUR' })

  it('[S49][S51] HR sets what the employer adds and makes the year’s statements; each person reads only theirs, and the notice of the year counts as sent', async () => {
    const { hr, as, hrCore, people } = await import('./helpers')
    const core = await hrCore([
      { first: 'Erik', last: 'Statement', job: 0, account: people.employee.id, pay: { amount: eur('5000'), interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } },
      { first: 'Ada', last: 'NoAccount', job: 0, pay: { amount: eur('4000'), interval: 'month', paymentsPerYear: 12 }, hours: { weeklyHours: 40, fullTimeHours: 40 } },
    ])
    await hr.action('saveContribution', { legalEntity: core.entities[0], label: 'Betriebsrente', kind: 'percent', value: 4 })
    await hr.action('saveContribution', { legalEntity: core.entities[0], label: 'Jobticket', kind: 'amount', value: 600 })
    expect(await hr.action('makeStatements', { legalEntity: core.entities[0], year: 2026 })).toEqual({ made: 1, skipped: 1 })
    await hr.triggers.settle()
    const mine = await as('employee').action<Data>('statementData', {})
    expect(mine.own).toEqual([expect.objectContaining({ year: 2026, link: expect.any(String) })])
    expect((await as('colleague').action<Data>('statementData', {})).own).toEqual([])
    expect(await status(as('member').action('makeStatements', { legalEntity: core.entities[0], year: 2026 }))).toBe(403)
    expect(await status(hr.action('makeStatements', { legalEntity: core.entities[0], year: 2099 }))).toBe(400)
    const notices = await hr.collection('notices').list({ where: { legalEntity: core.entities[0]! }, limit: 5 })
    expect(notices).toEqual([expect.objectContaining({ people: 1 })])
    expect((await hr.action<Data>('statementData', {})).entities.find((e) => e.ref === core.entities[0])).toMatchObject({ made: [{ year: 2026, count: 1 }] })
  })

  it('[S52] contributions need a label and a percent up to 100 or an amount; only HR sets them', async () => {
    const { hr, as, hrCore } = await import('./helpers')
    const core = await hrCore()
    expect(await status(hr.action('saveContribution', { legalEntity: core.entities[0], label: ' ', kind: 'percent', value: 9 }))).toBe(400)
    expect(await status(hr.action('saveContribution', { legalEntity: core.entities[0], label: 'Pension', kind: 'percent', value: 120 }))).toBe(400)
    expect(await status(hr.action('saveContribution', { legalEntity: 'nowhere', label: 'Pension', kind: 'amount', value: 1 }))).toBe(400)
    expect(await status(as('member').action('saveContribution', { legalEntity: core.entities[0], label: 'Pension', kind: 'amount', value: 1 }))).toBe(403)
    const added = await hr.action<{ id: string }>('saveContribution', { legalEntity: core.entities[0], label: 'Pension', kind: 'amount', value: 1 })
    expect(await status(as('member').action('deleteContribution', { contribution: added.id }))).toBe(403)
    await hr.action('deleteContribution', { contribution: added.id })
    expect(await hr.collection('contributions').get(added.id)).toBeNull()
  })

  it('[S50] the statement is written in the person’s language and numbers, with the notice of the right to pay information', async () => {
    const { statementHtml } = await import('../server/statements')
    const s = statementOf({ base: 6000000, components: [{ kind: 'bonus', amount: eur('1000'), recurrence: 'once', validFrom: '2026-06-30' }], year: 2026, day: '2026-12-31', currency: 'EUR', contributions: [{ label: 'Betriebsrente', kind: 'amount', value: 2400 }] })
    const de = statementHtml(s, 'Erik Example', 'Acme GmbH', 2026, 'EUR', 'de', '2026-12-15')
    expect(de).toContain('Ihre Gesamtvergütung 2026')
    expect(de).toContain('61.000,00')
    expect(de).toContain('63.400,00')
    expect(de).toContain('Bonus (einmalig)')
    expect(de).toContain('Ihr Recht auf Auskunft')
    expect(de).toContain('15. Dezember 2026')
    expect(statementHtml(s, '<i>x</i>', 'A', 2026, 'EUR', 'en', '2026-12-15')).toContain('&lt;i&gt;x&lt;/i&gt;')
  })

  it('[S67] every PDF Compensation makes names its language and title and reads in headings, so the tagged PDF serves a screen reader', async () => {
    const { statementHtml } = await import('../server/statements')
    const { letterHtml } = await import('../server/letters')
    const { methodHtml } = await import('../shared/method')
    const s = statementOf({ base: 6000000, components: [], year: 2026, day: '2026-12-31', currency: 'EUR', contributions: [] })
    const documents = [
      statementHtml(s, 'Erik Example', 'Acme GmbH', 2026, 'EUR', 'pl', '2026-12-15'),
      letterHtml({ name: 'Erik Example', base: eur('5000'), interval: 'month', newBase: eur('5200'), effectiveDate: '2027-04-01' }, 'Review 2027', 'Acme GmbH', 'nb', '2027-03-01'),
      methodHtml({ legalEntityName: 'Acme GmbH', year: 2025, day: '2025-12-31', people: 40, left: 0, min: 6, threshold: 5, consultedWith: null }, 'de', '2026-03-01'),
    ]
    for (const html of documents) {
      expect(html).toMatch(/<html lang="(pl|nb|de)">/)
      expect(html).toMatch(/<title>[^<]+<\/title>/)
      expect(html).toMatch(/<h1>[^<]+<\/h1>/)
    }
    // Each amount of the statement has its row header.
    expect(documents[0]).toContain('<th scope="row">')
    expect(documents[0]).not.toMatch(/<tr[^>]*><td>/)
  })
})
