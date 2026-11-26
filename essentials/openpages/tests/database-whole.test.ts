import { beforeAll, describe, expect, it } from 'vitest'
import { as, settle } from './helpers'

type Made = { id: string }
type Queried = { database: { description: string | null }; rows: { title: string }[]; view: { display: { icon?: string } } }

const employee = as('employee')

async function database(title: string) {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

describe('a database as a whole', () => {
  it('shows the description of a database and the icon of a view', async () => {
    const db = await database('Described')
    await employee.action('describeDatabase', { database: db, description: 'Everything we ship' })
    const view = (await employee.action<{ views: Made[] }>('queryView', { database: db })).views[0]!.id
    await employee.action('updateView', { view, display: { icon: '🚀' } })
    const read = await employee.action<Queried>('queryView', { database: db, view })
    expect(read.database.description).toBe('Everything we ship')
    expect(read.view.display.icon).toBe('🚀')
  })

  describe('a linked view in a template filtered on this page', () => {
    const at = { tasks: '', project: '' }
    beforeAll(async () => {
      const projects = await database('Projects')
      at.tasks = await database('Tasks')
      const rel = (await employee.action<Made>('addProperty', { database: at.tasks, name: 'Project', type: 'relation', relation: projects })).id
      const tpl = await employee.action<Made>('addRow', { database: projects, title: 'New project' })
      await employee.action('setTemplate', { page: tpl.id, on: true })
      const envelope = { v: 1, blocks: [{ id: 'lv1', type: 'linkedView', props: { page: at.tasks, title: '' }, children: [] }], provenance: {} }
      const file = await employee.files.upload(new Blob([JSON.stringify(envelope)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
      await employee.collection('pages').update(tpl.id, { content: file })
      await settle()
      await employee.action('createView', { database: at.tasks, name: 'Its tasks', type: 'table', holder: `${tpl.id}:lv1`, filters: [{ property: rel, op: 'has', value: '@thisPage' }] })
      at.project = (await employee.action<Made>('addRow', { database: projects, template: tpl.id })).id
      await employee.action('addRow', { database: at.tasks, title: 'Mine', values: { [rel]: [at.project] } })
      await employee.action('addRow', { database: at.tasks, title: 'Other' })
    })

    it('shows only the rows linked to the page made from the template', async () => {
      const read = await employee.action<Queried>('queryView', { database: at.tasks, holder: `${at.project}:lv1` })
      expect(read.rows.map((r) => r.title)).toEqual(['Mine'])
    })
  })
})
