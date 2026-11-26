import { describe, expect, it } from 'vitest'
import { as, client, newPage, pageBySlug, revisionsOf } from './helpers'

type Read = { id: string; slug: string; title: string; markdown: string; backlinks: { id: string; slug: string; title: string }[] }

describe('pages', () => {
  it('[S6] [S7] restores a revision as a new one, and archives the page when going back to its creation', async () => {
    const page = await newPage('Canteen', '## Menu\n\nSoup on Mondays.')
    await client.action('editPage', { id: page.id, body: '## Menu\n\nSoup on Mondays.\n\n## Hours\n\nOpen from 11 to 14.' })

    expect((await pageBySlug(page.slug)).body).toContain('## Hours')
    const res = await client.action<{ archived: boolean; revision: number }>('revertPage', { page: page.id, number: 2 })
    expect(res).toEqual({ archived: false, revision: 3 })
    const reverted = await pageBySlug(page.slug)
    expect(reverted.body).toContain('Soup on Mondays')
    expect(reverted.body).not.toContain('## Hours')
    const revs = await revisionsOf(page.id)
    expect(revs.at(-1)).toMatchObject({ number: 3, kind: 'manual_edit', actorKind: 'user', changeSummary: 'revert_to:2' })
    expect(revs.at(-1)?.body).toContain('## Hours')

    const back = await client.action<{ archived: boolean }>('revertPage', { page: page.id, number: 0 })
    expect(back.archived).toBe(true)
    expect((await pageBySlug(page.slug)).status).toBe('archived')
    await expect(client.action('revertPage', { page: page.id, number: 1 })).rejects.toMatchObject({ status: 409 })
  })

  it('[S5] edits a page by hand with a revision and keeps links in step', async () => {
    const dock = await newPage('Loading Dock', '## Access\n\nTrucks enter from the east gate.')

    await client.action('editPage', { id: dock.id, body: '## Access\n\nTrucks enter from the east gate. Keys are at the [[harbour-office]].' })
    const edited = await pageBySlug(dock.slug)
    expect(edited.body).toContain('[[harbour-office]]')
    expect((await revisionsOf(dock.id)).at(-1)).toMatchObject({ kind: 'manual_edit', changeSummary: 'Edited' })

    const links = await client.collection('links').list({ where: { page: dock.id } })
    expect(links.map((l) => l.target)).toEqual(['harbour-office'])
  })

  it('[S36] lists backlinks and reads a page as markdown', async () => {
    await newPage('Pier Office', '## Where\n\nNext to the pier.')
    const dock = await newPage('Loading Dock', 'Keys are at the [[pier-office]].')
    const read = await client.action<Read>('readPage', { title: 'Pier Office' })
    expect(read.slug).toBe('pier-office')
    expect(read.markdown).toMatch(/^# Pier Office/)
    expect(read.markdown).toContain('Next to the pier.')
    expect(read.backlinks.map((b) => b.slug)).toContain(dock.slug)

    const byName = await client.action<Read>('readPage', { title: 'pier office' })
    expect(byName.id).toBe(read.id)

    const back = await client.action<{ backlinks: { slug: string }[] }>('listBacklinks', { page: read.id })
    expect(back.backlinks.map((b) => b.slug)).toEqual([dock.slug])

    await expect(client.action('readPage', { title: 'Nothing like this' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S26] drops the backlink when the linking page is archived', async () => {
    const office = await newPage('Ferry Office', 'By the ramp.')
    const dock = await newPage('Ferry Dock', `Keys are at the [[${office.slug}]].`)
    expect((await client.action<{ backlinks: unknown[] }>('listBacklinks', { page: office.id })).backlinks).toHaveLength(1)
    await client.action('archivePage', { id: dock.id })
    const back = await client.action<{ backlinks: unknown[] }>('listBacklinks', { page: office.id })
    expect(back.backlinks).toEqual([])
    await expect(client.action('archivePage', { id: dock.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S1] [S2] lets every member read pages, and changes them only through the actions', async () => {
    const page = await newPage('Pilot Office', 'Next to the lock.')
    const member = as('member')
    expect((await member.collection('pages').get(page.id))?.title).toBe('Pilot Office')
    await expect(member.collection('pages').update(page.id, { title: 'Hijacked' })).rejects.toMatchObject({ status: 403 })
  })
})
