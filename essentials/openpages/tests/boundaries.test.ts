import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

let entered: Promise<Entered> | undefined
const places = () => (entered ??= employee.action<Entered>('enter', {}))
beforeAll(async () => {
  await places()
})

describe('the line between private and shared places', () => {
  it('[S62] refuses moving a shared page into a private space, and a page out of a place the person may not change', async () => {
    const { own, company } = await places()
    const [open, stipend] = await Promise.all([
      employee.action<Made>('createPage', { parent: company, title: 'Fire Drill Plan' }),
      employee.action<Made>('createPage', { parent: own, title: 'Quokka Stipend' }).then((m) => m.id),
    ])
    const [tiers, theirs] = await Promise.all([
      employee.action<Made>('createPage', { parent: stipend, title: 'Quokka Stipend Tiers' }).then((m) => m.id),
      colleague.action<Entered>('enter', {}).then((e) => e.own),
      employee.action('sharePage', { id: stipend, editors: [people.colleague.id] }),
      expect(employee.action('movePage', { id: open.id, parent: own })).rejects.toMatchObject({ status: 409 }),
    ])
    const [openNow] = await Promise.all([
      manager.collection('pages').get(open.id),
      expect(colleague.action('movePage', { id: stipend, parent: company })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('movePage', { id: tiers, parent: theirs })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(openNow?.parent).toBe(company)
    const [stipendNow, tiersNow] = await Promise.all([employee.collection('pages').get(stipend), employee.collection('pages').get(tiers)])
    expect(stipendNow?.parent).toBe(own)
    expect(tiersNow?.parent).toBe(stipend)
  })

  it('[S67] leaves restoring and reverting a shared space to admins', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Lab Notes Hub', access: 'edit' })
    await Promise.all([
      client.action('editPage', { id: space.id, body: '## About\n\nNotes from the lab.' }),
      expect(employee.action('revertPage', { page: space.id, number: 0 })).rejects.toMatchObject({ status: 403 }),
    ])

    await client.action('archivePage', { id: space.id })
    await expect(employee.action('restorePage', { id: space.id })).rejects.toMatchObject({ status: 403 })
    expect((await client.action<Made>('restorePage', { id: space.id })).status).toBe('active')
  })
})

describe('checks that run alongside the reads they guard', () => {
  const club = prepared(async () => {
    const { own } = await places()
    const outer = await employee.action<Made>('createPage', { parent: own, title: 'Hiking Club' })
    const [first, second, maps, db] = await Promise.all([
      employee.action<Made>('createPage', { parent: outer.id, title: 'Hiking Routes' }),
      employee.action<Made>('createPage', { parent: outer.id, title: 'Hiking Gear' }),
      employee.action<Made>('createPage', { parent: outer.id, title: 'Hiking Maps' }),
      employee.action<Made>('createDatabase', { parent: outer.id, title: 'Hiking Trips' }),
    ])
    const [notes, row] = await Promise.all([
      employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Notes', type: 'text' }),
      employee.action<{ id: string }>('addRow', { database: db.id, title: 'Glacier Walk' }),
      employee.action('sharePage', { id: outer.id, viewers: [people.colleague.id] }),
      employee.action('sharePage', { id: maps.id, editors: [people.colleague.id] }),
    ])
    const [before] = await Promise.all([
      employee.collection('pages').get(second.id),
      employee.action('setCell', { row: row.id, property: notes.id, value: 'Bring crampons' }),
    ])
    return { outer, first, second, maps, db, notes, row, before }
  })

  it('[S65] refuses a viewer renaming, reordering, editing a cell, commenting on a block and deleting, writes nothing, and still lets the person who may change the pages do it', async () => {
    const { outer, first, second, maps, db, notes, row, before } = club
    await Promise.all([
      expect(colleague.action('renamePage', { id: first.id, title: 'Renamed Routes' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('movePage', { id: second.id, parent: outer.id, before: first.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setCell', { row: row.id, property: notes.id, value: 'No crampons' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('addComment', { page: first.id, text: 'Nice route', block: 'b1' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('archivePage', { id: outer.id })).rejects.toMatchObject({ status: 403 }),
    ])

    const [firstNow, secondNow, mapsNow, view, comments] = await Promise.all([
      employee.collection('pages').get(first.id),
      employee.collection('pages').get(second.id),
      employee.collection('pages').get(maps.id),
      employee.action<{ rows: { id: string; values: Record<string, unknown> }[] }>('queryView', { database: db.id }),
      employee.collection('comments').list({ where: { page: first.id } }),
    ])
    expect(firstNow?.title).toBe('Hiking Routes')
    expect(secondNow?.position).toBe(before?.position)
    expect(mapsNow).toMatchObject({ status: 'active' })
    expect(mapsNow?.trashRoot ?? null).toBeNull()
    expect(view.rows.find((r) => r.id === row.id)?.values[notes.id]).toBe('Bring crampons')
    expect(comments).toEqual([])

    const [renamed, values, comment] = await Promise.all([
      employee.action<{ title: string }>('renamePage', { id: first.id, title: 'Reading List' }),
      employee.action<Record<string, unknown>>('setCell', { row: row.id, property: notes.id, value: 'Due Friday' }),
      employee.action<{ id: string }>('addComment', { page: first.id, text: 'Add more sci-fi' }),
    ])
    await employee.action('movePage', { id: second.id, parent: outer.id, before: first.id })
    expect(renamed.title).toBe('Reading List')
    expect(values[notes.id]).toBe('Due Friday')
    const [firstMoved, secondMoved, made] = await Promise.all([employee.collection('pages').get(first.id), employee.collection('pages').get(second.id), employee.collection('comments').get(comment.id)])
    expect(secondMoved!.position!).toBeLessThan(firstMoved!.position!)
    expect(made?.text).toBe('Add more sci-fi')
  })
})
