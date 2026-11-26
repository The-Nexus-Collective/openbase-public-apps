import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, people, script, settle } from './helpers'

describe('handing in knowledge', () => {
  it('[S10] keeps a contribution once per source and person', async () => {
    const content = fact('The north depot receives deliveries only before ten.')
    const first = await contribute({ ref: 'note-1', content })
    expect(first.created).toBe(true)

    const again = await contribute({ ref: 'note-1', content })
    expect(again).toEqual({ id: first.id, created: false })

    const otherSource = await contribute({ ref: 'note-2', content })
    expect(otherSource.created).toBe(true)
    expect(otherSource.id).not.toBe(first.id)

    const otherPerson = await contribute({ ref: 'note-1', content }, as('employee'))
    expect(otherPerson.created).toBe(true)

    const stored = await client.collection('contributions').get(first.id)
    expect(stored).toMatchObject({ sourceKind: 'manual_summary', sourceRef: 'note-1', status: 'pending', capturedBy: people.admin.id, explicit: false })
    expect(stored?.contentHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('[S14] declines content too short to be knowledge unless a person asked for it', async () => {
    await expect(contribute({ content: 'ok, thanks' })).rejects.toMatchObject({ status: 422 })
    const kept = await contribute({ content: 'Short but asked for.', explicit: true })
    expect(kept.created).toBe(true)
  })

  it('[S15] declines content that carries a secret', async () => {
    const leaked = fact('The password for the staging host is written on the whiteboard.')
    await expect(contribute({ content: leaked })).rejects.toMatchObject({ status: 422 })
  })

  it('checks the input against the action contract', async () => {
    await expect(client.action('contribute', { content: fact('No source given.') })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('contribute', { source: { kind: 'rumour' }, content: fact('Unknown source kind.') })).rejects.toMatchObject({ status: 422 })
  })

  it('attaches a document only when the person handing it in may read the file', async () => {
    const file = crypto.randomUUID()
    const content = fact('The cold store is kept at four degrees.')
    await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Cold Store', sectionHeading: 'Rules', markdown: 'The cold store is kept at four degrees.' }])])
    const c = await contribute({ kind: 'document', ref: file, title: 'Cold store rules', content, explicit: true }, as('employee'))
    await settle()
    expect((await client.collection('contributions').get(c.id))?.metadata ?? null).toBeNull()
    expect(await client.collection('sources').list({ where: { file } })).toEqual([])
  })
})
