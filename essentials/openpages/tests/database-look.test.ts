import { describe, expect, it } from 'vitest'
import type { ColorRule, DatabaseProperty, DatabaseSchema } from '../openbase.app'
import { chartOf } from '../server/chart'
import { cleanColors, colorsOf, colorsWithout, scopeOf, type ViewRow } from '../server/database'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import type { Block } from '../shared/blocks/types'
import { arranged, iconOf, opened } from '../src/pages/page-layout'
import { movedRule } from '../src/pages/view-colors'
import { tintOf } from '../src/pages/view-display'

const size: DatabaseProperty = { id: 'n', name: 'Size', type: 'number', slot: 'number1' }
const stage: DatabaseProperty = { id: 's', name: 'Stage', type: 'select', slot: 'select1', options: [{ id: 'todo', label: 'Todo', color: 'gray' }, { id: 'done', label: 'Done', color: 'green' }] }
const due: DatabaseProperty = { id: 'd', name: 'Due', type: 'date', slot: 'date1' }
const schema: DatabaseSchema = { properties: [size, stage, due] }
const row = (id: string, title: string, values: ViewRow['values']): ViewRow => ({ id, title, icon: null, values })
const rule = (color: ColorRule['color'], filters: ColorRule['filters'], match: ColorRule['match'] = 'and'): ColorRule => ({ color, match, filters, groups: [] })

describe('conditional colour of a view', () => {
  const rows = [
    row('big', 'Big launch', { n: 9, s: 'todo', d: { start: '2026-11-20', end: null } }),
    row('small', 'Small fix', { n: 1, s: 'done', d: { start: '2026-12-01', end: null } }),
    row('plain', 'Plain', { n: 3, s: null, d: null }),
  ]
  const scope = scopeOf(null, 'me', '2026-11-25')

  it('colours each row with the first rule it matches, and leaves rows no rule matches', () => {
    const rules = [rule('red', [{ property: 'n', op: 'gt', value: 5 }]), rule('green', [{ property: 's', op: 'is', value: 'done' }, { property: 'n', op: 'gt', value: 100 }], 'or'), rule('blue', [{ property: 'title', op: 'contains', value: 'launch' }])]
    expect(colorsOf(schema, rules, rows, scope)).toEqual({ big: 'red', small: 'green' })
  })

  it('reads days relative to the reader\'s today and ignores rules without a condition or on a deleted property', () => {
    const rules = [rule('gray', []), rule('pink', [{ property: 'gone', op: 'filled' }]), rule('orange', [{ property: 'd', op: 'before', value: '@today' }])]
    expect(colorsOf(schema, rules, rows, scope)).toEqual({ big: 'orange' })
    expect(colorsOf(schema, undefined, rows, scope)).toEqual({})
  })

  it('keeps colour rules only with a colour of the palette, known properties and at most ten rules', () => {
    expect(cleanColors(schema, [{ color: 'purple', filters: [{ property: 'n', op: 'lt', value: 2 }] }])).toEqual([{ color: 'purple', match: 'and', filters: [{ property: 'n', op: 'lt', value: 2 }], groups: [] }])
    expect(() => cleanColors(schema, [{ color: 'teal', filters: [] }])).toThrow(/colour/)
    expect(() => cleanColors(schema, [{ color: 'red', filters: [{ property: 'nope', op: 'is', value: 1 }] }])).toThrow()
    expect(() => cleanColors(schema, Array.from({ length: 11 }, () => ({ color: 'red', filters: [] })))).toThrow(/10/)
    expect(() => cleanColors(schema, 'red')).toThrow(/list/)
  })

  it('takes a deleted or retyped property out of the colour rules, and changes nothing when no rule names it', () => {
    const rules = [rule('red', [{ property: 'n', op: 'gt', value: 5 }, { property: 's', op: 'is', value: 'done' }]), { ...rule('blue', []), groups: [{ match: 'or' as const, filters: [{ property: 'n', op: 'lt' as const, value: 1 }] }] }]
    expect(colorsWithout({ colors: rules }, 'n')).toEqual([rule('red', [{ property: 's', op: 'is', value: 'done' }]), rule('blue', [])])
    expect(colorsWithout({ colors: rules }, 'd')).toBeNull()
    expect(colorsWithout({}, 'n')).toBeNull()
  })

  it('moves a rule up or down, and keeps the ends', () => {
    const rules = [rule('red', []), rule('green', []), rule('blue', [])]
    expect(movedRule(rules, 2, -1).map((r) => r.color)).toEqual(['red', 'blue', 'green'])
    expect(movedRule(rules, 0, -1)).toBe(rules)
  })

  it('hands every colour of a rule to the shell as a tint', () => {
    expect([tintOf('red'), tintOf('brown'), tintOf('purple'), tintOf('pink'), tintOf('teal'), tintOf(undefined)]).toEqual(['red', 'brown', 'purple', 'pink', undefined, undefined])
  })
})

