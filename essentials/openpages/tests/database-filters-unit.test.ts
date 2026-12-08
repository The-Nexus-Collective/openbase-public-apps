import { describe, expect, it } from 'vitest'
import type { DatabaseProperty, DatabaseSchema, ViewFilter } from '../openbase.app'
import { cleanFilters, resolveFilter, rowMatches, type RowValues, type ViewRow } from '../server/database'

const prop = (id: string, type: DatabaseProperty['type'], extra: Partial<DatabaseProperty> = {}): DatabaseProperty => ({ id, name: id, type, slot: `${type}1`, ...extra })
const row = (title: string, values: RowValues = {}): ViewRow => ({ id: title, title, icon: null, values })
const kept = (schema: DatabaseSchema, rows: ViewRow[], filters: ViewFilter[], opts: { zone?: string | null; me?: string | null; today?: string } = {}) => {
  const resolved = opts.today ? filters.map((f) => resolveFilter(f, { zone: null, me: opts.me ?? null, today: opts.today! })) : filters
  return rows.filter((r) => rowMatches(schema, resolved, r, opts.zone ?? null, opts.me ?? null)).map((r) => r.title).sort()
}

describe('filters on every property type', () => {
  const schema: DatabaseSchema = { properties: [prop('city', 'text'), prop('site', 'url'), prop('staff', 'number')] }
  const shops = [row('Bakery', { city: 'Oslo', site: 'https://bakery.example', staff: 4 }), row('Florist', { city: 'Bergen', staff: 2 }), row('Grocer', { city: 'Oslo', staff: 9 }), row('Kiosk', { city: null, site: null, staff: null })]
  const each = (sets: ViewFilter[][]) => sets.map((filters) => kept(schema, shops, filters))

  it('filters text and url by their operators', () => {
    expect(each([
      [{ property: 'city', op: 'is', value: 'Oslo' }],
      [{ property: 'city', op: 'contains', value: 'erg' }],
      [{ property: 'city', op: 'empty' }],
      [{ property: 'site', op: 'filled' }],
    ])).toEqual([['Bakery', 'Grocer'], ['Florist'], ['Kiosk'], ['Bakery']])
  })

  it('compares numbers by is, is not, greater and less, combines them, finds empty ones and refuses a number that is not one', () => {
    expect(each([
      [{ property: 'staff', op: 'is', value: 4 }],
      [{ property: 'staff', op: 'isNot', value: 4 }],
      [{ property: 'staff', op: 'gt', value: 4 }],
      [{ property: 'staff', op: 'gte', value: 4 }],
      [{ property: 'staff', op: 'lt', value: 4 }],
      [{ property: 'staff', op: 'lte', value: 4 }, { property: 'city', op: 'is', value: 'Oslo' }],
      [{ property: 'staff', op: 'empty' }],
    ])).toEqual([['Bakery'], ['Florist', 'Grocer', 'Kiosk'], ['Grocer'], ['Bakery', 'Grocer'], ['Florist'], ['Bakery'], ['Kiosk']])
    expect(() => cleanFilters(schema, [{ property: 'staff', op: 'isNot', value: 'four' }])).toThrow()
  })

  it('filters relations by a linked row or by being empty', () => {
    const relations: DatabaseSchema = { properties: [prop('client', 'relation', { relation: 'clients' })] }
    const invoices = [row('March', { client: ['acme'] }), row('April', { client: ['acme', 'globex'] }), row('Draft', { client: [] })]
    expect([
      [{ property: 'client', op: 'has', value: 'globex' }],
      [{ property: 'client', op: 'has', value: 'acme' }],
      [{ property: 'client', op: 'empty' }],
      [{ property: 'client', op: 'filled' }],
    ].map((filters) => kept(relations, invoices, filters as ViewFilter[]))).toEqual([['April'], ['April', 'March'], ['Draft'], ['April', 'March']])
  })

  it('filters when and by whom a row was made or changed, and formulas by their result', () => {
    const orders: DatabaseSchema = { properties: [prop('made', 'created'), prop('changed', 'edited'), prop('by', 'createdBy'), prop('changer', 'editedBy'), prop('double', 'formula'), prop('label', 'formula'), prop('big', 'formula')] }
    const at = '2026-03-18T10:00:00.000Z'
    const rows = [row('Pens', { made: at, changed: at, by: 'emp', changer: 'emp', double: 2, label: 'small', big: false }), row('Paper', { made: at, changed: at, by: 'emp', changer: 'emp', double: 10, label: 'big', big: true })]
    expect([
      [{ property: 'made', op: 'gte', value: '2026-03-18' }, { property: 'made', op: 'lte', value: '2026-03-18' }],
      [{ property: 'made', op: 'lte', value: '2026-03-17' }],
      [{ property: 'changed', op: 'before', value: '2026-03-19' }],
      [{ property: 'changed', op: 'after', value: '2026-03-18' }],
      [{ property: 'by', op: 'is', value: 'emp' }],
      [{ property: 'changer', op: 'is', value: 'col' }],
      [{ property: 'double', op: 'gt', value: 4 }],
      [{ property: 'double', op: 'is', value: '2' }],
      [{ property: 'label', op: 'contains', value: 'sma' }],
      [{ property: 'big', op: 'is', value: true }],
      [{ property: 'big', op: 'is', value: false }],
    ].map((filters) => kept(orders, rows, filters as ViewFilter[]))).toEqual([['Paper', 'Pens'], [], ['Paper', 'Pens'], [], ['Paper', 'Pens'], [], ['Paper'], ['Pens'], ['Pens'], ['Paper'], ['Pens']])
  })

  it("compares the day a row was made in the reader's time zone, not the UTC day", () => {
    const diary: DatabaseSchema = { properties: [prop('made', 'created')] }
    const entry = [row('Entry', { made: '2026-03-18T12:00:00.000Z' })]
    const day: ViewFilter[] = [{ property: 'made', op: 'gte', value: '2026-03-19' }, { property: 'made', op: 'lte', value: '2026-03-19' }]
    expect(kept(diary, entry, day, { zone: 'Pacific/Kiritimati' })).toEqual(['Entry'])
    expect(kept(diary, entry, day, { zone: 'Etc/GMT+12' })).toEqual([])
    expect(kept(diary, entry, day, { zone: 'Not/AZone' })).toEqual(kept(diary, entry, day))
  })
})

