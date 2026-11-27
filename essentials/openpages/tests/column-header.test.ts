import { describe, expect, it } from 'vitest'
import { stringsFor } from '../src/i18n'
import { headerChoice, headerEntries } from '../src/pages/row-extras'
import { calculationOf } from '../src/pages/view-display'
import { as } from './helpers'

type Made = { id: string }
type View = { groupBy: string | null; subGroupBy: string | null; display: { calculations?: Record<string, string> } }

const t = stringsFor('en')
const employee = as('employee')

describe('a column header groups and calculates', () => {
  it('offers Group by this property for groupable types and Calculate with the footer choices', () => {
    const calculation = calculationOf('amount', 'number', { calculations: { amount: 'sum' } }, undefined, true, t, (d) => d)
    const entries = headerEntries(t, { groupBy: 'amount' }, 'amount', 'number', calculation)
    expect(entries.map((e) => ('id' in e ? e.id : e.type))).toEqual(['group-by', 'calc'])
    expect(entries[0]).toMatchObject({ label: t.groupByProperty, checked: true })
    const calc = entries[1]!
    const items = 'items' in calc ? (calc.items ?? []) : []
    expect(items.flatMap((m) => ('id' in m ? [m.id] : []))).toContain('calc:sum')
    expect(items.find((m) => 'id' in m && m.id === 'calc:sum')).toMatchObject({ checked: true })
    expect(headerEntries(t, { groupBy: null }, 'title', 'title', undefined)).toEqual([])
  })

  it('turns a choice into a change of the view', () => {
    const view = { groupBy: 'a', subGroupBy: 'b' }
    expect(headerChoice('calc:none', 'x', view)).toEqual({ display: { calculations: { x: null } } })
    expect(headerChoice('calc:sum', 'x', view)).toEqual({ display: { calculations: { x: 'sum' } } })
    expect(headerChoice('group-by', 'a', view)).toEqual({ clearGroup: true })
    expect(headerChoice('group-by', 'b', view)).toEqual({ groupBy: 'b', clearSubGroup: true })
    expect(headerChoice('rename', 'x', view)).toBeNull()
  })

  it('[S700] groups a table by a property and keeps its calculation, chosen from the column header', async () => {
    const own = (await employee.action<{ own: string }>('enter', {})).own
    const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Budget' })).id
    const [amount, view] = await Promise.all([
      employee.action<Made>('addProperty', { database: db, name: 'Amount', type: 'number' }).then((p) => p.id),
      employee.action<Made>('createView', { database: db, name: 'All', type: 'table' }).then((v) => v.id),
    ])
    const none = { groupBy: null, subGroupBy: null }
    await employee.action('updateView', { view, ...headerChoice('calc:sum', amount, none) })
    const grouped = await employee.action<View>('updateView', { view, ...headerChoice('group-by', amount, none) })
    expect(grouped).toMatchObject({ groupBy: amount, display: { calculations: { [amount]: 'sum' } } })
    expect(await employee.action<View>('updateView', { view, ...headerChoice('group-by', amount, grouped) })).toMatchObject({ groupBy: null })
  })
})
