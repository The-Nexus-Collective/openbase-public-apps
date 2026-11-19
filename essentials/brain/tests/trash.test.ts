import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, script, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string; parent: string | null; status: string }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const manager = as('manager')

describe('moving, deleting and placing pages', () => {
  const ids = { own: '', company: '', plan: '', budget: '', handbook: '' }

  it('[S51] moves a page with everything inside it, which then follows its new place', async () => {
    const entered = await employee.action<Entered>('enter', {})
    ids.own = entered.own
    ids.company = entered.company
    ids.plan = (await employee.action<Made>('createPage', { parent: ids.own, title: 'Launch Plan' })).id
    ids.budget = (await employee.action<Made>('createPage', { parent: ids.plan, title: 'Launch Budget' })).id
    expect(await member.collection('pages').get(ids.budget)).toBeNull()

    const moved = await employee.action<Made>('movePage', { id: ids.plan, parent: ids.company })
    expect(moved.parent).toBe(ids.company)
    expect((await member.collection('pages').get(ids.plan))?.title).toBe('Launch Plan')
    expect((await member.collection('pages').get(ids.budget))?.title).toBe('Launch Budget')
  })

  it('[S52] refuses a move into a place the person may not change, below itself, or of a space', async () => {
    ids.handbook = (await client.action<Made>('createSpace', { title: 'Policies To Read', access: 'view' })).id
    await expect(member.action('movePage', { id: ids.plan, parent: ids.handbook })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('movePage', { id: ids.plan, parent: ids.own })).rejects.toMatchObject({ status: 404 })
    await expect(employee.action('movePage', { id: ids.plan, parent: ids.budget })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('movePage', { id: ids.handbook, parent: ids.company })).rejects.toMatchObject({ status: 409 })
    expect((await employee.collection('pages').get(ids.plan))?.parent).toBe(ids.company)
  })

  it('[S53] deletes a page with every page inside it and restores them together', async () => {
    const deleted = await employee.action<Made>('archivePage', { id: ids.plan })
    expect(deleted.status).toBe('archived')
    const gone = await employee.collection('pages').list({ where: { trashRoot: ids.plan } })
    expect(gone.map((p) => p.id).sort()).toEqual([ids.plan, ids.budget].sort())
    expect(gone.every((p) => p.status === 'archived')).toBe(true)
    expect(gone.filter((p) => p.trashedAt).map((p) => p.id)).toEqual([ids.plan])
    const tree = await employee.action<{ nodes: { id: string }[] }>('tree', {})
    expect(tree.nodes.some((n) => n.id === ids.plan || n.id === ids.budget)).toBe(false)

    const restored = await member.action<Made>('restorePage', { id: ids.plan })
    expect(restored.status).toBe('active')
    const back = await employee.collection('pages').get(ids.budget)
    expect(back).toMatchObject({ status: 'active', parent: ids.plan })
    expect(back?.trashRoot ?? null).toBeNull()
    await expect(member.action('restorePage', { id: ids.plan })).rejects.toMatchObject({ status: 409 })
  })

  it('[S54] restores a page only after the page it sits in, and never deletes the spaces people rely on', async () => {
    await employee.action('archivePage', { id: ids.budget })
    await employee.action('archivePage', { id: ids.plan })
    await expect(employee.action('restorePage', { id: ids.budget })).rejects.toMatchObject({ status: 409 })
    await employee.action('restorePage', { id: ids.plan })
    expect((await employee.collection('pages').get(ids.budget))?.status).toBe('archived')
    await employee.action('restorePage', { id: ids.budget })
    expect((await employee.collection('pages').get(ids.budget))?.status).toBe('active')

    await expect(client.action('archivePage', { id: ids.company })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('archivePage', { id: ids.own })).rejects.toMatchObject({ status: 409 })
    expect((await employee.collection('pages').get(ids.plan))?.status).toBe('active')
  })

  it('[S56] puts a page new knowledge creates into the private space of someone who may not change the shared one', async () => {
    const cases = [
      { access: 'none', title: 'Parking Permits', slug: 'parking-permits', text: 'Parking permits are renewed every January at the front desk.' },
      { access: 'view', title: 'Bike Cellar', slug: 'bike-cellar', text: 'The bike cellar is locked at eight every evening.' },
    ]
    for (const c of cases) {
      await client.action('setSpaceAccess', { id: ids.company, access: c.access })
      try {
        await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: c.title, sectionHeading: 'Rules', markdown: c.text }])])
        const handed = await contribute({ title: c.title, content: fact(c.text) }, employee)
        await settle()
        const [page] = await employee.collection('pages').list({ where: { slug: c.slug }, limit: 1 })
        expect(page).toMatchObject({ parent: ids.own, kind: 'page' })
        expect(page?.body).toContain(c.text)
        expect((await client.collection('pages').list({ where: { slug: c.slug } })).length).toBe(0)
        expect(await client.collection('contributions').get(handed.id)).toBeNull()
      } finally {
        await client.action('setSpaceAccess', { id: ids.company, access: 'edit' })
      }
    }
  })

  it('[S57] gives a title whose slug another person holds privately a page of its own, without touching theirs', async () => {
    const secret = await employee.action<Made>('createPage', { parent: ids.own, title: 'Salary Bands' })
    await employee.action('editPage', { id: secret.id, body: '## Bands\n\nBand C starts at 61,000.' })
    expect(secret.slug).toBe('salary-bands')

    const open = await manager.action<Made>('createPage', { parent: ids.company, title: 'Salary Bands' })
    expect(open.slug).toMatch(/^salary-bands-[0-9a-f]{4}$/)
    expect(open.id).not.toBe(secret.id)
    expect((await employee.collection('pages').get(secret.id))?.body).toContain('61,000')
    expect(await manager.collection('pages').get(secret.id)).toBeNull()

    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Salary Bands', sectionHeading: 'Review', markdown: 'Bands are reviewed each spring.' }])])
    await contribute({ title: 'Salary band review', content: fact('The salary bands are reviewed each spring by the people team.') }, manager)
    await settle()
    expect((await manager.collection('pages').get(open.id))?.body).toContain('each spring')
    expect((await employee.collection('pages').get(secret.id))?.body).not.toContain('each spring')
  })
})
