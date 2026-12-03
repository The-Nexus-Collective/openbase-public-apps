import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EMPTY, parseContents, withIgnoredAlerts, type Contents } from '../../src/item'
import { ISSUES, SOON_DAYS, date, days, listed, parseDay, watchtower, type WatchView, unsecured } from '../../src/watchtower'
import { issueTitle, shownIssues, watchMenu, watchNote, websiteOf } from '../../src/watch-banners'
import { textFor } from '../../src/i18n'
import { localDate } from '../../src/field-kinds'
import sites from '../../src/watchtower-sites.json'

type Case = { name: string; contents: unknown; issues: string[]; link: string; expires: string; ignored: string[] }
type Duplicates = { name: string; items: unknown[]; groups: number[][]; ignored: number[] }
const path = fileURLToPath(new URL('../../desktop/vectors/watchtower.json', import.meta.url))
const table = JSON.parse(readFileSync(path, 'utf8')) as { format: string; today: string; soonDays: number; items: Case[]; duplicates: Duplicates[] }
const now = parseDay(table.today)!
const shown = (view: WatchView<number>) => Object.entries(view).filter(([issue]) => issue !== 'ignored').flatMap(([, rows]) => rows)

describe('the shared Watchtower table', () => {
  it('has the format and window both clients use', () => {
    expect([table.format, table.soonDays]).toEqual(['vault-watchtower-v1', SOON_DAYS])
  })

  for (const c of table.items) {
    it(c.name, () => {
      const content = parseContents(c.contents)
      const view = watchtower([{ row: 0, content, title: content.title }], now, 'en')
      expect(shown(view).map((w) => w.issue).sort()).toEqual(c.issues)
      expect(view.twoFactorAvailable[0]?.link ?? '').toBe(c.link)
      expect([...view.expired, ...view.expiring][0]?.date ?? '').toBe(c.expires)
      expect(view.ignored.map((w) => w.issue)).toEqual(c.ignored)
    })
  }

  for (const c of table.duplicates) {
    it(c.name, () => {
      const rows = c.items.map((item, row) => { const content = parseContents(item); return { row, content, title: content.title } })
      const view = watchtower(rows, now, 'en')
      const groups = [...new Set(view.duplicates.map((w) => w.group))].map((group) => view.duplicates.filter((w) => w.group === group))
      expect(groups.map((rows) => rows.map((w) => w.row).sort())).toEqual(c.groups.map((group) => group.filter((i) => !c.ignored.includes(i))))
      groups.forEach((rows, i) => expect(rows.every((w) => w.count === c.groups[i]!.length)).toBe(true))
      expect(view.ignored.filter((w) => w.issue === 'duplicates').map((w) => w.row)).toEqual(c.ignored)
    })
  }
})

describe('Watchtower helpers', () => {
  it('counts days across month, year and leap boundaries', () => {
    expect(days(1970, 1, 1)).toBe(0)
    for (const text of ['1999-12-31', '2000-02-29', '2024-02-29', '2026-11-26', '2100-03-01']) expect(date(parseDay(text)!)).toBe(text)
    expect(parseDay('2026-02-29')).toBeNull()
    expect(days(2027, 1, 1) - days(2026, 12, 31)).toBe(1)
  })

  it('matches a listed domain or a parent, never a top-level domain', () => {
    const find = (host: string) => listed(host, (candidate) => (['example.com', 'com'].includes(candidate) ? candidate : undefined))
    expect(find('a.b.example.com')).toBe('example.com')
    expect(find('example.org')).toBeUndefined()
  })

  it('names the sources and licences of the bundled lists', () => {
    expect(sites.passkeys.license).toMatch(/^CC BY 4\.0/)
    expect(sites.twoFactor.license).toMatch(/^MIT/)
    expect(sites.twoFactor.notice).toContain('Permission is hereby granted')
  })

  it('reused passwords group across vaults and skip an item that ignores them', () => {
    const login = (title: string, password: string, extra: Partial<Contents> = {}) => parseContents({ title, kind: 'login', username: '', password, url: '', notes: '', ...extra })
    const rows = [login('A', 'Same-Pass-9!x'), login('B', 'Same-Pass-9!x'), login('C', 'Same-Pass-9!x', { ignoredAlerts: ['reused'] }), login('D', 'Other-Pass-9!x')]
      .map((content, row) => ({ row, content, title: content.title }))
    const view = watchtower(rows, now, 'en')
    expect(view.reused.map((w) => [w.row, w.count])).toEqual([[0, 3], [1, 3]])
    expect(view.ignored.map((w) => [w.row, w.issue])).toEqual([[2, 'reused']])
  })

  it('ignores and restores alerts in the sealed contents, sorted and without repeats', () => {
    const content = parseContents({ title: 'A', kind: 'login', username: '', password: '', url: '', notes: '' })
    const ignored = withIgnoredAlerts(withIgnoredAlerts(content, ['weak'], true), ['unsecured', 'weak'], true)
    expect(ignored.ignoredAlerts).toEqual(['unsecured', 'weak'])
    expect(withIgnoredAlerts(ignored, ['weak'], false).ignoredAlerts).toEqual(['unsecured'])
    expect('ignoredAlerts' in withIgnoredAlerts(ignored, ['weak', 'unsecured'], false)).toBe(false)
    expect(parseContents({ ...content, ignoredAlerts: ['weak', 7, 'weak', ''] }).ignoredAlerts).toEqual(['weak'])
  })
})

