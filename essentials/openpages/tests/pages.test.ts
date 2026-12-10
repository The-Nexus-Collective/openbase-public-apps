import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, home, pageBySlug, prepared, revisionsOf } from './helpers'

type Read = { id: string; slug: string; title: string; markdown: string; backlinks: { id: string; slug: string; title: string }[] }
type Made = { id: string; slug: string }

let place = ''
beforeAll(async () => {
  place = await home()
})

const created = (title: string) => client.action<Made>('createPage', { parent: place, title })
const edit = (id: string, body: string) => client.action<{ body: string }>('editPage', { id, body })

async function newPage(title: string, body: string): Promise<Made> {
  const made = await created(title)
  await edit(made.id, body)
  return made
}

describe('pages', () => {
  const canteen = prepared(async () => ({ page: await newPage('Canteen', '## Menu\n\nSoup on Mondays.') }))

  it('[S6] [S7] restores a revision as a new one, and archives the page when going back to its creation', async () => {
    const { page } = canteen
    expect((await edit(page.id, '## Menu\n\nSoup on Mondays.\n\n## Hours\n\nOpen from 11 to 14.')).body).toContain('## Hours')
    const res = await client.action<{ archived: boolean; revision: number }>('revertPage', { page: page.id, number: 2 })
    expect(res).toEqual({ archived: false, revision: 3 })
    const [reverted, revs] = await Promise.all([pageBySlug(page.slug), revisionsOf(page.id)])
    expect(reverted.body).toContain('Soup on Mondays')
    expect(reverted.body).not.toContain('## Hours')
    expect(revs.at(-1)).toMatchObject({ number: 3, kind: 'manual_edit', actorKind: 'user', changeSummary: 'revert_to:2' })
    expect(revs.at(-1)?.body).toContain('## Hours')

    const back = await client.action<{ archived: boolean }>('revertPage', { page: page.id, number: 0 })
    expect(back.archived).toBe(true)
    await Promise.all([
      expect(pageBySlug(page.slug)).resolves.toMatchObject({ status: 'archived' }),
      expect(client.action('revertPage', { page: page.id, number: 1 })).rejects.toMatchObject({ status: 409 }),
    ])
  })

  it('[S1] [S2] [S5] lets every member read pages, changes them only through the actions, and edits a page by hand with a revision and keeps links in step', async () => {
    const dock = await newPage('Loading Dock', '## Access\n\nTrucks enter from the east gate.')
    const member = as('member')
    await edit(dock.id, '## Access\n\nTrucks enter from the east gate. Keys are at the [[harbour-office]].')
    const [edited, revs, links] = await Promise.all([
      pageBySlug(dock.slug),
      revisionsOf(dock.id),
      client.collection('links').list({ where: { page: dock.id } }),
      expect(member.collection('pages').get(dock.id)).resolves.toMatchObject({ title: 'Loading Dock' }),
      expect(member.collection('pages').update(dock.id, { title: 'Hijacked' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(edited.body).toContain('[[harbour-office]]')
    expect(revs.at(-1)).toMatchObject({ kind: 'manual_edit', changeSummary: 'Edited' })
    expect(links.map((l) => l.target)).toEqual(['harbour-office'])
  })

  const pierAndDock = prepared(async () => {
    const [pier, dock] = await Promise.all([newPage('Pier Office', '## Where\n\nNext to the pier.'), newPage('Loading Dock', 'Keys are at the [[pier-office]].')])
    return { pier, dock }
  })

  it('[S36] [S26] lists backlinks and reads a page as markdown, and drops the backlink when the linking page is archived', async () => {
    const { pier, dock } = pierAndDock
    const [read, byName, back] = await Promise.all([
      client.action<Read>('readPage', { title: 'Pier Office' }),
      client.action<Read>('readPage', { title: 'pier office' }),
      client.action<{ backlinks: { slug: string }[] }>('listBacklinks', { page: pier.id }),
      expect(client.action('readPage', { title: 'Nothing like this' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(read.slug).toBe('pier-office')
    expect(read.markdown).toMatch(/^# Pier Office/)
    expect(read.markdown).toContain('Next to the pier.')
    expect(read.backlinks.map((b) => b.slug)).toContain(dock.slug)
    expect(byName.id).toBe(read.id)
    expect(read.id).toBe(pier.id)
    expect(back.backlinks.map((b) => b.slug)).toEqual([dock.slug])

    await client.action('archivePage', { id: dock.id })
    const [after] = await Promise.all([
      client.action<{ backlinks: unknown[] }>('listBacklinks', { page: pier.id }),
      expect(client.action('archivePage', { id: dock.id })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(after.backlinks).toEqual([])
  })
})
