import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

describe('the line between private and shared places', () => {
  let entered: Promise<Entered> | undefined
  const places = () => (entered ??= employee.action<Entered>('enter', {}))
  beforeAll(async () => {
    await places()
  })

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

  it('[S65] refuses deleting a page from someone who may only view it, and leaves the pages inside it as they were', async () => {
    const { own } = await places()
    const outer = await employee.action<Made>('createPage', { parent: own, title: 'Garden Party' })
    const inside = await employee.action<Made>('createPage', { parent: outer.id, title: 'Garden Party Guests' })
    await Promise.all([
      employee.action('sharePage', { id: outer.id, viewers: [people.colleague.id] }),
      employee.action('sharePage', { id: inside.id, editors: [people.colleague.id] }),
    ])

    await expect(colleague.action('archivePage', { id: outer.id })).rejects.toMatchObject({ status: 403 })
    const kept = await employee.collection('pages').get(inside.id)
    expect(kept).toMatchObject({ status: 'active' })
    expect(kept?.trashRoot ?? null).toBeNull()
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
  it('refuses a viewer renaming, reordering, editing a cell and commenting on a block, and writes nothing', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const outer = await employee.action<Made>('createPage', { parent: own, title: 'Hiking Club' })
    const [first, second, db] = await Promise.all([
      employee.action<Made>('createPage', { parent: outer.id, title: 'Hiking Routes' }),
      employee.action<Made>('createPage', { parent: outer.id, title: 'Hiking Gear' }),
      employee.action<Made>('createDatabase', { parent: outer.id, title: 'Hiking Trips' }),
    ])
    const [notes, row] = await Promise.all([
      employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Notes', type: 'text' }),
      employee.action<{ id: string }>('addRow', { database: db.id, title: 'Glacier Walk' }),
    ])
    await employee.action('setCell', { row: row.id, property: notes.id, value: 'Bring crampons' })
    await employee.action('sharePage', { id: outer.id, viewers: [people.colleague.id] })
    const before = await employee.collection('pages').get(second.id)

    await Promise.all([
      expect(colleague.action('renamePage', { id: first.id, title: 'Renamed Routes' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('movePage', { id: second.id, parent: outer.id, before: first.id })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('setCell', { row: row.id, property: notes.id, value: 'No crampons' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('addComment', { page: first.id, text: 'Nice route', block: 'b1' })).rejects.toMatchObject({ status: 403 }),
    ])

    const [firstNow, secondNow, view, comments] = await Promise.all([
      employee.collection('pages').get(first.id),
      employee.collection('pages').get(second.id),
      employee.action<{ rows: { id: string; values: Record<string, unknown> }[] }>('queryView', { database: db.id }),
      employee.collection('comments').list({ where: { page: first.id } }),
    ])
    expect(firstNow?.title).toBe('Hiking Routes')
    expect(secondNow?.position).toBe(before?.position)
    expect(view.rows.find((r) => r.id === row.id)?.values[notes.id]).toBe('Bring crampons')
    expect(comments).toEqual([])
  })

  it('still renames, reorders, edits a cell and comments for the person who may change the pages', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const outer = await employee.action<Made>('createPage', { parent: own, title: 'Book Club' })
    const first = await employee.action<Made>('createPage', { parent: outer.id, title: 'Book List' })
    const second = await employee.action<Made>('createPage', { parent: outer.id, title: 'Book Votes' })
    const db = await employee.action<Made>('createDatabase', { parent: outer.id, title: 'Book Loans' })
    const [notes, row] = await Promise.all([
      employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Notes', type: 'text' }),
      employee.action<{ id: string }>('addRow', { database: db.id, title: 'Dune' }),
    ])

    const [renamed, values, comment] = await Promise.all([
      employee.action<{ title: string }>('renamePage', { id: first.id, title: 'Reading List' }),
      employee.action<Record<string, unknown>>('setCell', { row: row.id, property: notes.id, value: 'Due Friday' }),
      employee.action<{ id: string }>('addComment', { page: first.id, text: 'Add more sci-fi' }),
    ])
    await employee.action('movePage', { id: second.id, parent: outer.id, before: first.id })

    expect(renamed.title).toBe('Reading List')
    expect(values[notes.id]).toBe('Due Friday')
    const [firstNow, secondNow, made] = await Promise.all([employee.collection('pages').get(first.id), employee.collection('pages').get(second.id), employee.collection('comments').get(comment.id)])
    expect(secondNow!.position!).toBeLessThan(firstNow!.position!)
    expect(made?.text).toBe('Add more sci-fi')
  })
})
