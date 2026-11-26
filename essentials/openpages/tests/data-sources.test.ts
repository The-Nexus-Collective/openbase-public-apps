import { describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Source = { id: string; title: string; views: { id: string; name: string; type: string }[] }
type Sources = { main: Source; sources: Source[]; writable: boolean }

const employee = as('employee')
const colleague = as('colleague')

describe('data sources of a database', () => {
  it('adds a new or an existing database as a source, lists their views for the tabs, and takes one away again', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const [tasks, bugs] = await Promise.all(['Tasks', 'Bugs'].map(async (title) => (await employee.action<Made>('createDatabase', { parent: own, title })).id))
    const made = await employee.action<Sources>('addDataSource', { database: tasks!, title: 'Ideas' })
    expect(made.main).toMatchObject({ id: tasks, title: 'Tasks', views: [{ name: 'Table', type: 'table' }] })
    expect(made.sources.map((s) => [s.title, s.views.map((v) => v.name)])).toEqual([['Ideas', ['Table']]])
    const ideas = made.sources[0]!.id
    expect((await employee.collection('pages').get(ideas))?.parent).toBe(own)
    const both = await employee.action<Sources>('addDataSource', { database: tasks!, source: bugs })
    expect(both.sources.map((s) => s.title)).toEqual(['Ideas', 'Bugs'])
    await expect(employee.action('addDataSource', { database: tasks!, source: tasks })).rejects.toMatchObject({ status: 422 })
    await expect(employee.action('addDataSource', { database: tasks! })).rejects.toThrow(/name/)
    await expect(colleague.action('addDataSource', { database: tasks!, title: 'Mine' })).rejects.toBeTruthy()
    const left = await employee.action<Sources>('removeDataSource', { database: tasks!, source: bugs! })
    expect(left.sources.map((s) => s.id)).toEqual([ideas])
    expect(await employee.collection('pages').get(bugs!)).toMatchObject({ status: 'active' })
    expect((await employee.action<Sources>('dataSources', { database: tasks! })).writable).toBe(true)
  })
})
