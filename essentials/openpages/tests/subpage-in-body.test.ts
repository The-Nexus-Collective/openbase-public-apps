import { beforeAll, describe, expect, it } from 'vitest'
import { as, prepared } from './helpers'

type Child = { id: string; title: string; unplaced: boolean }

const employee = as('employee')
const colleague = as('colleague')

let ownSpace: Promise<string> | undefined
const own = () => (ownSpace ??= employee.action<{ own: string }>('enter', {}).then((e) => e.own))
beforeAll(async () => {
  await own()
})

async function trip() {
  const space = await own()
  const parent = (await employee.action<{ id: string }>('createPage', { parent: space, title: 'Trip' })).id
  const [inside, quiet, inSpace] = await Promise.all([
    employee.action<{ id: string }>('createPage', { parent, title: 'Packing', inBody: true }),
    employee.action<{ id: string }>('createPage', { parent, title: 'Budget' }),
    employee.action<{ id: string }>('createPage', { parent: space, title: 'Loose', inBody: true }),
    employee.action('editPage', { id: parent, body: 'Plans.' }),
  ])
  const children = async () => (await employee.action<{ children: Child[] }>('pageView', { id: parent })).children
  return { own: space, parent, inside: inside.id, quiet: quiet.id, inSpace: inSpace.id, children }
}

describe('a page made from the sidebar inside another page', () => {
  const trips = prepared(trip)

  it('waits for its Page block in the page it sits in, is placed only by someone who may change that page, and once the page holds its Page block', async () => {
    const { own: space, parent, inside, quiet, inSpace, children } = trips
    const [before, loose] = await Promise.all([
      children(),
      employee.collection('pages').get(inSpace),
      employee.action('placePages', { parent, pages: [inside] }),
      expect(colleague.action('placePages', { parent, pages: [inside] })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(before.map((c) => [c.title, c.unplaced]).sort()).toEqual([['Budget', false], ['Packing', true]])
    expect(loose?.unplaced).not.toBe(true)
    expect((await children()).find((c) => c.id === inside)?.unplaced).toBe(true)

    await employee.action('editPage', { id: parent, body: `Plans.\n\n[Packing](/pages/${inside} "page")` })
    await employee.action('openPage', { id: parent })
    await employee.action('placePages', { parent, pages: [inside, quiet, inSpace] })
    const [placed, kept] = await Promise.all([children(), employee.collection('pages').get(inSpace)])
    expect(placed.every((c) => !c.unplaced)).toBe(true)
    expect(kept?.parent).toBe(space)
  })
})
