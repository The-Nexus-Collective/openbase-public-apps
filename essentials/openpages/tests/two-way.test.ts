import { beforeAll, describe, expect, it } from 'vitest'
import { as, prepared, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; name: string; type: string; relation?: string | null; pair?: string }
type Values = Record<string, unknown>
type TwoWay = { property: Property; paired: Property | null; filling: boolean }

const employee = as('employee')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await employee.action<Made>('createDatabase', { parent: own, title })).id
const addRow = async (db: string, title: string, values: Values = {}) => (await employee.action<Made>('addRow', { database: db, title, values })).id
const valuesOf = async (row: string) => (await employee.action<{ row: { values: Values } }>('row', { page: row })).row.values

async function linked() {
  const [projects, tasks] = await Promise.all([database('Projects'), database('Tasks')])
  const project = await employee.action<Property>('addProperty', { database: tasks, name: 'Project', type: 'relation', relation: projects })
  const [apollo, gemini] = await Promise.all([addRow(projects, 'Apollo'), addRow(projects, 'Gemini')])
  return { projects, tasks, project, apollo, gemini }
}

const both = prepared(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
  const made = await linked()
  const on = await employee.action<TwoWay>('setTwoWay', { database: made.tasks, property: made.project.id, on: true, name: 'Tasks' })
  return { ...made, back: on.paired! }
})

describe('two-way relations', () => {
  it('adds the property on the other database and fills in rows linked before', async () => {
    const { tasks, project, apollo } = await linked()
    const launch = await addRow(tasks, 'Launch', { [project.id]: [apollo] })
    const on = await employee.action<TwoWay>('setTwoWay', { database: tasks, property: project.id, on: true })
    await settle()
    expect(on.paired).toMatchObject({ name: 'Tasks', type: 'relation', relation: tasks, pair: project.id })
    expect((await valuesOf(apollo))[on.paired!.id]).toEqual([launch])
    expect(on.property.pair).toBe(on.paired!.id)
  })

  it('shows a link set on one side on the other', async () => {
    const { tasks, project, projects, back } = both
    const [task, apollo] = await Promise.all([addRow(tasks, 'Design'), addRow(projects, 'Apollo')])
    await employee.action('setCell', { row: task, property: project.id, value: [apollo] })
    expect((await valuesOf(apollo))[back.id]).toEqual([task])
  })

  it('takes a link away on the other side when it is removed', async () => {
    const { tasks, project, projects, back } = both
    const apollo = await addRow(projects, 'Mercury')
    const task = await addRow(tasks, 'Review', { [project.id]: [apollo] })
    await employee.action('setCells', { row: task, values: { [project.id]: [] } })
    expect((await valuesOf(apollo))[back.id] ?? []).toEqual([])
  })

  it('links back when the other side is edited', async () => {
    const { tasks, project, projects, back } = both
    const [task, gemini] = await Promise.all([addRow(tasks, 'Test'), addRow(projects, 'Skylab')])
    await employee.action('setCell', { row: gemini, property: back.id, value: [task] })
    expect((await valuesOf(task))[project.id]).toEqual([gemini])
  })

  it('refuses a link to a row on the other side the person may not change', async () => {
    const { tasks, project, projects } = both
    const [task, apollo] = await Promise.all([addRow(tasks, 'Ship'), addRow(projects, 'Artemis')])
    await employee.action('setPageOptions', { id: apollo, locked: true })
    await expect(employee.action('setCell', { row: task, property: project.id, value: [apollo] })).rejects.toMatchObject({ status: 403 })
  })

  it('keeps both properties and stops keeping them in step when turned off', async () => {
    const { tasks, project, apollo, gemini } = await linked()
    const back = (await employee.action<TwoWay>('setTwoWay', { database: tasks, property: project.id, on: true })).paired!
    const task = await addRow(tasks, 'Plan', { [project.id]: [apollo] })
    const off = await employee.action<TwoWay>('setTwoWay', { database: tasks, property: project.id, on: false })
    await employee.action('setCell', { row: task, property: project.id, value: [gemini] })
    const [apolloValues, geminiValues] = await Promise.all([valuesOf(apollo), valuesOf(gemini)])
    expect(off.property.pair).toBeUndefined()
    expect(apolloValues[back.id]).toEqual([task])
    expect(geminiValues[back.id] ?? []).toEqual([])
  })

  it('shows a duplicated row on the other side too', async () => {
    const { tasks, project, projects, back } = both
    const mercury = await addRow(projects, 'Voyager')
    const task = await addRow(tasks, 'Draft', { [project.id]: [mercury] })
    const { ids: [copy] } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [task] })
    expect(((await valuesOf(mercury))[back.id] as string[]).sort()).toEqual([task, copy].sort())
  })
})
