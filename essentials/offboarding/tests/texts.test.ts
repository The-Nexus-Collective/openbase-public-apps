import { describe, expect, it } from 'vitest'
import { mailIn } from '../server/notices'
import { strings } from '../shared/strings'

const all = (s: string) => ({ en: s, de: s, pl: s, nb: s })

describe('days and counts read in the person’s language (OPEN-229)', () => {
  it('a mail writes every day it names as the reader’s language does, never as 2027-01-15', () => {
    const mail = { mode: 'manual' as const, subject: all('{{name}}'), body: all('{{startDate}} – {{lastWorkingDay}}'), to: [] }
    const de = mailIn(mail, { name: 'Lea', startDate: '2020-01-01', lastWorkingDay: '2027-01-15' }, 'de').text
    expect(de).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    expect(de).toContain('15.01.2027')
  })

  it('a notice period and open legal steps take the plural their number needs', () => {
    expect(strings.for('en')('noticePeriod_weeks', { count: 1, date: 'x' })).toBe('Notice period: 1 week, ends on x')
    expect(strings.for('en')('noticePeriod_months', { count: 3, date: 'x' })).toBe('Notice period: 3 months, ends on x')
    expect(strings.for('pl')('noticePeriod_months', { count: 3, date: 'x' })).toContain('3 miesiące')
    expect(strings.for('pl')('noticePeriod_months', { count: 1, date: 'x' })).toContain('1 miesiąc')
    expect(strings.for('de')('legalOpenHint', { count: 1 })).toContain('1 gesetzlicher Schritt ist')
    expect(strings.for('en')('legalOpenHint', { count: 2 })).toContain('2 legal steps are')
  })
})
