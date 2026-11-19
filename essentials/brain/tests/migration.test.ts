import { describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import type { Ctx } from '../server/engine'
import { sweep } from '../server/tree'

type Row = Record<string, unknown> & { id: string; slug: string; version: number; createdAt: string }
type Where = Record<string, unknown>

function workspace(seed: Partial<Row>[], onList?: (where?: Where) => void) {
  const pages = new Map<string, Row>()
  const revisions: Record<string, unknown>[] = []
  const add = (data: Partial<Row>): Row => {
    const row = { id: crypto.randomUUID(), version: 1, createdAt: '2026-05-04T08:00:00.000Z', slug: '', ...data } as Row
    pages.set(row.id, row)
    return row
  }
  const empty = (v: unknown) => v === null || v === undefined
  const matching = (where: Where = {}) => [...pages.values()].filter((r) => Object.entries(where).every(([k, v]) => (v === null ? empty(r[k]) : r[k] === v)))
  const collection = (name: string) =>
    name === 'pages'
      ? {
          list: async (q: { where?: Where; limit?: number } = {}) => {
            const rows = matching(q.where).slice(0, q.limit ?? 100).map((r) => ({ ...r }))
            onList?.(q.where)
            return rows
          },
          count: async (where?: Where) => matching(where).length,
          insert: async (data: Partial<Row>) => {
            if (matching({ slug: data.slug }).length) throw new OpenBaseError(409, 'conflict', 'A pages record with the same slug already exists', ['unique: slug'])
            return add(data)
          },
          update: async (id: string, patch: Partial<Row>, opts?: { expectedVersion?: number }) => {
            const row = pages.get(id)!
            if (opts?.expectedVersion !== undefined && opts.expectedVersion !== row.version) throw new OpenBaseError(409, 'conflict', 'The record changed meanwhile')
            return Object.assign(row, patch, { version: row.version + 1 })
          },
        }
      : { insert: async (data: Record<string, unknown>) => revisions.push(data) }
  for (const row of seed) add(row)
  return { ctx: { db: { collection }, user: { id: 'app' } } as unknown as Ctx, pages, revisions }
}

const legacy = (slug: string, status = 'active', createdAt = '2026-05-04T08:00:00.000Z') => ({ slug, title: slug, status, createdAt, membersEdit: true, adminManaged: true })

describe('pages from before spaces', () => {
  it('[S61] move into the space for new knowledge and lose the access of their own, whatever their state', async () => {
    const { ctx, pages, revisions } = workspace([legacy('canteen'), legacy('old-policy', 'archived'), legacy('company', 'active', '2026-01-02T10:00:00.000Z')])

    expect(await sweep(ctx)).toEqual({ moved: 3, left: 0 })
    const rows = [...pages.values()]
    const space = rows.find((r) => r.defaultSpace === true)
    expect(space).toMatchObject({ kind: 'space', title: 'Company', membersEdit: true, adminManaged: true })
    expect(space?.slug).toMatch(/^company-[0-9a-f]{8}$/)
    expect(space?.parent ?? null).toBeNull()
    expect(revisions).toHaveLength(1)

    const moved = rows.filter((r) => r !== space)
    expect(moved).toHaveLength(3)
    for (const r of moved) expect(r).toMatchObject({ parent: space?.id, kind: 'page', membersEdit: false, adminManaged: false })
    expect(moved.find((r) => r.slug === 'old-policy')?.status).toBe('archived')
    expect(moved.find((r) => r.slug === 'company')?.position).toBe(Date.parse('2026-01-02T10:00:00.000Z'))

    expect(await sweep(ctx)).toEqual({ moved: 0, left: 0 })
    expect([...pages.values()].filter((r) => r.defaultSpace === true)).toHaveLength(1)
  })

  it('leaves pages that already sit somewhere where they are', async () => {
    const { ctx, pages } = workspace([
      { slug: 'company', title: 'Company', kind: 'space', defaultSpace: true, membersEdit: true, adminManaged: true },
      { slug: 'handbook', title: 'Handbook', kind: 'page', parent: 'elsewhere', status: 'active' },
      legacy('loose'),
    ])

    expect(await sweep(ctx)).toEqual({ moved: 1, left: 0 })
    const rows = [...pages.values()]
    const spaces = rows.filter((r) => r.kind === 'space')
    expect(spaces).toHaveLength(1)
    expect(rows.find((r) => r.slug === 'handbook')?.parent).toBe('elsewhere')
    expect(rows.find((r) => r.slug === 'loose')?.parent).toBe(spaces[0]?.id)
  })

  it('leaves a page someone placed while the move ran where they put it', async () => {
    let placed = false
    const ws = workspace([{ slug: 'company', title: 'Company', kind: 'space', defaultSpace: true, membersEdit: true, adminManaged: true }, legacy('canteen'), legacy('garage')], (where) => {
      const garage = [...ws.pages.values()].find((r) => r.slug === 'garage')
      if (placed || !garage || !where || !('kind' in where)) return
      placed = true
      Object.assign(garage, { parent: 'restricted', kind: 'page', membersEdit: false, adminManaged: false, version: garage.version + 1 })
    })

    expect(await sweep(ws.ctx)).toEqual({ moved: 1, left: 0 })
    expect([...ws.pages.values()].find((r) => r.slug === 'garage')).toMatchObject({ parent: 'restricted', kind: 'page' })
  })
})
