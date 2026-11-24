import { describe, expect, it } from 'vitest'
import { as, newPage } from './helpers'

type Child = { id: string; title: string; unplaced: boolean }

describe('a page made from the sidebar inside another page', () => {
  it('waits for its Page block in the page it sits in, until that page holds one', async () => {
    const employee = as('employee')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const parent = await newPage('Trip', 'Plans.', { by: employee, parent: own })
    const inside = await employee.action<{ id: string }>('createPage', { parent: parent.id, title: 'Packing', inBody: true })
    const quiet = await employee.action<{ id: string }>('createPage', { parent: parent.id, title: 'Budget' })
    const inSpace = await employee.action<{ id: string }>('createPage', { parent: own, title: 'Loose', inBody: true })

    const children = async () => (await employee.action<{ children: Child[] }>('pageView', { id: parent.id })).children
    expect((await children()).map((c) => [c.title, c.unplaced])).toEqual([['Packing', true], ['Budget', false]])
    expect((await employee.collection('pages').get(inSpace.id))?.unplaced).not.toBe(true)

    await employee.action('placePages', { parent: parent.id, pages: [inside.id] })
    expect((await children()).find((c) => c.id === inside.id)?.unplaced).toBe(true)

    await employee.action('editPage', { id: parent.id, body: `Plans.\n\n[Packing](/pages/${inside.id} "page")` })
    await employee.action('openPage', { id: parent.id })
    await employee.action('placePages', { parent: parent.id, pages: [inside.id, quiet.id, inSpace.id] })
    expect((await children()).every((c) => !c.unplaced)).toBe(true)
    expect((await employee.collection('pages').get(inSpace.id))?.parent).toBe(own)
  })

  it('is placed only by someone who may change the page it sits in', async () => {
    const employee = as('employee')
    const colleague = as('colleague')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const parent = await newPage('Diary', 'Mine.', { by: employee, parent: own })
    const inside = await employee.action<{ id: string }>('createPage', { parent: parent.id, title: 'Monday', inBody: true })
    await expect(colleague.action('placePages', { parent: parent.id, pages: [inside.id] })).rejects.toMatchObject({ status: 404 })
  })
})
