import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, pageBySlug, people, revisionsOf, script, settle } from './helpers'

type Updates = {
  updates: { page: { slug: string }; revision: { kind: string; number: number }; contribution: { id: string; status: string } | null; reversible: boolean }[]
  contributions: { id: string; status: string; revisionsProduced: number }[]
}

// knowledge@1 maps contribute, correct and retract onto these actions with
// the format's input; the format layer itself answers `none` in test runs.
describe('knowledge@1', () => {
  it('[S37] contribute takes the format input and answers the contribution', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Parking', sectionHeading: 'Spaces', markdown: 'Twelve spaces behind the hall.' }])])
    const res = await client.action<{ id: string }>('contribute', {
      source: { kind: 'assistant_message', ref: 'msg-1', conversation: 'conv-1', message: 'msg-1' },
      title: 'Parking',
      content: fact('There are twelve parking spaces behind the hall.'),
      provenance: { model: 'test' },
    })
    expect(res.id).toMatch(/^[0-9a-f-]{36}$/)
    await settle()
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

  it('[S21] [S22] correct rewrites the section that contradicts it, and refuses an unclear or unknown page', async () => {
    const page = await pageBySlug('parking')
    await script([ingestAnswer([{ action: 'rewrite_section', targetPageSlug: 'parking', sectionHeading: 'Spaces', sectionRewrite: 'Fifteen spaces behind the hall.' }])])
    const res = await client.action<{ id: string }>('correct', { page: page.id, correction: 'There are fifteen spaces, not twelve.', supersedes: 'Twelve spaces', reason: 'Recounted' })
    await settle()

    const stored = await client.collection('contributions').get(res.id)
    expect(stored).toMatchObject({ sourceKind: 'manual_correction', status: 'processed', title: 'Correction: Parking' })
    expect(stored?.metadata).toMatchObject({ pageId: page.id, pageSlug: 'parking', supersedesClaim: 'Twelve spaces', reason: 'Recounted' })
    const after = await pageBySlug('parking')
    expect(after.body).toContain('Fifteen spaces')
    expect(after.body).not.toContain('Twelve spaces')
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'correction', contribution: res.id })

    const byTitle = await client.action<{ id: string }>('correct', { title: 'parking', correction: 'The spaces are reserved for visitors.' })
    expect(byTitle.id).not.toBe(res.id)
    await expect(client.action('correct', { page: page.id, title: 'Parking', correction: 'Both named.' })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('correct', { title: 'Nowhere', correction: 'No such page.' })).rejects.toMatchObject({ status: 404 })
    await script([])
    await settle()
  })

  it('[S23] retract takes a contribution back and every page it changed records it', async () => {
    const [c] = await client.collection('contributions').list({ where: { message: 'msg-1' } })
    const res = await client.action<{ id: string; retracted: boolean; pagesAffected: number }>('retract', { contribution: c!.id })
    expect(res).toEqual({ id: c!.id, retracted: true, pagesAffected: 1 })
    expect((await client.collection('contributions').get(c!.id))?.status).toBe('retracted')

    const page = await pageBySlug('parking')
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ kind: 'retract', actorKind: 'system', contribution: c!.id, changeSummary: `Contribution ${c!.id} retracted` })

    const again = await client.action<{ retracted: boolean }>('retract', { contribution: c!.id })
    expect(again.retracted).toBe(false)

    const status = await client.action<Updates>('updates', { contributions: [c!.id] })
    expect(status.contributions).toEqual([{ id: c!.id, status: 'retracted', revisionsProduced: 2 }])
    expect(status.updates.every((u) => !u.reversible)).toBe(true)
  })

  it('[S12] shows a contribution only to the person who handed it in and to admins, who alone take it back', async () => {
    await script([])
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