describe('page layout of the rows of a database', () => {
  const button: DatabaseProperty = { id: 'b', name: 'Ship', type: 'button', slot: '' }
  const all = [size, stage, due, button]

  it('puts the chosen properties at the top in their order, leaves the hidden ones out and the rest in the panel', () => {
    const placed = arranged(all, { top: ['d', 'n'], hidden: ['s'], hideEmpty: false, collapsed: true, whenEmpty: [], icons: true }, { n: 2 })
    expect(placed.top.map((p) => p.id)).toEqual(['d', 'n'])
    expect(placed.panel.map((p) => p.id)).toEqual(['b'])
    expect(placed.empty).toEqual([])
  })

  it('sets empty properties apart when they are hidden, and shows everything without a layout', () => {
    const placed = arranged(all, { top: [], hidden: [], hideEmpty: true, collapsed: false, whenEmpty: [], icons: true }, { n: 0, s: null, d: null })
    expect(placed.panel.map((p) => p.id)).toEqual(['n', 'b'])
    expect(placed.empty.map((p) => p.id)).toEqual(['s', 'd'])
    expect(arranged(all, null, {}).panel).toHaveLength(4)
  })

  it('hides only the properties chosen to hide while empty, and shows them once they have a value', () => {
    const layout = { top: [], hidden: [], hideEmpty: false, collapsed: false, whenEmpty: ['s', 'd'], icons: true }
    expect(arranged(all, layout, { s: null, d: null }).empty.map((p) => p.id)).toEqual(['s', 'd'])
    expect(arranged(all, layout, { s: 'todo', d: null }).panel.map((p) => p.id)).toEqual(['n', 's', 'b'])
  })

  it('opens an older layout that hid every empty property as each of them hidden when empty', () => {
    expect(opened({ top: ['n'], hidden: ['b'], hideEmpty: true, collapsed: false, whenEmpty: [], icons: true }, all)).toMatchObject({ hideEmpty: false, whenEmpty: ['s', 'd'] })
  })

  it('shows the icon of each property type unless the layout turns icons off', () => {
    expect(iconOf(due, null)).toBe('calendar')
    expect(iconOf(due, { top: [], hidden: [], hideEmpty: false, collapsed: false, whenEmpty: [], icons: false })).toBeUndefined()
  })
})

describe('number chart', () => {
  it('measures every row of the view in one figure, whatever the chart groups by', () => {
    const rows = [{ values: { n: 4, s: 'todo' } }, { values: { n: 6, s: 'done' } }]
    const spec = { kind: 'number' as const, groupBy: 's', step: 'month' as const, measure: 'sum' as const, of: 'n', order: 'property' as const, labels: false, legend: true, hideEmpty: false }
    expect(chartOf(schema, spec, rows, (iso) => iso)).toEqual({ by: null, groups: [{ id: 'all', label: '', color: null, value: 10, rows: 2, ids: [] }], total: 10, more: false })
  })
})

describe('linked view block in markdown', () => {
  it('writes a linked view as a link to its database and reads it back as the same block', () => {
    const blocks = [{ id: 'b1', type: 'linkedView', props: { page: 'db123', title: 'Tasks' }, content: [], children: [] }] as unknown as Block[]
    const markdown = toMarkdown(blocks)
    expect(markdown.trim()).toBe('[Tasks](/pages/db123 "linked")')
    expect(fromMarkdown(markdown).blocks[0]).toMatchObject({ type: 'linkedView', props: { page: 'db123', title: 'Tasks' } })
  })
})
