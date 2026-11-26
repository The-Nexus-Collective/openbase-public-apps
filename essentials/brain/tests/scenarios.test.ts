import { describe, expect, it } from 'vitest'
import { client, contribute, fact, ingestAnswer, script, settle } from './helpers'

/**
 * Structural invariants of the pages after a sequence of contributions,
 * whatever their subject: one subject, one page.
 */
async function slugsStartingWith(prefix: string): Promise<string[]> {
  const pages = await client.collection('topics').list({ where: { status: 'active' }, limit: 500 })
  return pages.map((p) => p.slug).filter((s) => s.startsWith(prefix)).sort()
}

const proposeNewPage = (content: string, title: string, markdown: string) =>
  ingestAnswer(content, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Overview', markdown }])

describe('one subject, one page', () => {
  it('[S8] two contributions handed in together that both propose the same new page end on one page', async () => {
    const first = fact('The first description of the mill.')
    const second = fact('A second, longer description of the mill.')
    await script([proposeNewPage(first, 'Ölmühle Nord', 'The first description.'), proposeNewPage(second, 'Ölmühle Nord', 'A second, longer description.')])
    await Promise.all([contribute({ title: 'Ölmühle Nord', content: first }), contribute({ title: 'Ölmühle Nord', content: second })])
    await settle()

    expect(await slugsStartingWith('olmuhle-nord')).toEqual(['olmuhle-nord'])
    const [page] = await client.collection('topics').list({ where: { slug: 'olmuhle-nord' }, limit: 1 })
    expect(page?.body).toContain('The first description.')
    expect(page?.body).toContain('A second, longer description.')
  })

  it('[S9] titles that differ only in punctuation, case or diacritics collapse to one page', async () => {
    const note = (title: string) => fact(`A note about ${title}.`)
    await script([
      proposeNewPage(note('Ölmühle-Süd'), 'Ölmühle-Süd', 'Initial body.'),
      proposeNewPage(note('Ölmühle Süd'), 'Ölmühle Süd', 'Variant without hyphen.'),
      proposeNewPage(note('olmuhle sud'), 'olmuhle sud', 'Lowercased variant without diacritics.'),
    ])
    for (const title of ['Ölmühle-Süd', 'Ölmühle Süd', 'olmuhle sud']) {
      await contribute({ title, content: note(title) })
      await settle()
    }
    expect(await slugsStartingWith('olmuhle-sud')).toEqual(['olmuhle-sud'])
  })
})
