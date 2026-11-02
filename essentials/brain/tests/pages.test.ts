import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, pageBySlug, revisionsOf, script, settle } from './helpers'

type Read = { id: string; slug: string; title: string; markdown: string; backlinks: { id: string; slug: string; title: string }[] }

describe('pages', () => {
  it('[S6] [S7] restores a revision as a new one, and archives the page when going back to its creation', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Canteen', sectionHeading: 'Menu', markdown: 'Soup on Mondays.' }])])
    await contribute({ title: 'Canteen', content: fact('The canteen serves soup on Mondays.') })
    await settle()
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: 'canteen', sectionHeading: 'Hours', markdown: 'Open from 11 to 14.' }])])
    await contribute({ title: 'Canteen hours', content: fact('The canteen is open from 11 to 14.') })
    await settle()

    const page = await pageBySlug('canteen')
    expect(page.body).toContain('## Hours')
    const res = await client.action<{ archived: boolean; revision: number }>('revertPage', { page: page.id, number: 2 })
    expect(res).toEqual({ archived: false, revision: 3 })
    const reverted = await pageBySlug('canteen')
    expect(reverted.body).toContain('Soup on Mondays')
    expect(reverted.body).not.toContain('## Hours')
    const revs = await revisionsOf(page.id)
    expect(revs.at(-1)).toMatchObject({ number: 3, kind: 'manual_edit', actorKind: 'user', changeSummary: 'revert_to:2' })
    expect(revs.at(-1)?.body).toContain('## Hours')

    const back = await client.action<{ archived: boolean }>('revertPage', { page: page.id, number: 0 })
    expect(back.archived).toBe(true)
    expect((await pageBySlug('canteen')).status).toBe('archived')
    await expect(client.action('revertPage', { page: page.id, number: 1 })).rejects.toMatchObject({ status: 409 })
  })

  it('[S5] edits a page by hand with a revision and keeps links in step', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Loading Dock', sectionHeading: 'Access', markdown: 'Trucks enter from the east gate.' }])])
    await contribute({ title: 'Loading dock', content: fact('Trucks enter the loading dock from the east gate.') })
    await settle()
    const dock = await pageBySlug('loading-dock')

    await client.action('editPage', { id: dock.id, body: '## Access\n\nTrucks enter from the east gate. Keys are at the [[harbour-office]].' })
    const edited = await pageBySlug('loading-dock')
    expect(edited.body).toContain('[[harbour-office]]')
    expect((await revisionsOf(dock.id)).at(-1)).toMatchObject({ kind: 'manual_edit', changeSummary: 'Manual edit via wiki UI' })

    const links = await client.collection('links').list({ where: { page: dock.id } })
    expect(links.map((l) => l.target)).toEqual(['harbour-office'])
  })

  it('[S36] lists backlinks and reads a page as markdown without provenance markers', async () => {
    const read = await client.action<Read>('readPage', { title: 'Harbour Office' })
    expect(read.slug).toBe('harbour-office')
    expect(read.markdown).toMatch(/^# Harbour Office/)
    expect(read.markdown).not.toContain('<!--')
    expect(read.backlinks.map((b) => b.slug)).toContain('loading-dock')

    const byAlias = await client.action<Read>('readPage', { title: 'port office' })
    expect(byAlias.id).toBe(read.id)

    const back = await client.action<{ backlinks: { slug: string }[] }>('listBacklinks', { page: read.id })
    expect(back.backlinks.map((b) => b.slug)).toEqual(['loading-dock'])

    await expect(client.action('readPage', { title: 'Nothing like this' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S26] drops the backlink when the linking page is archived', async () => {
    const dock = await pageBySlug('loading-dock')
    await client.action('archivePage', { id: dock.id })
    const back = await client.action<{ backlinks: unknown[] }>('listBacklinks', { title: 'harbour-office' })
    expect(back.backlinks).toEqual([])
    await expect(client.action('archivePage', { id: dock.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S1] [S2] lets every member read pages, and changes them only through the actions', async () => {
    const page = await pageBySlug('harbour-office')
    const member = as('member')
    expect((await member.collection('pages').get(page.id))?.title).toBe('Harbour Office')
    await expect(member.collection('pages').update(page.id, { title: 'Hijacked' })).rejects.toMatchObject({ status: 403 })
  })
})