describe('Watchtower in the open item and the list', () => {
  const login = (extra: Partial<Contents>) => parseContents({ title: 'Forum', kind: 'login', username: 'ana', password: 'password', url: 'forum.example.com', notes: '', ...extra })

  it('banners leave out ignored alerts and change passwords at the item’s first website', () => {
    expect(shownIssues(login({}), now).map((f) => f.issue)).toEqual(['weak'])
    expect(shownIssues(login({ ignoredAlerts: ['weak'] }), now)).toEqual([])
    expect(websiteOf(login({}))).toBe('https://forum.example.com')
    expect(websiteOf(login({ url: 'ftp://files.example.com', urls: [{ label: '', url: 'http://forum.example.com/login' }] }))).toBe('http://forum.example.com/login')
    expect(websiteOf(login({ url: '' }))).toBeNull()
  })

  it.each(['en', 'de', 'pl', 'nb'] as const)('names every alert and its note in %s, dates in the reader’s language', (language) => {
    const t = textFor(language)
    for (const issue of ISSUES) expect(issueTitle(issue, t)).not.toBe(issue)
    const note = watchNote({ issue: 'expiring', date: '2026-12-20', group: 0 }, language, t)
    expect(note).toContain(localDate('2026-12-20', language))
    expect(watchNote({ issue: 'reused', date: '', group: 1 }, language, t)).toContain('2')
  })

  it('offers ignore or restore in the row menu, disabled for people who can’t edit the item', () => {
    const t = textFor('en')
    const ids = (entries: ReturnType<typeof watchMenu>) => entries.flatMap((e) => ('id' in e ? [[e.id, e.disabled ?? false]] : []))
    expect(ids(watchMenu(false, true, t))).toEqual([['open', false], ['ignore', false], ['ignoreAll', false]])
    expect(ids(watchMenu(true, false, t))).toEqual([['open', false], ['restore', true], ['restoreAll', true]])
  })
})

it('omits local HTTP origins but still reports a public HTTP URL on the same item', () => {
  const site = (url: string) => ({ ...EMPTY, url })
  for (const url of [
    'http://localhost:3000', 'http://app.localhost/', 'http://127.0.0.1/',
    'http://10.12.0.1/', 'http://172.16.0.1/', 'http://192.168.1.1/', 'http://169.254.1.1/',
    'http://[::1]:8000/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::ffff:192.168.1.1]/',
  ]) expect(unsecured(site(url)), url).toBe(false)
  expect(unsecured(site('http://public.example'))).toBe(true)
  expect(unsecured(site('http://localhost.example'))).toBe(true)
  expect(unsecured(site('http://172.32.0.1'))).toBe(true)
  expect(unsecured(site('https://public.example'))).toBe(false)
  expect(unsecured({ ...site('http://localhost'), urls: [{ label: 'Live', url: 'http://public.example' }] })).toBe(true)
})
