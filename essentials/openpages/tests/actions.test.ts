import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, home, newPage, pageBySlug, people, prepared } from './helpers'

type PageView = {
  page: { id: string; slug: string; title: string; status: string }
  backlinks: { slug: string }[]
  links: Record<string, { id: string; title: string; status: string }>
}
type History = { attachments: unknown[]; revisions: { number: number; kind: string; actorKind: string; actor: string | null }[] }
type Revision = { number: number; kind: string; title: string; summary: string; body: string }

let place: string

describe('the actions behind the screens', () => {
  beforeAll(async () => {
    place = await home()
  })

  it('[S27] refuses to edit an archived page', async () => {
    const page = await newPage('Old Kiosk', '## Overview\n\nThe kiosk sold newspapers.')
    await client.action('archivePage', { id: page.id })
    await expect(client.action('editPage', { id: page.id, body: '## Overview\n\nReopened.' })).rejects.toMatchObject({ status: 409 })
    expect((await pageBySlug('old-kiosk')).body).not.toContain('Reopened')
  })

  it('shows an earlier revision with its columns side by side', async () => {
    const page = await newPage('Floor Plan', '::::columns\n:::column\nNorth wing\n:::\n:::column\nSouth wing\n:::\n::::')
    await client.action('editPage', { id: page.id, body: 'One wing now.' })
    const past = await client.action<History>('pageHistory', { page: page.id })
    const before = await client.action<Revision>('revision', { page: page.id, number: past.revisions[0]!.number })
    expect(before.body).toBe('::::columns\n:::column\nNorth wing\n:::\n:::column\nSouth wing\n:::\n::::')
  })

  const rooms = prepared(async () => {
    const write = async (title: string, body: string) => {
      const made = await client.action<{ id: string }>('createPage', { parent: place, title })
      await client.action('editPage', { id: made.id, body })
      return made
    }
    const [boiler, page] = await Promise.all([
      write('Boiler Room', '## Overview\n\nThe boiler is serviced every October.'),
      write('Print Room', '## Overview\n\nThe printer is next to the [[boiler-room]].'),
    ])
    await client.action('editPage', { id: page.id, body: '## Overview\n\nThe printer moved to the second floor.' })
    return { boiler, page }
  })

  it('[S34] [S35] shows the full view of a page and any earlier revision', async () => {
    const { boiler, page } = rooms

    const [view, past, first] = await Promise.all([
      as('member').action<PageView>('pageView', { id: page.id }),
      as('member').action<History>('pageHistory', { page: page.id }),
      client.action<Revision>('revision', { page: page.id, number: 2 }),
      expect(client.action('revision', { page: page.id, number: 99 })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect(view.page).toMatchObject({ id: page.id, slug: 'print-room', status: 'active' })
    expect(view.links).toEqual({})
    expect(view).not.toHaveProperty('revisions')
    expect(past.revisions.map((r) => [r.number, r.kind])).toEqual([
      [2, 'manual_edit'],
      [1, 'manual_edit'],
      [0, 'create'],
    ])
    expect(past.revisions[0]).toMatchObject({ actorKind: 'user', actor: people.admin.id })

    expect(first).toMatchObject({ number: 2, kind: 'manual_edit', title: 'Print Room' })
    expect(first.body).toContain('[[boiler-room]]')

    await client.action('revertPage', { page: page.id, number: 2 })
    const [restored, linked] = await Promise.all([client.action<PageView>('pageView', { id: page.id }), client.action<PageView>('pageView', { id: boiler.id })])
    expect(restored.links['boiler-room']).toMatchObject({ title: 'Boiler Room', status: 'active' })
    expect(linked.backlinks.map((b) => b.slug)).toContain('print-room')
  })

  it('names the pages the editor says the page links to, before its text is read out of the content', async () => {
    const [shed, page] = await Promise.all([newPage('Bike Shed', 'Bikes go here.'), newPage('Parking', 'Cars go here.')])
    const [given, saved] = await Promise.all([
      client.action<PageView>('pageView', { id: page.id, links: [shed.slug, 'no-such-page-at-all'] }),
      client.action<PageView>('pageView', { id: page.id }),
      expect(client.action('pageView', { id: page.id, links: shed.slug })).resolves.toMatchObject({ links: {} }),
    ])
    expect(given.links).toEqual({ [shed.slug]: { id: shed.id, title: 'Bike Shed', status: 'active', icon: null } })
    expect(saved.links).toEqual({})
  })
})
