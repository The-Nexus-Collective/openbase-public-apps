import { describe, expect, it } from 'vitest'
import { mailIn } from '../server/notices'
import { strings } from '../shared/strings'

const all = (s: string) => ({ en: s, de: s, pl: s, nb: s })

describe('days and counts read in the person’s language (OPEN-229)', () => {
  it('a mail writes every day it names as the reader’s language does, never as 2026-12-26', () => {
    const mail = { mode: 'manual' as const, subject: all('{{name}}'), body: all('{{startDate}} · {{contractEnd}}'), to: [] }
    const pl = mailIn(mail, { name: 'Oskar', startDate: '2026-12-14', contractEnd: '2027-12-13' }, 'pl').text
    expect(pl).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it('open legal steps take the plural their number needs', () => {
    expect(strings.for('en')('legalOpenHint', { count: 1 })).toBe('1 legal step is still open. Say why the onboarding closes without it.')
    expect(strings.for('pl')('legalOpenHint', { count: 5 })).toContain('5')
  })
})
