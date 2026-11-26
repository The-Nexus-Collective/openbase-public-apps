import { describe, expect, it } from 'vitest'
import { client, consolidateAnswer, contribute, fact, identityAnswer, ingestAnswer, pageBySlug, people, revisionsOf, script, settle } from './helpers'

async function newPage(title: string, markdown: string) {
  const content = fact(`${title}: ${markdown}`)
  await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Location', markdown }])])
  const contribution = await contribute({ title, content })
  await settle()
  return contribution
}

async function grownPage(title: string, slug: string) {
  await newPage(title, `The ${title.toLowerCase()} is at Pier 2.`)
  const hours = fact(`The ${title.toLowerCase()} is open weekdays from 8 to 16.`)
  await script([ingestAnswer(hours, [{ action: 'insert', targetPageSlug: slug, sectionHeading: 'Opening hours', markdown: 'Open weekdays from 8 to 16.' }])])
  await contribute({ title: `${title} hours`, content: hours })
  await settle()
  const page = await pageBySlug(slug)
  const markers = (page.body ?? '').match(/<!-- contrib:[0-9a-f-]+ -->/g) ?? []
  expect(markers.length).toBeGreaterThan(1)
  return { page, markers }
}

describe('sorting knowledge onto pages', () => {
  it('[S3] creates a page from a contribution, with its creation and the change as revisions', async () => {
    const content = fact('The harbour office is at Pier 4.')
    await script([
      ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Harbour Office', sectionHeading: 'Location', markdown: 'The harbour office is at Pier 4.' }]),
      identityAnswer('Harbour Office', 'The Harbour Office page: where the office is and how to reach it.'),
    ])
    const c = await contribute({ title: 'Harbour office', content })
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
    await newPage('Pilot Station', 'The pilot station is at the north mole.')
    const content = fact('The pilot house is open weekdays from 8 to 16.')
    await script([
      ingestAnswer(content, [
        { action: 'insert', targetPageSlug: 'pilot-station', sectionHeading: 'Opening hours', markdown: 'Open weekdays from 8 to 16.', aliases: ['Pilot house'] },
      ]),
    ])
    const c = await contribute({ title: 'Pilot house hours', content })
    await settle()

    const page = await pageBySlug('pilot-station')
    expect(page.body).toContain('## Location')
    expect(page.body).toContain('## Opening hours')
    expect(page.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(page.aliases).toEqual(['Pilot Station', 'Pilot house'])

    const revs = await revisionsOf(page.id)
    expect(revs.at(-1)).toMatchObject({ number: 2, kind: 'ingest', contribution: c.id })
    expect(revs.at(-1)?.body).not.toContain('Opening hours')
  })

  it('[S18] marks a contribution the page already holds as redundant and changes nothing', async () => {
    await newPage('Lock Keeper', 'The lock keeper sits in the west tower.')
    const before = await pageBySlug('lock-keeper')
    const content = fact('Reminder: the lock keeper sits in the west tower.')
    await script([ingestAnswer(content, [{ action: 'skip_redundant', targetPageSlug: 'lock-keeper', sectionHeading: 'Location', redundantReason: 'Already on the page.' }])])
    const c = await contribute({ title: 'Lock keeper again', content })
    await settle()

    expect((await client.collection('contributions').get(c.id))?.status).toBe('redundant')
    const after = await pageBySlug('lock-keeper')
    expect(after.body).toBe(before.body)
    expect(after.version).toBe(before.version)
  })

  it('changes no page when the decision names no page and no title', async () => {
    const content = fact('Something nobody can place on a page.')
    await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: 'no-such-page', sectionHeading: 'X', markdown: '' }])])
    const c = await contribute({ title: 'Unclear', content })
    await settle()
    const stored = await client.collection('contributions').get(c.id)
    expect(stored?.status).toBe('processed')
    expect((await client.collection('topics').list({ where: { slug: 'no-such-page' } })).length).toBe(0)
  })

  it('[S25] sorts a contribution onto the pages again on request', async () => {
    const content = fact('Two people cover the night shift.')
    await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Night Shift', sectionHeading: 'Staffing', markdown: 'Two people cover the night shift.' }])])
    const c = await contribute({ title: 'Night shift', content })
    await settle()
    expect((await pageBySlug('night-shift')).body).toContain('Two people')

    await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: 'night-shift', sectionHeading: 'Handover', markdown: 'Handover is at 6.' }])])
    const again = await client.action<{ status: string; pagesTouched: number }>('reprocess', { id: c.id })
    expect(again).toMatchObject({ status: 'processed', pagesTouched: 1 })
    expect((await pageBySlug('night-shift')).body).toContain('## Handover')
  })

  it('[S16] puts an aspect of a subject onto its page instead of minting a sibling page', async () => {
    await newPage('Coast Guard', 'The coast guard is on the south pier.')
    const content = fact('Visitors of the coast guard park at the gate.')
    await script([ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Coast Guard Parking', sectionHeading: 'Parking', markdown: 'Visitors park at the gate.' }])])
    await contribute({ title: 'Coast guard', content })
    await settle()
    expect(await client.collection('topics').list({ where: { slug: 'coast-guard-parking' } })).toEqual([])
    expect((await pageBySlug('coast-guard')).body).toContain('Visitors park at the gate.')
  })

  it('[S17] folds a sibling page into the page of its subject and archives it', async () => {
    const depot = fact('The tram depot is on Mill Road.')
    await script([ingestAnswer(depot, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Tram Depot', sectionHeading: 'Location', markdown: 'The tram depot is on Mill Road.' }])])
    const a = await contribute({ title: 'Tram depot', content: depot })
    await settle()
    const sheds = fact('The sheds on Mill Road are open from 5 to 23.')
    await script([ingestAnswer(sheds, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Mill Road Sheds', sectionHeading: 'Hours', markdown: 'Open from 5 to 23.' }])])
    const b = await contribute({ title: 'Mill Road sheds', content: sheds })
    await settle()

    const mergedBody = `## Location\n\nThe tram depot is on Mill Road.\n<!-- contrib:${a.id} -->\n\n## Hours\n\nOpen from 5 to 23.\n<!-- contrib:${b.id} -->`
    const staff = fact('The Mill Road sheds are part of the tram depot.')
    await script([ingestAnswer(staff, [{ action: 'merge_pages', targetPageSlug: 'tram-depot', mergeFromSlugs: ['mill-road-sheds'], mergedBody }])])
    const c = await contribute({ title: 'Tram depot staff', content: staff })
    await settle()

    const target = await pageBySlug('tram-depot')
    expect(target.body).toContain('## Hours')
    expect(target.body).toContain(`<!-- contrib:${c.id} -->`)
    expect(target.aliases).toEqual(expect.arrayContaining(['Tram Depot', 'Mill Road Sheds']))
    const source = await pageBySlug('mill-road-sheds')
    expect(source.status).toBe('archived')
    expect((await revisionsOf(source.id)).at(-1)).toMatchObject({ kind: 'retract', changeSummary: 'Merged into tram-depot' })
  })

  it('[S74] does not fold a page the ingest was shown only the start of', async () => {
    const sailings = Array.from({ length: 120 }, (_, i) => `Sailing ${i} leaves the east quay at ${String(5 + (i % 18)).padStart(2, '0')}:10.`).join(' ').slice(0, 3_990)
    const timetable = fact('Sailings leave the east quay all day.')
    await script([ingestAnswer(timetable, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Quay Timetable', sectionHeading: 'Sailings', markdown: sailings }])])
    await contribute({ title: 'Quay timetable', content: timetable })
    await settle()
    const times = fact('The first boat leaves the east quay at 05:10.')
    await script([ingestAnswer(times, [{ action: 'insert', targetPageSlug: null, newPageTitle: 'Quay Times', sectionHeading: 'Sailings', markdown: 'The first boat leaves at 05:10.' }])])
    await contribute({ title: 'Quay times', content: times })
    await settle()
    const long = await pageBySlug('quay-timetable')
    const short = await pageBySlug('quay-times')
    expect(long.body?.length).toBeGreaterThan(4_000)

    for (const [target, source] of [['quay-timetable', 'quay-times'], ['quay-times', 'quay-timetable']] as const) {
      const content = fact(`The quay timetable and the quay times describe the same sailings (${target}).`)
      await script([ingestAnswer(content, [{ action: 'merge_pages', targetPageSlug: target, mergeFromSlugs: [source], mergedBody: '## Sailings\n\nBoats leave all day.' }])])
      const merge = await contribute({ title: 'Quay timetable', content })
      await settle()
      const audit = (await client.collection('contributions').get(merge.id))?.audit as { candidateSlugs?: string[] }
      expect(audit.candidateSlugs, target).toEqual(expect.arrayContaining(['quay-timetable', 'quay-times']))
      expect(await client.collection('topics').get(long.id), target).toMatchObject({ status: 'active', body: long.body })
      expect(await client.collection('topics').get(short.id), target).toMatchObject({ status: 'active', body: short.body })
    }
  })

  it('[S19] consolidates a page once it has history', async () => {
    const { page, markers } = await grownPage('Signal Tower', 'signal-tower')
    const tidy = `## Location\n\nThe signal tower is at Pier 2.\n${markers.join('\n')}\n\n## Opening hours\n\nOpen weekdays from 8 to 16, also known as the signal house.`
    await script([consolidateAnswer('Signal Tower', `\`\`\`markdown\n${tidy}\n\`\`\``)])
    const res = await client.action<{ ok: boolean; changed: boolean; revisionNumber: number }>('consolidatePage', { id: page.id })
    expect(res).toMatchObject({ ok: true, changed: true })
    const after = await pageBySlug('signal-tower')
    expect(after.body).toBe(tidy)
    expect(after.summaryBodyLength).toBe(0)
    expect((await revisionsOf(page.id)).at(-1)).toMatchObject({ number: res.revisionNumber, kind: 'consolidate', actorKind: 'user', actor: people.admin.id })
  })

  it('[S20] refuses a consolidation that drops a source', async () => {
    const { page, markers } = await grownPage('Pilot Station', 'pilot-station')
    await script([consolidateAnswer('Pilot Station', `## Location\n\nPier 2. ${markers[0]}`)])
    expect(await client.action('consolidatePage', { id: page.id })).toEqual({ ok: false, reason: 'output_unsafe' })
    expect((await pageBySlug('pilot-station')).body).toBe(page.body)
  })
})
