import { describe, expect, it } from 'vitest'
import { pagesByIds, pathOf, type Ctx } from '../server/engine'

type Page = { id: string; title: string }

function fakeCtx(pages: Page[]) {
  const calls = { path: 0 }
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  const collection = {
    async path(id: string) {
      calls.path++
      await gate
      return pages.filter((p) => p.id !== id)
    },
  }
  const ctx = { db: { collection: () => collection } } as unknown as Ctx
  return { ctx, calls, release }
}

describe('reads OpenPages shares within one action', () => {
  it('asks once for the path of a page several helpers want at the same time, and gives each its own list', async () => {
    const { ctx, calls, release } = fakeCtx([{ id: 'root', title: 'Root' }, { id: 'mid', title: 'Mid' }])
    const waiting = [pathOf(ctx, 'leaf'), pathOf(ctx, 'leaf'), pathOf(ctx, 'other')]
    release()
    const [a, b, c] = await Promise.all(waiting)
    expect(calls.path).toBe(2)
    expect(a).toEqual(b)
    a!.reverse()
    expect(b!.map((p) => p.id)).toEqual(['root', 'mid'])
    expect(c!.map((p) => p.id)).toEqual(['root', 'mid'])
  })

  it('asks again once the earlier answer is in, so a later read sees later changes', async () => {
    const { ctx, calls, release } = fakeCtx([{ id: 'root', title: 'Root' }])
    release()
    await pathOf(ctx, 'leaf')
    await pathOf(ctx, 'leaf')
    expect(calls.path).toBe(2)
  })
})

describe('reading pages by id', () => {
  it('asks for at most 50 at a time, each page once, and answers in the order asked with null for a page that is gone', async () => {
    const asked: string[][] = []
    const collection = {
      async list({ where, limit }: { where: { id: { in: string[] } }; limit: number }) {
        asked.push(where.id.in)
        expect(limit).toBeGreaterThanOrEqual(where.id.in.length)
        return where.id.in.filter((id) => id !== 'p3').reverse().map((id) => ({ id, title: id }))
      },
    }
    const ctx = { db: { collection: () => collection } } as unknown as Ctx
    const ids = [...Array.from({ length: 60 }, (_, i) => `p${i}`), 'p0']
    const pages = await pagesByIds(ctx, ids)
    expect(asked.map((part) => part.length)).toEqual([50, 10])
    expect(pages.map((p) => p?.id ?? null)).toEqual(ids.map((id) => (id === 'p3' ? null : id)))
    asked.length = 0
    expect(await pagesByIds(ctx, [])).toEqual([])
    expect(asked).toEqual([])
  })
})