describe('filter operators as in Notion', () => {
  const TODAY = '2026-03-18'
  const schema: DatabaseSchema = {
    properties: [
      prop('note', 'text'),
      prop('kind', 'select', { options: [{ id: 'bug', label: 'Bug', color: null }, { id: 'idea', label: 'Idea', color: null }] }),
      prop('tags', 'multi', { options: [{ id: 'web', label: 'web', color: null }, { id: 'app', label: 'app', color: null }] }),
      prop('owner', 'person'),
      prop('due', 'date'),
      prop('size', 'number'),
    ],
  }
  const due = (start: string) => ({ start, end: null })
  const tasks = [
    row('Alpha', { note: 'Fix the login page', kind: 'bug', tags: ['web'], owner: ['emp'], due: due('2026-03-16'), size: 3 }),
    row('Beta', { note: 'Login on phones', kind: 'idea', tags: ['app'], owner: ['col'], due: due('2026-03-18'), size: 1 }),
    row('Gamma', { note: 'Write the guide', kind: 'bug', tags: ['web', 'app'], owner: [], due: due('2026-03-19'), size: 3 }),
    row('Delta', { note: null, kind: null, tags: [], owner: [], due: due('2026-03-25'), size: 2 }),
    row('Epsilon', { note: 'Old guide', kind: null, tags: [], owner: [], due: due('2026-02-20'), size: 2 }),
    row('Zeta', { note: null, kind: 'idea', tags: [], owner: [], due: due('2026-04-10'), size: 1 }),
  ]
  const expectEach = (cases: [ViewFilter[], string[]][], refused: ViewFilter[][]) => {
    expect(cases.map(([filters]) => kept(schema, tasks, filters, { me: 'emp', today: TODAY }))).toEqual(cases.map(([, want]) => want))
    for (const filters of refused) expect(() => cleanFilters(schema, filters)).toThrow()
  }

  it('filters text by does not contain, starts with, ends with and is not, choices and people by does not contain, and people by me', () => {
    expectEach(
      [
        [[{ property: 'note', op: 'notContains', value: 'login' }], ['Delta', 'Epsilon', 'Gamma', 'Zeta']],
        [[{ property: 'note', op: 'startsWith', value: 'login' }], ['Beta']],
        [[{ property: 'note', op: 'endsWith', value: 'GUIDE' }], ['Epsilon', 'Gamma']],
        [[{ property: 'note', op: 'isNot', value: 'Old guide' }], ['Alpha', 'Beta', 'Delta', 'Gamma', 'Zeta']],
        [[{ property: 'title', op: 'startsWith', value: 'e' }], ['Epsilon']],
        [[{ property: 'kind', op: 'isNot', value: ['bug'] }], ['Beta', 'Delta', 'Epsilon', 'Zeta']],
        [[{ property: 'tags', op: 'hasNot', value: 'web' }], ['Beta', 'Delta', 'Epsilon', 'Zeta']],
        [[{ property: 'owner', op: 'hasNot', value: 'col' }], ['Alpha', 'Delta', 'Epsilon', 'Gamma', 'Zeta']],
        [[{ property: 'owner', op: 'has', value: '@me' }], ['Alpha']],
        [[{ property: 'owner', op: 'hasNot', value: '@me' }], ['Beta', 'Delta', 'Epsilon', 'Gamma', 'Zeta']],
      ],
      [[{ property: 'note', op: 'startsWith', value: '' }], [{ property: 'kind', op: 'startsWith', value: 'B' }]],
    )
  })

  it("filters dates relative to the reader's today, between two dates and within a period", () => {
    expectEach(
      [
        [[{ property: 'due', op: 'is', value: '@today' }], ['Beta']],
        [[{ property: 'due', op: 'is', value: '@tomorrow' }], ['Gamma']],
        [[{ property: 'due', op: 'before', value: '@weekAgo' }], ['Epsilon']],
        [[{ property: 'due', op: 'gte', value: '@weekAhead' }], ['Delta', 'Zeta']],
        [[{ property: 'due', op: 'after', value: '@monthAgo' }, { property: 'due', op: 'lte', value: '@yesterday' }], ['Alpha', 'Epsilon']],
        [[{ property: 'due', op: 'between', value: ['2026-02-01', '2026-03-16'] }], ['Alpha', 'Epsilon']],
        [[{ property: 'due', op: 'within', value: 'this:week' }], ['Alpha', 'Beta', 'Gamma']],
        [[{ property: 'due', op: 'within', value: 'this:month' }], ['Alpha', 'Beta', 'Delta', 'Gamma']],
        [[{ property: 'due', op: 'within', value: 'past:7:day' }], ['Alpha', 'Beta']],
        [[{ property: 'due', op: 'within', value: 'next:1:month' }], ['Beta', 'Delta', 'Gamma', 'Zeta']],
      ],
      [[{ property: 'due', op: 'within', value: 'past:0:day' }], [{ property: 'due', op: 'between', value: ['2026-03-16', '2026-02-01'] }]],
    )
  })
})
