import { describe, expect, it } from 'vitest'
import { excerptOf } from '../server/search'
import { as, contribute, fact, ingestAnswer, script, settle } from './helpers'

type Hits = { hits: { page: string; title: string; excerpt?: string; path: string[] }[] }
type Read = { id: string; shared: boolean }

const employee = as('employee')
const colleague = as('colleague')

async function writeAll(by: typeof employee, pages: [title: string, markdown: string][], own = false): Promise<string[]> {
  const contents = pages.map(([title, markdown]) => fact(`${title}: ${markdown}`))
  await script(pages.map(([title, markdown], i) => ingestAnswer(contents[i]!, [{ action: 'insert', targetPageSlug: null, newPageTitle: title, sectionHeading: 'Overview', markdown }])))
  await Promise.all(pages.map(([title], i) => contribute({ title, content: contents[i]!, private: own }, by)))
  await settle()
  return Promise.all(
    pages.map(async ([title]) => {
      const [page] = await by.collection('topics').list({ where: { title }, limit: 1 })
      if (!page) throw new Error(`no page ${title}`)
      return page.id
    }),
  )
}

const write = async (by: typeof employee, title: string, markdown: string, own = false): Promise<string> => (await writeAll(by, [[title, markdown]], own))[0]!

const titles = (res: Hits) => res.hits.map((h) => h.title)

describe('search', () => {
  let parking = ''
  let salary = ''

  it('[S79] finds pages by what they say, with the passage, inside one page when asked, and leaves deleted pages out', async () => {
    const [bays, night, , old] = await writeAll(employee, [
      ['Visitor Bays', 'Guests park in the north lot behind the bakery.'],
      ['Late Visitor Spots', 'Guests park at the gate when the north lot is closed.'],
      ['Tray Return', 'Guests park their trays on the left.'],
      ['Old Bay Rules', 'Guests park on the street.'],
    ])
    parking = bays!
    await employee.action('archivePage', { id: old })

    const all = await colleague.action<Hits>('search', { query: 'guests park' })
    expect(titles(all)).toEqual(expect.arrayContaining(['Visitor Bays', 'Late Visitor Spots', 'Tray Return']))
    expect(titles(all)).not.toContain('Old Bay Rules')
    const hit = all.hits.find((h) => h.title === 'Late Visitor Spots')!
    expect(hit).toMatchObject({ page: night, path: [] })
    expect(hit.excerpt).toContain('gate')
    expect(hit.excerpt).not.toContain('<!--')

    const inside = await colleague.action<Hits>('search', { query: 'guests park', within: parking })
    expect(titles(inside)).toEqual(['Visitor Bays'])
    expect((await colleague.action<Hits>('search', { query: 'guests park', limit: 1 })).hits).toHaveLength(1)
    expect(await colleague.action<Read>('readPage', { page: night })).toMatchObject({ id: night, shared: true })
    await expect(colleague.action('search', { query: '   ' })).rejects.toMatchObject({ status: 422 })
    await expect(colleague.action('search', { query: 'guests park', within: old })).rejects.toMatchObject({ status: 404 })
  })

  it('[S80] finds nothing of a private page of someone else, and refuses searching within it', async () => {
    salary = await write(employee, 'Salary Notes', 'Guests park nothing here; my raise is due in May.', true)

    expect(titles(await employee.action<Hits>('search', { query: 'raise due' }))).toContain('Salary Notes')
    expect(await employee.action<Read>('readPage', { page: salary })).toMatchObject({ shared: false })
    for (const query of ['raise due', 'guests park', 'Salary Notes']) {
      const seen = (await colleague.action<Hits>('search', { query, limit: 20 })).hits
      expect(seen.map((h) => h.page)).not.toContain(salary)
    }
    await expect(colleague.action('search', { query: 'raise', within: salary })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('readPage', { page: salary })).rejects.toMatchObject({ status: 404 })
  })

  it('[S79] shows no part of a source marker or heading mark in a passage, also where the passage cuts one in half', () => {
    const id = '11111111-2222-3333-4444-555555555555'
    expect(excerptOf(`## Ferret Ferret harbour opens at nine pm <!-- contrib:${id} …`)).toBe('Ferret Ferret harbour opens at nine pm')
    expect(excerptOf(`${id} --> More about the harbour <!-- contrib:${id} --> and the gate`)).toBe('More about the harbour and the gate')
    expect(excerptOf('C# and F# ## Next')).toBe('C# and F# Next')
  })
})
