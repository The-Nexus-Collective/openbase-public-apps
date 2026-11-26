import { describe, expect, it } from 'vitest'
import { as, client, contribute, correction, fact, ingestAnswer, pageBySlug, people, revisionsOf, script, settle } from './helpers'

type Updates = {
  updates: { page: { slug: string }; revision: { kind: string; number: number }; contribution: { id: string; status: string } | null; reversible: boolean }[]
  contributions: { id: string; status: string; revisionsProduced: number }[]
}

async function fromMessage(title: string, markdown: string, message: string) {
  const content = fact(`${title}: ${markdown}`)
  await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Spaces', markdown }])])
  const res = await client.action<{ id: string }>('contribute', {
    source: { kind: 'assistant_message', ref: message, conversation: 'conv-1', message },
    title,
    content,
    provenance: { model: 'test' },
  })
  await settle()
  return res
}

// knowledge@1 maps contribute, correct and retract onto these actions with
// the format's input; the format layer itself answers `none` in test runs.
describe('knowledge@1', () => {
  it('[S37] contribute takes the format input and answers the contribution', async () => {
    const res = await fromMessage('Parking', 'Twelve spaces behind the hall.', 'msg-1')
    expect(res.id).toMatch(/^[0-9a-f-]{36}$/)
    const stored = await client.collection('contributions').get(res.id)
    expect(stored).toMatchObject({ conversation: 'conv-1', message: 'msg-1', sourceKind: 'assistant_message', status: 'processed' })
    expect(stored?.provenance).toMatchObject({ model: 'test', conversation: 'conv-1', sourceKind: 'assistant_message' })

    const forMessage = await client.action<Updates>('updates', { message: 'msg-1' })
    expect(forMessage.updates.map((u) => [u.page.slug, u.revision.kind])).toEqual(
      expect.arrayContaining([
        ['parking', 'ingest'],
        ['parking', 'create'],
      ]),
    )
  })

  it('[S21] correct rewrites the section that contradicts it, also when naming the page by title', async () => {
    await fromMessage('Bicycle Racks', 'Twelve racks by the entrance.', 'msg-2')
    const page = await pageBySlug('bicycle-racks')
    const text = 'There are fifteen racks, not twelve.'
    await script([ingestAnswer(correction('Bicycle Racks', text), [{ action: 'rewrite_section', targetPageSlug: 'bicycle-racks', sectionHeading: 'Spaces', sectionRewrite: 'Fifteen racks by the entrance.' }])])
    const res = await client.action<{ id: string }>('correct', { page: page.id, correction: text, supersedes: 'Twelve racks', reason: 'Recounted' })
    await settle()

    const stored = await client.collection('contributions').get(res.id)
    expect(stored).toMatchObject({ sourceKind: 'manual_correction', status: 'processed', title: 'Correction: Bicycle Racks' })
    expect(stored?.metadata).toMatchObject({ pageId: page.id, pageSlug: 'bicycle-racks', supersedesClaim: 'Twelve racks', reason: 'Recounted' })
    const after = await pageBySlug('bicycle-racks')
    expect(after.body).toContain('Fifteen racks')
    expect(after.body).not.toContain('Twelve racks')
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'correction', contribution: res.id })

    const byTitle = await client.action<{ id: string }>('correct', { title: 'bicycle-racks', correction: 'The racks are reserved for visitors.' })
    expect(byTitle.id).not.toBe(res.id)
    await settle()
  })

  it('[S22] correct refuses a page named both by id and by title, or one that does not exist', async () => {
    await fromMessage('Bike Lockers', 'Ten lockers in the basement.', 'msg-22')
    const page = await pageBySlug('bike-lockers')
    await expect(client.action('correct', { page: page.id, title: 'Bike Lockers', correction: 'Both named.' })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('correct', { title: 'Nowhere', correction: 'No such page.' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S23] retract takes a contribution back and every page it changed records it', async () => {
    await fromMessage('Lecture Hall', 'Two hundred seats on three tiers.', 'msg-3')
    const [c] = await client.collection('contributions').list({ where: { message: 'msg-3' } })
    const res = await client.action<{ id: string; retracted: boolean; pagesAffected: number }>('retract', { contribution: c!.id })
    expect(res).toEqual({ id: c!.id, retracted: true, pagesAffected: 1 })
    expect((await client.collection('contributions').get(c!.id))?.status).toBe('retracted')

    const page = await pageBySlug('lecture-hall')
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'retract', actorKind: 'system', contribution: c!.id, changeSummary: `Contribution ${c!.id} retracted` })

    const again = await client.action<{ retracted: boolean }>('retract', { contribution: c!.id })
    expect(again.retracted).toBe(false)

    const status = await client.action<Updates>('updates', { contributions: [c!.id] })
    expect(status.contributions).toEqual([{ id: c!.id, status: 'retracted', revisionsProduced: 2 }])
    expect(status.updates.every((u) => !u.reversible)).toBe(true)
  })

  it('[S12] shows a contribution only to the person who handed it in and to admins, who alone take it back', async () => {
    const employee = as('employee')
    const mine = await contribute({ ref: 'access-1', content: fact('The archive room key hangs in the porter lodge.') }, employee)
    expect((await employee.collection('contributions').get(mine.id))?.capturedBy).toBe(people.employee.id)

    const colleague = as('colleague')
    expect(await colleague.collection('contributions').get(mine.id)).toBeNull()
    await expect(colleague.action('retract', { contribution: mine.id })).rejects.toMatchObject({ status: 404 })

    expect((await client.collection('contributions').get(mine.id))?.id).toBe(mine.id)
    const byAdmin = await client.action<{ retracted: boolean }>('retract', { contribution: mine.id })
    expect(byAdmin.retracted).toBe(true)
    await settle()
  })
})
