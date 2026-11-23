import { describe, expect, it } from 'vitest'
import { scopeOf, type Ctx } from '../server/engine'

const ctx = { user: { id: 'person-1' }, db: { collection: () => ({ get: async () => null }) } } as unknown as Ctx

describe('the side a contribution is sorted onto', () => {
  it('[S90] keeps knowledge hidden from admins private, and refuses knowledge aimed at a page that is gone', async () => {
    expect(await scopeOf(ctx, { metadata: null })).toEqual({ kind: 'shared' })
    expect(await scopeOf(ctx, { metadata: { private: true } })).toEqual({ kind: 'private', person: 'person-1' })
    expect(await scopeOf(ctx, { metadata: null, adminVisible: false })).toEqual({ kind: 'private', person: 'person-1' })
    await expect(scopeOf(ctx, { metadata: { pageId: 'gone' }, adminVisible: true })).rejects.toMatchObject({ status: 409, issues: ['page_gone'] })
  })
})
