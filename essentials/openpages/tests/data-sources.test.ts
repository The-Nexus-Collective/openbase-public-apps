import { beforeAll, describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Made = { id: string }
type Source = { id: string; title: string; views: { id: string; name: string; type: string }[] }
type Sources = { main: Source; sources: Source[]; writable: boolean }

const employee = as('employee')
const colleague = as('colleague')

let own = ''
beforeAll(async () => {
  own = (await employee.action<{ own: string }>('enter', {})).own
})

describe('data sources of a database', () => {
  const pair = prepared(async () => {
    const [tasks, bugs] = await Promise.all(['Tasks', 'Bugs'].map(async (title) => (await employee.action<Made>('createDatabase', { parent: own, title })).id))
    return { tasks, bugs }
  })

  it('adds a new or an existing database as a source, lists their views for the tabs, and takes one away again', async () => {
    const { tasks, bugs } = pair
    const made = await employee.action<Sources>('addDataSource', { database: tasks!, title: 'Ideas' })
    expect(made.main).toMatchObject({ id: tasks, title: 'Tasks', views: [{ name: 'Table', type: 'table' }] })
    expect(made.sources.map((s) => [s.title, s.views.map((v) => v.name)])).toEqual([['Ideas', ['Table']]])
    const ideas = made.sources[0]!.id
    const [idea, both] = await Promise.all([
      employee.collection('pages').get(ideas),
      employee.action<Sources>('addDataSource', { database: tasks!, source: bugs }),
      expect(employee.action('addDataSource', { database: tasks!, source: tasks })).rejects.toMatchObject({ status: 422 }),
      expect(employee.action('addDataSource', { database: tasks! })).rejects.toThrow(/name/),
      expect(colleague.action('addDataSource', { database: tasks!, title: 'Mine' })).rejects.toBeTruthy(),
    ])
    expect(idea?.parent).toBe(own)
    expect(both.sources.map((s) => s.title)).toEqual(['Ideas', 'Bugs'])
    const left = await employee.action<Sources>('removeDataSource', { database: tasks!, source: bugs! })
    expect(left.sources.map((s) => s.id)).toEqual([ideas])
    const [bug, listed] = await Promise.all([employee.collection('pages').get(bugs!), employee.action<Sources>('dataSources', { database: tasks! })])
    expect(bug).toMatchObject({ status: 'active' })
    expect(listed.writable).toBe(true)
  })
})
