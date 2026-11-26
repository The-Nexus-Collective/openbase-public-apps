import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, pageBySlug, revisionsOf, script, settle } from './helpers'

type Read = { id: string; slug: string; title: string; markdown: string; backlinks: { id: string; slug: string; title: string }[] }

async function newPage(title: string, markdown: string, aliases: string[] = []) {
  const content = fact(`${title}: ${markdown}`)
  await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Access', markdown, aliases }])])
  await contribute({ title, content })
  await settle()
  const [page] = await client.collection('topics').list({ where: { title }, limit: 1 })
  if (!page) throw new Error(`no page ${title}`)
  return page
}

describe('pages', () => {
  it('[S6] restores a revision as a new one, and archives the page when going back to its creation', async () => {
    const menu = fact('The canteen serves soup on Mondays.')
    await script([ingestAnswer(menu, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Canteen', sectionHeading: 'Menu', markdown: 'Soup on Mondays.' }])])
    await contribute({ title: 'Canteen', content: menu })
    await settle()
    const hours = fact('The canteen is open from 11 to 14.')
    await script([ingestAnswer(hours, [{ action: 'insert', targetPageSlug: 'canteen', sectionHeading: 'Hours', markdown: 'Open from 11 to 14.' }])])
    await contribute({ title: 'Canteen hours', content: hours })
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
  })

  it('[S7] refuses to restore another revision of a page archived by going back to its creation', async () => {
    const page = await newPage('Pantry', 'The pantry key hangs by the door.')
    await client.action('revertPage', { page: page.id, number: 0 })
    await expect(client.action('revertPage', { page: page.id, number: 1 })).rejects.toMatchObject({ status: 409 })
    expect((await pageBySlug('pantry')).status).toBe('archived')
  })

  it('keeps the links of a page in step with what it says', async () => {
    const dock = await newPage('Loading Dock', 'Trucks enter from the east gate. Keys are at the [[harbour-office]].')
    expect(dock.body).toContain('[[harbour-office]]')

    const links = await client.collection('topicLinks').list({ where: { topic: dock.id } })
    expect(links.map((l) => l.target)).toEqual(['harbour-office'])
  })

  it('[S36] lists backlinks and reads a page as markdown without provenance markers', async () => {
    await newPage('Weigh Station', 'Lorries are weighed at the south entrance.', ['Scale house'])
    await newPage('Coal Yard', 'Coal is weighed at the [[weigh-station]].')
    const read = await client.action<Read>('readPage', { title: 'Weigh Station' })
    expect(read.slug).toBe('weigh-station')
    expect(read.markdown).toMatch(/^# Weigh Station/)
    expect(read.markdown).not.toContain('<!--')
    expect(read.backlinks.map((b) => b.slug)).toContain('coal-yard')

    const byAlias = await client.action<Read>('readPage', { title: 'scale house' })
    expect(byAlias.id).toBe(read.id)

    const back = await client.action<{ backlinks: { slug: string }[] }>('listBacklinks', { page: read.id })
    expect(back.backlinks.map((b) => b.slug)).toEqual(['coal-yard'])

    await expect(client.action('readPage', { title: 'Nothing like this' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S26] drops the backlink when the linking page is archived', async () => {
    await newPage('Rope Store', 'Ropes are coiled on the upper floor.')
    const loft = await newPage('Sail Loft', 'Sails are mended next to the [[rope-store]].')
    await client.action('archivePage', { id: loft.id })
    const back = await client.action<{ backlinks: unknown[] }>('listBacklinks', { title: 'rope-store' })
    expect(back.backlinks).toEqual([])
    await expect(client.action('archivePage', { id: loft.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S87] brings a deleted page back as a link target, and refuses restoring it twice', async () => {
    await newPage('Net Shed', 'Nets dry on the racks behind the shed.')
    const market = await newPage('Fish Market', 'Fresh nets come from the [[net-shed]].')
    await client.action('archivePage', { id: market.id })
    await as('member').action('restorePage', { id: market.id })
    expect((await pageBySlug('fish-market')).status).toBe('active')
    const back = await client.action<{ backlinks: { slug: string }[] }>('listBacklinks', { title: 'net-shed' })
    expect(back.backlinks.map((b) => b.slug)).toEqual(['fish-market'])
    await expect(client.action('restorePage', { id: market.id })).rejects.toMatchObject({ status: 409 })
    expect((await revisionsOf(market.id)).at(-1)).toMatchObject({ kind: 'manual_edit', changeSummary: 'Restored' })
  })

  it('[S1] lets every member read pages', async () => {
    const page = await newPage('Chart Room', 'Sea charts are kept in the top drawer.')
    expect(await as('member').collection('topics').get(page.id)).toMatchObject({ title: 'Chart Room', body: page.body })
  })

  it('[S2] refuses a member writing a page directly instead of through an action', async () => {
    const page = await newPage('Map Room', 'Maps hang on the north wall.')
    await expect(as('member').collection('topics').update(page.id, { title: 'Hijacked' })).rejects.toMatchObject({ status: 403 })
    expect((await pageBySlug('map-room')).title).toBe('Map Room')
  })
})
