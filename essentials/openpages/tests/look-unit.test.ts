import { describe, expect, it } from 'vitest'
import { duplicatePage } from '../server/look'
import { placeBefore } from '../server/tree'

type Row = { id: string; kind: 'page'; position: number }

function shelf(start: number) {
  const rows = new Map<string, Row>()
  const ctx = {
    db: {
      collection: () => ({
        update: async (id: string, patch: { position: number }) => {
          const row = { ...rows.get(id)!, ...patch }
          rows.set(id, row)
          return row
        },
      }),
    },
  }
  const add = (id: string, position: number) => rows.set(id, { id, kind: 'page', position })
  add('first', start)
  add('last', start + 3)
  const sorted = () => [...rows.values()].sort((a, b) => a.position - b.position)
  const move = async (id: string, before: string) => {
    const position = await placeBefore(ctx as never, sorted().filter((r) => r.id !== id) as never, before)
    rows.set(id, { ...rows.get(id)!, position })
  }
  return { add, sorted, move }
}

describe('order of pages in a place', () => {
  it('[S97] keeps the order of pages dragged between the same two pages again and again, spreading them out when there is no room left', async () => {
    const place = shelf(1_764_000_000_000)
    const items = Array.from({ length: 40 }, (_, i) => `item${i}`)
    items.forEach((id, i) => place.add(id, 1_764_000_001_000 + i * 1024))
    let before = 'last'
    for (const id of items) {
      await place.move(id, before)
      before = id
    }
    const shown = place.sorted()
    expect(shown.map((r) => r.id)).toEqual(['first', ...[...items].reverse(), 'last'])
    expect(new Set(shown.map((r) => r.position)).size).toBe(shown.length)
    expect(shown[0]!.position).toBe(1024)
  })
})

describe('copying a page with the pages inside it', () => {
  it('[S96] copies nothing when there are too many pages', async () => {
    const children = (parent: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${parent}-${i}`, kind: 'page', status: 'active', parent, position: i }))
    const tree: Record<string, unknown[]> = { big: children('big', 30), 'big-0': children('big-0', 20) }
    const ctx = { db: { collection: () => ({ list: async ({ where }: { where: { parent: string } }) => tree[where.parent] ?? [] }) } }
    const big = { id: 'big', kind: 'page', status: 'active', parent: 'place' }
    await expect(duplicatePage(ctx as never, big as never, { title: 'Recipes (copy)', children: true, database: async () => null })).rejects.toMatchObject({ status: 409, issues: ['too_many_pages'] })
  })
})
