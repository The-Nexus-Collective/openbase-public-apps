import { describe, expect, it } from 'vitest'
import { pathOf, type Ctx } from '../server/engine'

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
