import { expect, it } from 'vitest'
import { EMPTY, type Contents } from '../../src/item'
import { found } from '../../src/search'
import { DEFAULT_SORT, NO_FILTER, RECENT_ROWS, facets, monogram, recentRows, shownRows, sortRows, tagList, within, type Listable, type SortBy } from '../../src/listing'
import { applyPreferences, DEFAULT_IDLE, idleMinutes, idleText, keepIdle, keepSort, savedPreferences, savedSort } from '../../src/preferences'
import { sorted, sortMenu } from '../../src/item-filters'
import { textFor } from '../../src/i18n'

const t = textFor('en')
const item = (id: string, change: Partial<Contents>, createdAt = '2026-01-01T00:00:00.000Z', updatedAt = createdAt): Listable => ({ record: { id, createdAt, updatedAt }, content: { ...EMPTY, ...change } })
const titles = (rows: Listable[]) => rows.map((row) => row.content.title)

it('sorts by title in the person\'s language, ignoring case, numbers in order', () => {
  const rows = [item('1', { title: 'zebra' }), item('2', { title: 'Äpfel' }), item('3', { title: 'apple' }), item('4', { title: 'Item 10' }), item('5', { title: 'Item 9' })]
  expect(titles(sortRows(rows, DEFAULT_SORT, 'de', (r) => r.content.title))).toEqual(['Äpfel', 'apple', 'Item 9', 'Item 10', 'zebra'])
  expect(titles(sortRows(rows, DEFAULT_SORT, 'sv', (r) => r.content.title))).toEqual(['apple', 'Item 9', 'Item 10', 'zebra', 'Äpfel'])
  expect(titles(sortRows(rows, { by: 'title', ascending: false }, 'de', (r) => r.content.title))).toEqual(['zebra', 'Item 10', 'Item 9', 'apple', 'Äpfel'])
})

it('sorts by date created or modified, either way, with the title breaking ties as Vault for Mac does', () => {
  const rows = [
    item('a', { title: 'Old, edited today' }, '2026-01-01T00:00:00.000Z', '2026-11-26T09:00:00.000Z'),
    item('b', { title: 'New' }, '2026-11-01T00:00:00.000Z'),
    item('c', { title: 'Also new' }, '2026-11-01T00:00:00.000Z'),
  ]
  const by = (sort: Parameters<typeof sortRows>[1]) => titles(sortRows(rows, sort, 'en', (r) => r.content.title))
  expect(by({ by: 'created', ascending: true })).toEqual(['Old, edited today', 'Also new', 'New'])
  expect(by({ by: 'created', ascending: false })).toEqual(['Also new', 'New', 'Old, edited today'])
  expect(by({ by: 'modified', ascending: false })).toEqual(['Old, edited today', 'Also new', 'New'])
})

it('finds what Vault for Mac finds: notes, section titles, field labels and visible values, never hidden values', () => {
  const content: Contents = { ...EMPTY, title: 'Server', notes: 'rack 4', type: 'Server', sections: [{ title: 'Admin console', fields: [{ label: 'Port', value: '8443', concealed: false }, { label: 'Root', value: 'hunter2', concealed: true }] }] }
  for (const query of ['rack', 'admin', 'port', '8443', 'root', 'server']) expect([query, found(content, query, t)]).toEqual([query, true])
  expect(found(content, 'hunter', t)).toBe(false)
})

it('lists items whose title matches before those that match elsewhere, and keeps archived items out unless the Archive is shown', () => {
  const rows = [item('1', { title: 'Zulu', notes: 'bank pin' }), item('2', { title: 'Bank' }), item('3', { title: 'Bank old', archived: true }), item('4', { title: 'Alpha', username: 'bank@example.com' })]
  expect(titles(shownRows(rows, { ...NO_FILTER, query: ' BANK ' }, DEFAULT_SORT, 'en', t))).toEqual(['Bank', 'Alpha', 'Zulu'])
  expect(titles(shownRows(rows, { ...NO_FILTER, query: 'bank', archive: true }, DEFAULT_SORT, 'en', t))).toEqual(['Bank old'])
})

it('groups tags across case under the most used spelling, counts each item once and filters by any spelling', () => {
  const rows = [item('1', { title: 'A', tags: ['Work', 'work '] }), item('2', { title: 'B', tags: ['work'] }), item('3', { title: 'C', tags: ['work', 'Ärger'] }), item('4', { title: 'D', tags: ['Bank'], archived: true })]
  expect(tagList(rows.filter((r) => !r.content.archived).map((r) => r.content), 'de')).toEqual([{ name: 'Ärger', label: 'Ärger', parent: '', count: 1 }, { name: 'work', label: 'work', parent: '', count: 3 }])
  const shown = facets(rows, false, 'de')
  expect(shown.tags.map((tag) => tag.name)).toEqual(['Ärger', 'work'])
  expect(titles(shownRows(rows, within({ ...NO_FILTER, tag: 'WORK' }, shown), DEFAULT_SORT, 'en', t))).toEqual(['A', 'B', 'C'])
  expect(within({ ...NO_FILTER, tag: 'Bank', category: 'Server' }, shown)).toEqual(NO_FILTER)
  expect(facets(rows, true, 'de').tags).toEqual([{ name: 'Bank', label: 'Bank', parent: '', count: 1 }])
})

