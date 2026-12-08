import { describe, expect, it } from 'vitest'
import { duplicatePage } from '../server/look'
import type { Ctx, PageState } from '../server/engine'

describe('copies at the edges', () => {
  it('[S96] copies nothing when there are too many pages inside', async () => {
    const written: string[] = []
    const pages = {
      list: async ({ where }: { where: { parent: string } }) => (where.parent === 'recipes' ? Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, title: `Recipe ${i}`, status: 'active', parent: 'recipes', position: i })) : []),
      insert: async () => written.push('insert'),
      update: async () => written.push('update'),
    }
    const ctx = { db: { collection: () => pages } } as unknown as Ctx
    const page = { id: 'recipes', title: 'Recipes', status: 'active', kind: null, parent: 'bakery' } as unknown as PageState
    await expect(duplicatePage(ctx, page, { title: 'Recipes (copy)', children: true, database: async () => null })).rejects.toMatchObject({ status: 409 })
    expect(written).toEqual([])
  })
})
