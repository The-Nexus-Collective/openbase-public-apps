import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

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
  it('waits for its Page block in the page it sits in', async () => {
    const { parent, inside, inSpace, children } = await trip()
    const [before, loose] = await Promise.all([children(), employee.collection('pages').get(inSpace), employee.action('placePages', { parent, pages: [inside] })])
    expect(before.map((c) => [c.title, c.unplaced]).sort()).toEqual([['Budget', false], ['Packing', true]])
    expect(loose?.unplaced).not.toBe(true)
    expect((await children()).find((c) => c.id === inside)?.unplaced).toBe(true)
  })

  it('is placed once the page it sits in holds its Page block', async () => {
    const { own: space, parent, inside, quiet, inSpace, children } = await trip()
    await employee.action('editPage', { id: parent, body: `Plans.\n\n[Packing](/pages/${inside} "page")` })
    await employee.action('openPage', { id: parent })
    await employee.action('placePages', { parent, pages: [inside, quiet, inSpace] })
    const [placed, loose] = await Promise.all([children(), employee.collection('pages').get(inSpace)])
    expect(placed.every((c) => !c.unplaced)).toBe(true)
    expect(loose?.parent).toBe(space)
  })

  it('is placed only by someone who may change the page it sits in', async () => {
    const parent = (await employee.action<{ id: string }>('createPage', { parent: await own(), title: 'Diary' })).id
    const [inside] = await Promise.all([
      employee.action<{ id: string }>('createPage', { parent, title: 'Monday', inBody: true }),
      employee.action('editPage', { id: parent, body: 'Mine.' }),
    ])
    await expect(colleague.action('placePages', { parent, pages: [inside.id] })).rejects.toMatchObject({ status: 404 })
  })
})

import { afterEach as zzAfter, beforeEach as zzBefore } from 'vitest'
const zzT = { t: 0 }
zzBefore(() => { zzT.t = Date.now() })
zzAfter((ctx) => { console.log(`ZZTIME ${Date.now() - zzT.t} ${ctx.task.name}`) })
