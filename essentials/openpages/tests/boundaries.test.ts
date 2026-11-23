import { describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

describe('the line between private and shared places', () => {
  const ids = { own: '', company: '', stipend: '', tiers: '' }

  it('[S62] refuses moving a shared page into a private space, and a page out of a place the person may not change', async () => {
    const entered = await employee.action<Entered>('enter', {})
    ids.own = entered.own
    ids.company = entered.company
    const open = await employee.action<Made>('createPage', { parent: ids.company, title: 'Fire Drill Plan' })
    await expect(employee.action('movePage', { id: open.id, parent: ids.own })).rejects.toMatchObject({ status: 409 })
    expect((await manager.collection('pages').get(open.id))?.parent).toBe(ids.company)

    ids.stipend = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Quokka Stipend' })).id
    ids.tiers = (await employee.action<Made>('createPage', { parent: ids.stipend, title: 'Quokka Stipend Tiers' })).id
    await employee.action('sharePage', { id: ids.stipend, editors: [people.colleague.id] })
    const theirs = (await colleague.action<Entered>('enter', {})).own
    await expect(colleague.action('movePage', { id: ids.stipend, parent: ids.company })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('movePage', { id: ids.tiers, parent: theirs })).rejects.toMatchObject({ status: 409 })
    expect((await employee.collection('pages').get(ids.stipend))?.parent).toBe(ids.own)
    expect((await employee.collection('pages').get(ids.tiers))?.parent).toBe(ids.stipend)
  })

  it('[S65] refuses deleting a page from someone who may only view it, and leaves the pages inside it as they were', async () => {
    const outer = await employee.action<Made>('createPage', { parent: ids.own, title: 'Garden Party' })
    const inside = await employee.action<Made>('createPage', { parent: outer.id, title: 'Garden Party Guests' })
    await employee.action('sharePage', { id: outer.id, viewers: [people.colleague.id] })
    await employee.action('sharePage', { id: inside.id, editors: [people.colleague.id] })

    await expect(colleague.action('archivePage', { id: outer.id })).rejects.toMatchObject({ status: 403 })
    const kept = await employee.collection('pages').get(inside.id)
    expect(kept).toMatchObject({ status: 'active' })
    expect(kept?.trashRoot ?? null).toBeNull()
  })

  it('[S67] leaves restoring and reverting a shared space to admins', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Lab Notes Hub', access: 'edit' })
    await client.action('editPage', { id: space.id, body: '## About\n\nNotes from the lab.' })
    await expect(employee.action('revertPage', { page: space.id, number: 0 })).rejects.toMatchObject({ status: 403 })

    await client.action('archivePage', { id: space.id })
    await expect(employee.action('restorePage', { id: space.id })).rejects.toMatchObject({ status: 403 })
    expect((await client.action<Made>('restorePage', { id: space.id })).status).toBe('active')
  })
})
