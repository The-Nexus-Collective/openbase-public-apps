import { describe, expect, it } from 'vitest'
import { client, contribute, fact, identityAnswer, ingestAnswer, pageBySlug, people, revisionsOf, script, settle } from './helpers'

describe('sorting knowledge onto pages', () => {
  it('[S3] creates a page from a contribution, with its creation and the change as revisions', async () => {
    await script([
      ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Harbour Office', sectionHeading: 'Location', markdown: 'The harbour office is at Pier 4.' }]),
      identityAnswer('The Harbour Office page: where the office is and how to reach it.'),
    ])
    const c = await contribute({ title: 'Harbour office', content: fact('The harbour office is at Pier 4.') })
    await settle()

    const page = await pageBySlug('harbour-office')
    expect(page).toMatchObject({ title: 'Harbour Office', status: 'active', summary: 'The Harbour Office page: where the office is and how to reach it.' })
    expect(page.body).toContain('## Location')
    expect(page.body).toContain('Pier 4')
    expect(page.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(page.aliases).toEqual(['Harbour Office'])

    const revs = await revisionsOf(page.id)
    expect(revs.map((r) => [r.number, r.kind, r.actorKind])).toEqual([
      [0, 'create', 'llm_ingest'],
      [1, 'ingest', 'llm_ingest'],
    ])
    expect(revs[1]).toMatchObject({ contribution: c.id, source: 'manual_summary', actor: people.admin.id, body: '' })

    const stored = await client.collection('contributions').get(c.id)
    expect(stored?.status).toBe('processed')
    expect(stored?.audit).toMatchObject({ candidateSlugs: expect.any(Array), fallback: null })
  })

  it('[S4] updates the page of the subject with a new section and an alias, as a revision', async () => {
    await script([
      ingestAnswer([
        { action: 'insert', targetPageSlug: 'harbour-office', sectionHeading: 'Opening hours', markdown: 'Open weekdays from 8 to 16.', aliases: ['Port office'] },
      ]),
    ])
    const c = await contribute({ title: 'Port office hours', content: fact('The port office is open weekdays from 8 to 16.') })
    await settle()

    const page = await pageBySlug('harbour-office')
    expect(page.body).toContain('## Location')
    expect(page.body).toContain('## Opening hours')
    expect(page.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(page.aliases).toEqual(['Harbour Office', 'Port office'])

    const revs = await revisionsOf(page.id)
    expect(revs.at(-1)).toMatchObject({ number: 2, kind: 'ingest', contribution: c.id })
    expect(revs.at(-1)?.body).not.toContain('Opening hours')
  })

  it('[S18] marks a contribution the page already holds as redundant and changes nothing', async () => {
    const before = await pageBySlug('harbour-office')
    await script([ingestAnswer([{ action: 'skip_redundant', targetPageSlug: 'harbour-office', sectionHeading: 'Location', redundantReason: 'Already on the page.' }])])
    const c = await contribute({ title: 'Harbour office again', content: fact('Reminder: the harbour office is at Pier 4.') })
    await settle()

    expect((await client.collection('contributions').get(c.id))?.status).toBe('redundant')
    const after = await pageBySlug('harbour-office')
    expect(after.body).toBe(before.body)
    expect(after.version).toBe(before.version)
  })

  it('changes no page when the decision names no page and no title', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: 'no-such-page', sectionHeading: 'X', markdown: '' }])])
    const c = await contribute({ title: 'Unclear', content: fact('Something nobody can place on a page.') })
    await settle()
    const stored = await client.collection('contributions').get(c.id)
    expect(stored?.status).toBe('processed')
    expect((await client.collection('pages').list({ where: { slug: 'no-such-page' } })).length).toBe(0)
  })

  it('[S25] sorts a contribution onto the pages again on request', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Night Shift', sectionHeading: 'Staffing', markdown: 'Two people cover the night shift.' }])])
    const c = await contribute({ title: 'Night shift', content: fact('Two people cover the night shift.') })
    await settle()
    expect((await pageBySlug('night-shift')).body).toContain('Two people')

    await script([ingestAnswer([{ action: 'insert', targetPageSlug: 'night-shift', sectionHeading: 'Handover', markdown: 'Handover is at 6.' }])])
    const again = await client.action<{ status: string; pagesTouched: number }>('reprocess', { id: c.id })
    expect(again).toMatchObject({ status: 'processed', pagesTouched: 1 })
    expect((await pageBySlug('night-shift')).body).toContain('## Handover')
  })

  it('[S16] puts an aspect of a subject onto its page instead of minting a sibling page', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Harbour Office Parking', sectionHeading: 'Parking', markdown: 'Visitors park at the gate.' }])])
    await contribute({ title: 'Harbour office parking', content: fact('Visitors of the harbour office park at the gate.') })
    await settle()
    expect(await client.collection('pages').list({ where: { slug: 'harbour-office-parking' } })).toEqual([])
    expect((await pageBySlug('harbour-office')).body).toContain('Visitors park at the gate.')
  })

  it('[S17] folds a sibling page into the page of its subject and archives it', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Tram Depot', sectionHeading: 'Location', markdown: 'The tram depot is on Mill Road.' }])])
    const a = await contribute({ title: 'Tram depot', content: fact('The tram depot is on Mill Road.') })
    await settle()
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Mill Road Sheds', sectionHeading: 'Hours', markdown: 'Open from 5 to 23.' }])])
    const b = await contribute({ title: 'Mill Road sheds', content: fact('The sheds on Mill Road are open from 5 to 23.') })
    await settle()

    const mergedBody = `## Location\n\nThe tram depot is on Mill Road.\n<!-- contrib:${a.id} -->\n\n## Hours\n\nOpen from 5 to 23.\n<!-- contrib:${b.id} -->`
    await script([ingestAnswer([{ action: 'merge_pages', targetPageSlug: 'tram-depot', mergeFromSlugs: ['mill-road-sheds'], mergedBody }])])
    const c = await contribute({ title: 'Tram depot staff', content: fact('The Mill Road sheds are part of the tram depot.') })
    await settle()

    const target = await pageBySlug('tram-depot')
    expect(target.body).toContain('## Hours')
    expect(target.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(target.aliases).toEqual(expect.arrayContaining(['Tram Depot', 'Mill Road Sheds']))
    const source = await pageBySlug('mill-road-sheds')
    expect(source.status).toBe('archived')
    expect((await revisionsOf(source.id)).at(-1)).toMatchObject({ kind: 'retract', changeSummary: 'Merged into tram-depot' })
  })

  it('[S19] [S20] consolidates a page once it has history, and refuses an answer that drops a source', async () => {
    const page = await pageBySlug('harbour-office')
    const markers = (page.body ?? '').match(/<!-- contrib:[0-9a-f-]+ -->/g) ?? []
    expect(markers.length).toBeGreaterThan(1)

    await script([{ match: 'You consolidate ONE wiki page', text: `## Location\n\nPier 4. ${markers[0]}` }])
    expect(await client.action('consolidatePage', { id: page.id })).toEqual({ ok: false, reason: 'output_unsafe' })
    expect((await pageBySlug('harbour-office')).body).toBe(page.body)

    const tidy = `## Location\n\nThe harbour office is at Pier 4.\n${markers.join('\n')}\n\n## Opening hours\n\nOpen weekdays from 8 to 16, also known as the port office.`
    await script([{ match: 'You consolidate ONE wiki page', text: `\`\`\`markdown\n${tidy}\n\`\`\`` }])
    const res = await client.action<{ ok: boolean; changed: boolean; revisionNumber: number }>('consolidatePage', { id: page.id })
    expect(res).toMatchObject({ ok: true, changed: true })
    const after = await pageBySlug('harbour-office')
    expect(after.body).toBe(tidy)
    expect(after.summaryBodyLength).toBe(0)
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ number: res.revisionNumber, kind: 'consolidate', actorKind: 'user', actor: people.admin.id })
  })
})
