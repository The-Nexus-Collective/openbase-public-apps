import { describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Made = { id: string }
type Property = { id: string; options?: { id: string; label: string }[] }
type Row = { id: string; title: string; source?: string; values: Record<string, unknown> }
type Queried = { rows: Row[]; views: { id: string }[]; matching: number }

const employee = as('employee')

const stages = { name: 'Stage', type: 'select', options: [{ label: 'Open', color: 'gray' }, { label: 'Won', color: 'green' }] }
const optionId = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id

const at = prepared(async () => {
  const { own } = await employee.action<{ own: string }>('enter', {})
  const [orders, old] = await Promise.all([employee.action<Made>('createDatabase', { parent: own, title: 'Orders' }), employee.action<Made>('createDatabase', { parent: own, title: 'Old orders' })])
  const [stage, oldStage, amount, oldAmount] = await Promise.all([
    employee.action<Property>('addProperty', { database: orders.id, ...stages }),
    employee.action<Property>('addProperty', { database: old.id, ...stages, options: [...stages.options].reverse() }),
    employee.action<Property>('addProperty', { database: orders.id, name: 'Amount', type: 'number' }),
    employee.action<Property>('addProperty', { database: old.id, name: 'amount', type: 'number' }),
  ])
  const [, , , , , queried] = await Promise.all([
    employee.action('addRow', { database: orders.id, title: 'New open', values: { [stage.id]: optionId(stage, 'Open'), [amount.id]: 20 } }),
    employee.action('addRow', { database: orders.id, title: 'New won', values: { [stage.id]: optionId(stage, 'Won'), [amount.id]: 5 } }),
    employee.action('addRow', { database: old.id, title: 'Old open', values: { [oldStage.id]: optionId(oldStage, 'Open'), [oldAmount.id]: 50 } }),
    employee.action('addRow', { database: old.id, title: 'Old won', values: { [oldStage.id]: optionId(oldStage, 'Won'), [oldAmount.id]: 1 } }),
    employee.action('addDataSource', { database: orders.id, source: old.id }),
    employee.action<Queried>('queryView', { database: orders.id }),
  ])
  return { orders: orders.id, old: old.id, stage, amount: amount.id, table: queried.views[0]!.id }
})

const mixedView = (extra: Record<string, unknown> = {}) => employee.action<Made>('createView', { database: at.orders, name: 'All orders', type: 'table', display: { mixed: true }, ...extra })
const read = async (view: string) => (await employee.action<Queried>('queryView', { database: at.orders, view })).rows

describe('rows of several data sources in one view', () => {
  it('shows the rows of every source with values matched by property name and type', async () => {
    const rows = await read((await mixedView()).id)
    expect(rows.find((r) => r.title === 'Old open')).toMatchObject({ source: at.old, values: { [at.stage.id]: optionId(at.stage, 'Open'), [at.amount]: 50 } })
    expect(rows.map((r) => r.title).sort()).toEqual(['New open', 'New won', 'Old open', 'Old won'])
  })

  it('filters and sorts the rows of every source together', async () => {
    const view = await mixedView({ filters: [{ property: at.stage.id, op: 'is', value: optionId(at.stage, 'Open') }], sorts: [{ property: at.amount, direction: 'desc' }] })
    expect((await read(view.id)).map((r) => r.title)).toEqual(['Old open', 'New open'])
  })

  it('keeps other views to the database\'s own rows', async () => {
    expect((await read(at.table)).map((r) => r.source ?? null)).toEqual([null, null])
  })
})