it('shows a login as a letter, as Vault for Mac does without a website icon', () => {
  expect(monogram('  bank', 'en')).toBe('B')
  expect(monogram('istanbul', 'tr')).toBe('İ')
  expect(monogram('😀 smile', 'en')).toBe('😀')
  expect(monogram('', 'en')).toBe('•')
})

it('keeps the sort and an idle limit Vault for Mac offers while the page is open', () => {
  expect([savedSort(), idleMinutes()]).toEqual([DEFAULT_SORT, DEFAULT_IDLE])
  keepSort({ by: 'modified', ascending: false })
  keepIdle(240)
  keepIdle(7)
  expect([savedSort(), idleMinutes()]).toEqual([{ by: 'modified', ascending: false }, 240])
})

it('takes the saved sort and idle limit back after a reload, and ignores ones Vault does not offer', () => {
  applyPreferences(null)
  expect(savedPreferences()).toEqual({ sortBy: 'modified', ascending: false, idleMinutes: 240 })
  applyPreferences({ sortBy: 'created', ascending: true, idleMinutes: 30 })
  expect([savedSort(), idleMinutes()]).toEqual([{ by: 'created', ascending: true }, 30])
  applyPreferences({ sortBy: 'size' as SortBy, ascending: false, idleMinutes: 7 })
  expect(savedPreferences()).toEqual({ sortBy: 'created', ascending: true, idleMinutes: 30 })
})

it.each([
  ['en', ['1 minute', '5 minutes', '1 hour', '4 hours']],
  ['de', ['1 Minute', '5 Minuten', '1 Stunde', '4 Stunden']],
  ['pl', ['1 minuta', '5 minut', '1 godzina', '4 godziny']],
  ['nb', ['1 minutt', '5 minutter', '1 time', '4 timer']],
])('names idle limits in %s', (locale, names) => {
  expect([1, 5, 60, 240].map((minutes) => idleText(minutes, locale))).toEqual(names)
})

it('offers the sort fields and order of Vault for Mac with the current ones ticked, and changes only what was picked', () => {
  const menu = sortMenu({ by: 'created', ascending: false }, t)
  expect(menu.map((group) => 'items' in group && group.items?.map((entry) => 'id' in entry && [entry.id, entry.label, !!entry.checked]))).toEqual([
    [['by:title', 'Title', false], ['by:modified', 'Date modified', false], ['by:created', 'Date created', true], ['by:recent', 'Recently opened', false]],
    [['asc', 'Ascending', false], ['desc', 'Descending', true]],
  ])
  expect(sorted(DEFAULT_SORT, 'by:modified')).toEqual({ by: 'modified', ascending: true })
  expect(sorted(DEFAULT_SORT, 'desc')).toEqual({ by: 'title', ascending: false })
  expect(sorted(DEFAULT_SORT, 'by:size')).toEqual(DEFAULT_SORT)
  expect(sorted(DEFAULT_SORT, 'by:recent')).toEqual({ by: 'recent', ascending: false })
  expect(sorted({ by: 'recent', ascending: true }, 'by:recent')).toEqual({ by: 'recent', ascending: true })
})

it('sorts by recent use as Vault for Mac does: newest first by default, items never opened last by title', () => {
  const rows = [item('a', { title: 'Alpha' }), item('b', { title: 'Bravo' }), item('c', { title: 'Charlie' }), item('d', { title: 'Delta' })]
  const opened = ['c', 'a']
  const by = (ascending: boolean) => titles(sortRows(rows, { by: 'recent', ascending }, 'en', (r) => r.content.title, opened))
  expect(by(false)).toEqual(['Charlie', 'Alpha', 'Bravo', 'Delta'])
  expect(by(true)).toEqual(['Alpha', 'Charlie', 'Bravo', 'Delta'])
  expect(titles(shownRows(rows, { ...NO_FILTER, query: 'a' }, { by: 'recent', ascending: false }, 'en', t, () => '', opened))).toEqual(['Charlie', 'Alpha', 'Bravo', 'Delta'])
})

it('lists up to ten recently opened items, newest first, leaving out archived, damaged and unknown ones', () => {
  const rows = [item('a', { title: 'Alpha' }), item('b', { title: 'Bravo', archived: true }), { ...item('c', { title: '' }), damaged: true as const }, item('d', { title: 'Delta' })]
  expect(titles(recentRows(rows, ['gone', 'd', 'b', 'c', 'a']))).toEqual(['Delta', 'Alpha'])
  const many = Array.from({ length: 12 }, (_, i) => item(`${i}`, { title: `Item ${i}` }))
  expect(recentRows(many, many.map((row) => row.record.id))).toHaveLength(RECENT_ROWS)
})
