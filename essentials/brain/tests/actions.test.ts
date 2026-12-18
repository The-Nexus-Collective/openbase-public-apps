import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, identityAnswer, ingestAnswer, pageBySlug, people, revisionsOf, script, settle } from './helpers'

type PageView = {
  page: { id: string; slug: string; title: string; status: string }
  backlinks: { slug: string }[]
  links: Record<string, { id: string; title: string; status: string }>
  provenance: Record<string, { contribution: string; source: string | null; title: string | null; status: string | null }>
  attachments: unknown[]
  revisions: { number: number; kind: string; actorKind: string; actor: string | null }[]
}
type Revision = { number: number; kind: string; title: string; summary: string; body: string }
type Jobs = {
  counts: Record<string, number>
  pages: { active: number; archived: number }
  failed: { id: string; error: string | null }[]
  pending: { id: string }[]
}

const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

async function newPage(title: string, markdown: string, by = client) {
  const content = fact(`${title}: ${markdown}`)
  await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Overview', markdown }])])
  const c = await contribute({ title, content }, by)
  await settle()
  return c
}

describe('the actions behind the screens', () => {
  it('[S11] keeps one contribution when the same content is sent twice at once', async () => {
    const content = fact('The cold store is defrosted on the first Sunday of the month.')
    const both = await Promise.all([contribute({ ref: 'twice-1', content }), contribute({ ref: 'twice-1', content })])
    expect(both.map((c) => c.created).sort()).toEqual([false, true])
    expect(both[0]!.id).toBe(both[1]!.id)
    expect(await client.collection('contributions').list({ where: { sourceRef: 'twice-1' } })).toHaveLength(1)
    await settle()
  })

  it('[S13] shows an unrelated person nothing of a contribution', async () => {
    const employee = as('employee')
    const c = await newPage('Boiler Room', 'The boiler is serviced every October.', employee)
    const page = await pageBySlug('boiler-room')
    expect((await employee.collection('contributions').get(c.id))?.capturedBy).toBe(people.employee.id)

    const colleague = as('colleague')
    expect(await colleague.collection('contributions').get(c.id)).toBeNull()
    expect(await colleague.collection('contributions').list({ where: { capturedBy: people.employee.id } })).toEqual([])
    const view = await colleague.action<PageView>('pageView', { id: page.id })
    expect(view.page.id).toBe(page.id)
    expect(view.provenance[c.id]).toMatchObject({ contribution: c.id, title: null, status: null })
    const jobs = await colleague.action<Jobs>('jobs', {})
    expect(total(jobs.counts)).toBe(0)
    expect([...jobs.failed, ...jobs.pending]).toEqual([])
  })

  it('[S24] refuses to sort a retracted contribution onto the pages again', async () => {
    const c = await newPage('Bike Shed', 'The bike shed closes at 22.')
    await client.action('retract', { contribution: c.id })
    await expect(client.action('reprocess', { id: c.id })).rejects.toMatchObject({ status: 409 })
    expect((await client.collection('contributions').get(c.id))?.status).toBe('retracted')
  })

  it('[S28] refuses to digest a file the person cannot read', async () => {
    const file = crypto.randomUUID()
    await expect(client.action('digest', { file })).rejects.toMatchObject({ status: expect.any(Number) })
    expect(await client.collection('contributions').list({ where: { sourceRef: file } })).toEqual([])
  })

  it('[S29] keeps a short note of a person', async () => {
    const member = as('member')
    const res = await member.action<{ id: string; created: boolean }>('note', { title: 'Reception', content: 'Keys at reception.' })
    expect(res.created).toBe(true)
    expect(await member.collection('contributions').get(res.id)).toMatchObject({
      sourceKind: 'manual_summary',
      explicit: true,
      content: 'Keys at reception.',
      capturedBy: people.member.id,
    })
    await settle()
  })

  it('[S30] refuses an empty note', async () => {
    await expect(as('member').action('note', { content: '   ' })).rejects.toMatchObject({ status: 422 })
  })

  it('[S31] rewrites the summary of a page as a revision', async () => {
    await newPage('Roof Terrace', 'The roof terrace is open in summer.')
    const page = await pageBySlug('roof-terrace')
    await script([identityAnswer('Roof Terrace', 'The Roof Terrace page: when it is open and who may use it.')])
    const res = await client.action<{ summary: string }>('regenerateSummary', { id: page.id })
    expect(res.summary).toBe('The Roof Terrace page: when it is open and who may use it.')
    const after = await pageBySlug('roof-terrace')
    expect(after.summary).toBe(res.summary)
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'manual_edit', actorKind: 'user', actor: people.admin.id, changeSummary: 'Summary rewritten' })
  })

  it('[S32] refuses to rewrite the summary of an archived page', async () => {
    await newPage('Cellar Bar', 'The cellar bar opens on Fridays.')
    const page = await pageBySlug('cellar-bar')
    await client.action('archivePage', { id: page.id })
    await expect(client.action('regenerateSummary', { id: page.id })).rejects.toMatchObject({ status: 409 })
    expect((await pageBySlug('cellar-bar')).summary).toBe(page.summary)
  })

  it('[S33] shows how far sorting is, per status of contributions and pages', async () => {
    const latest = await contribute({ title: 'Courtyard gate', content: fact('The courtyard gate opens at six.') })
    await newPage('Loading Bay', 'The loading bay is open until noon.')
    const gone = await newPage('Bin Store', 'The bin store is emptied on Fridays.')
    await client.action('retract', { contribution: gone.id })
    await client.action('archivePage', { id: (await pageBySlug('bin-store')).id })

    const jobs = await client.action<Jobs>('jobs', {})
    expect(Object.keys(jobs.counts).sort()).toEqual(['failed', 'pending', 'processed', 'redundant', 'retracted'])
    expect(jobs.pending.map((p) => p.id)).not.toContain(latest.id)
    expect(jobs.counts.processed).toBeGreaterThanOrEqual(1)
    expect(jobs.counts.retracted).toBeGreaterThanOrEqual(1)
    expect(jobs.pages.active).toBeGreaterThanOrEqual(1)
    expect(jobs.pages.archived).toBeGreaterThanOrEqual(1)
    expect(jobs.failed).toEqual(expect.any(Array))
  })

  it('[S34] shows the full view of a page', async () => {
    await newPage('Server Closet', 'The servers hum behind a locked door.')
    const c = await newPage('Print Room', 'The printer is next to the [[server-closet]].')
    const page = await pageBySlug('print-room')
    const move = fact('The printer moved to the second floor.')
    await script([ingestAnswer(move, [{ action: 'rewrite_section', targetPageSlug: 'print-room', sectionHeading: 'Overview', sectionRewrite: 'The printer moved to the second floor.' }])])
    await contribute({ title: 'Print room move', content: move }, as('employee'))
    await settle()

    const view = await as('member').action<PageView>('pageView', { id: page.id })
    expect(view.page).toMatchObject({ id: page.id, slug: 'print-room', status: 'active' })
    expect(view.links).toEqual({})
    expect(view.revisions.map((r) => [r.number, r.kind])).toEqual([
      [2, 'correction'],
      [1, 'ingest'],
      [0, 'create'],
    ])
    expect(view.revisions[0]).toMatchObject({ actorKind: 'llm_ingest', actor: people.employee.id })

    await client.action('revertPage', { page: page.id, number: 2 })
    const restored = await client.action<PageView>('pageView', { id: page.id })
    expect(restored.links['server-closet']).toMatchObject({ title: 'Server Closet', status: 'active' })
    expect(restored.provenance[c.id]).toMatchObject({ contribution: c.id, source: 'manual_summary', status: 'processed' })
    expect((await client.action<PageView>('pageView', { id: (await pageBySlug('server-closet')).id })).backlinks.map((b) => b.slug)).toContain('print-room')
  })

  it('[S35] shows an earlier revision of a page as it left it, and not one that does not exist', async () => {
    const c = await newPage('Copy Room', 'The copier stands by the window.')
    const page = await pageBySlug('copy-room')
    const move = fact('The copier moved to the hallway.')
    await script([ingestAnswer(move, [{ action: 'rewrite_section', targetPageSlug: 'copy-room', sectionHeading: 'Overview', sectionRewrite: 'The copier moved to the hallway.' }])])
    await contribute({ title: 'Copy room move', content: move })
    await settle()

    const first = await client.action<Revision>('revision', { page: page.id, number: 2 })
    expect(first).toMatchObject({ number: 2, kind: 'correction', title: 'Copy Room' })
    expect(first.body).toContain('The copier stands by the window.')
    expect(first.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(first.body).not.toContain('hallway')
    await expect(client.action('revision', { page: page.id, number: 99 })).rejects.toMatchObject({ status: 404 })
  })
})
