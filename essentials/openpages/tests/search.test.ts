import { describe, expect, it } from 'vitest'
import { excerptOf } from '../server/search'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; title: string }
type Hits = { hits: { page: string; title: string; excerpt?: string; path: string[] }[] }
type Read = { id: string; kind: string; parent: string | null; path: { id: string; title: string }[]; children: { id: string; title: string }[] }

const employee = as('employee')
const colleague = as('colleague')

async function write(by: typeof employee, parent: string, title: string, body: string): Promise<Made> {
  const page = await by.action<Made>('createPage', { parent, title })
  await by.action('editPage', { id: page.id, body })
  return page
}

const titles = (res: Hits) => res.hits.map((h) => h.title)

describe('search', () => {
  it('[S79] finds pages by what they say, with the passage and where they sit, inside one page when asked, and leaves deleted pages out', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const company = (await client.collection('pages').get(entered.company!))!.title
    const [[parking, night], , old] = await Promise.all([
      (async () => {
        const parking = await write(employee, entered.company!, 'Visitor Parking', '## Where\n\nGuests park in the north lot next to the loading dock.')
        return [parking, await write(employee, parking.id, 'Night Shift Parking', '## After ten\n\nGuests park at the gate when the north lot is closed.')] as const
      })(),
      write(employee, entered.company!, 'Tray Return', '## Guests\n\nGuests park their trays on the left.'),
      write(employee, entered.company!, 'Old Parking Rules', '## Before\n\nGuests park on the street.'),
    ])
    await employee.action('archivePage', { id: old.id })

    const all = await colleague.action<Hits>('search', { query: 'guests park' })
    expect(titles(all)).toEqual(expect.arrayContaining(['Visitor Parking', 'Night Shift Parking', 'Tray Return']))
    expect(titles(all)).not.toContain('Old Parking Rules')
    const hit = all.hits.find((h) => h.title === 'Night Shift Parking')!
    expect(hit).toMatchObject({ page: night.id, path: [company, 'Visitor Parking'] })
    expect(hit.excerpt).toContain('gate')
    expect(hit.excerpt).not.toContain('<!--')

    const inside = await colleague.action<Hits>('search', { query: 'guests park', within: parking.id })
    expect(titles(inside).sort()).toEqual(['Night Shift Parking', 'Visitor Parking'])
    expect((await colleague.action<Hits>('search', { query: 'guests park', limit: 1 })).hits).toHaveLength(1)

    const read = await colleague.action<Read>('readPage', { page: night.id })
    expect(read).toMatchObject({ kind: 'page', parent: parking.id, path: [{ id: entered.company, title: company }, { id: parking.id, title: 'Visitor Parking' }], children: [] })
    expect((await colleague.action<Read>('readPage', { page: parking.id })).children).toEqual([{ id: night.id, title: 'Night Shift Parking' }])
    await expect(colleague.action('search', { query: '   ' })).rejects.toMatchObject({ status: 422 })
  })

  it('[S80] finds nothing the person may not read, and names no place above a shared page they may not read', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const [salary, shared] = await Promise.all([
      write(employee, entered.own, 'Salary Notes', '## Raise\n\nGuests park nothing here; my raise is due in May.'),
      write(employee, entered.own, 'Trip Plan', '## Hotel\n\nGuests park at the hotel garage in Lyon.'),
    ])
    await employee.action('sharePage', { id: shared.id, viewers: [people.colleague.id] })

    expect(titles(await employee.action<Hits>('search', { query: 'raise due' }))).toContain('Salary Notes')
    for (const seen of await Promise.all(['raise due', 'guests park', 'Salary Notes'].map(async (query) => (await colleague.action<Hits>('search', { query, limit: 20 })).hits))) {
      expect(seen.map((h) => h.page)).not.toContain(salary.id)
    }
    const found = (await colleague.action<Hits>('search', { query: 'hotel garage', limit: 20 })).hits.find((h) => h.page === shared.id)
    expect(found).toMatchObject({ title: 'Trip Plan', path: [] })
    expect((await colleague.action<Read>('readPage', { page: shared.id })).path).toEqual([])
    await expect(colleague.action('search', { query: 'raise', within: entered.own })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('search', { query: 'raise', within: salary.id })).rejects.toMatchObject({ status: 404 })
  })

  it('[S79] shows no part of a source marker or heading mark in a passage, also where the passage cuts one in half', () => {
    const id = '11111111-2222-3333-4444-555555555555'
    expect(excerptOf(`## Ferret Ferret harbour opens at nine pm <!-- contrib:${id} …`)).toBe('Ferret Ferret harbour opens at nine pm')
    expect(excerptOf(`${id} --> More about the harbour <!-- contrib:${id} --> and the gate`)).toBe('More about the harbour and the gate')
    expect(excerptOf('C# and F# ## Next')).toBe('C# and F# Next')
  })
})
