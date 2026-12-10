import { describe, expect, it } from 'vitest'
import page from '../src/pages/request.tsx?raw'

describe('the request page in the reader’s language (OPEN-252)', () => {
  it('never shows the caller’s kind: a word of the calling app, with no label in any language', () => {
    expect(page).toContain('trailText')
    expect(page).not.toMatch(/\breq\.kind\b/)
  })

  it('says when the trail cannot be read, instead of showing it empty (OPEN-257)', () => {
    expect(page).toMatch(/trail\.error && <Banner[^>]*>\{t\('trailUnreadable'/)
  })

  it('dates the request and its trail on the workspace’s clock, not by the records’ real creation time (OPEN-259)', () => {
    expect(page).toContain("formatDate(req.askedAt ?? req.createdAt, locale)")
    expect(page).toMatch(/when: formatDateTime\(e\.stamp \? new Date\(e\.stamp\)\.toISOString\(\) : e\.createdAt, locale\)/)
  })

  it('shows the steps and the trail as tables, and says in each decision dialog what happens next (UI review 2026-12-10)', () => {
    expect(page).not.toContain('<ListItem')
    expect(page).toMatch(/key: 'when', label: t\('when'\)/)
    expect(page).toMatch(/key: 'mode', label: t\('stepMode'\)/)
    for (const key of ['approveNextText', 'approveLastText', 'rejectText', 'withdrawText']) expect(page).toContain(key)
    expect(page).toContain("<Section title={t('summary')} description={t('summaryHint')}>")
  })
})
