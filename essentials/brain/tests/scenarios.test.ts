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

const proposeNewPage = (title: string, markdown: string) =>
  ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Overview', markdown }])

describe('one subject, one page', () => {
  it('[S8] two contributions handed in together that both propose the same new page end on one page', async () => {
    await script([proposeNewPage('Ölmühle Nord', 'The first description.'), proposeNewPage('Ölmühle Nord', 'A second, longer description.')])
    await Promise.all([
      contribute({ title: 'Ölmühle Nord', content: fact('The first description of the mill.') }),
      contribute({ title: 'Ölmühle Nord', content: fact('A second, longer description of the mill.') }),
    ])
    await settle()

    expect(await slugsStartingWith('olmuhle-nord')).toEqual(['olmuhle-nord'])
    const [page] = await client.collection('topics').list({ where: { slug: 'olmuhle-nord' }, limit: 1 })
    expect(page?.body).toContain('The first description.')
    expect(page?.body).toContain('A second, longer description.')
  })

  it('[S9] titles that differ only in punctuation, case or diacritics collapse to one page', async () => {
    await script([
      proposeNewPage('Ölmühle-Süd', 'Initial body.'),
      proposeNewPage('Ölmühle Süd', 'Variant without hyphen.'),
      proposeNewPage('olmuhle sud', 'Lowercased variant without diacritics.'),
    ])
    for (const title of ['Ölmühle-Süd', 'Ölmühle Süd', 'olmuhle sud']) {
      await contribute({ title, content: fact(`A note about ${title}.`) })
      await settle()
    }
    expect(await slugsStartingWith('olmuhle-sud')).toEqual(['olmuhle-sud'])
  })
})
