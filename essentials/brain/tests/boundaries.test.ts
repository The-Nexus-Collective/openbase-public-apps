import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, people, script, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }
type Jobs = { failed: { id: string }[]; pending: { id: string }[] }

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

  it('[S63] sorts knowledge onto shared pages only, also when a private page of the same person has the title', async () => {
    await employee.action('editPage', { id: ids.stipend, body: '## Amount\n\nThe quokka stipend is 400 a month.' })
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Quokka Stipend', sectionHeading: 'Policy', markdown: 'The stipend is paid with the March salary.' }])])
    const c = await contribute({ title: 'Quokka stipend', content: fact('The quokka stipend is paid with the March salary.') }, employee)
    await settle()

    expect((await employee.collection('pages').get(ids.stipend))?.body).not.toContain('March salary')
    const shared = await manager.collection('pages').list({ where: { title: 'Quokka Stipend' } })
    expect(shared).toHaveLength(1)
    expect(shared[0]).toMatchObject({ parent: ids.company })
    expect(shared[0]?.body).toContain('March salary')
    expect(shared[0]?.slug).toMatch(/^quokka-stipend-[0-9a-f]{4}$/)
    const kept = await client.collection('contributions').get(c.id)
    expect(kept).toMatchObject({ adminVisible: true, status: 'processed' })
    expect((kept?.audit as { candidateSlugs?: string[] }).candidateSlugs).not.toContain('quokka-stipend')
  })

  it('[S64] keeps a correction to a private page, and what it changes, away from admins', async () => {
    await script([ingestAnswer([{ action: 'rewrite_section', targetPageSlug: 'quokka-stipend', sectionHeading: 'Amount', sectionRewrite: 'The quokka stipend is 450 a month.' }])])
    const c = await employee.action<{ id: string }>('correct', { page: ids.stipend, correction: 'The quokka stipend is 450 a month, not 400.' })
    await settle()

    expect((await employee.collection('pages').get(ids.stipend))?.body).toContain('450 a month')
    expect(await employee.collection('contributions').get(c.id)).toMatchObject({ adminVisible: false, status: 'processed' })
    expect(await client.collection('contributions').get(c.id)).toBeNull()
    expect((await client.collection('contributions').list({ where: { capturedBy: people.employee.id }, limit: 200 })).map((x) => x.id)).not.toContain(c.id)
    const jobs = await client.action<Jobs>('jobs', {})
    expect([...jobs.failed, ...jobs.pending].map((j) => j.id)).not.toContain(c.id)
    await expect(client.action('reprocess', { id: c.id })).rejects.toMatchObject({ status: 404 })
    await expect(client.action('retract', { contribution: c.id })).rejects.toMatchObject({ status: 404 })
    const [open] = await manager.collection('pages').list({ where: { title: 'Quokka Stipend' } })
    expect(open?.body).not.toContain('450 a month')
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

  it('[S66] folds a page into another only when both sit in the same place', async () => {
    const depot = await manager.action<Made>('createPage', { parent: ids.company, title: 'Ferry Depot' })
    const sheds = await manager.action<Made>('createPage', { parent: depot.id, title: 'Quay Sheds' })
    await manager.action('editPage', { id: depot.id, body: '## Location\n\nThe ferry depot is at the east quay.' })
    await manager.action('editPage', { id: sheds.id, body: '## Use\n\nThe quay sheds store ropes.' })
    const mergedBody = '## Location\n\nThe ferry depot is at the east quay and includes the quay sheds.'
    await script([ingestAnswer([{ action: 'merge_pages', targetPageSlug: 'ferry-depot', mergeFromSlugs: ['quay-sheds'], mergedBody }])])
    const c = await contribute({ title: 'Ferry depot sheds', content: fact('The quay sheds are part of the ferry depot.') }, manager)
    await settle()

    const audit = (await manager.collection('contributions').get(c.id))?.audit as { candidateSlugs?: string[] }
    expect(audit.candidateSlugs).toEqual(expect.arrayContaining(['ferry-depot', 'quay-sheds']))
    expect(await manager.collection('pages').get(sheds.id)).toMatchObject({ status: 'active', parent: depot.id })
    expect((await manager.collection('pages').get(depot.id))?.body).not.toContain('includes the quay sheds')
  })

  it('[S67] leaves restoring, reverting, tidying and summarising a shared space to admins', async () => {
    const space = await client.action<Made>('createSpace', { title: 'Lab Notes Hub', access: 'edit' })
    await client.action('editPage', { id: space.id, body: '## About\n\nNotes from the lab.' })
    await expect(employee.action('consolidatePage', { id: space.id })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('regenerateSummary', { id: space.id })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('revertPage', { page: space.id, number: 0 })).rejects.toMatchObject({ status: 403 })

    await client.action('archivePage', { id: space.id })
    await expect(employee.action('restorePage', { id: space.id })).rejects.toMatchObject({ status: 403 })
    expect((await client.action<Made>('restorePage', { id: space.id })).status).toBe('active')
  })
})
