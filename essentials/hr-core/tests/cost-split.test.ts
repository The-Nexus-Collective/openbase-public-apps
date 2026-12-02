import { describe, expect, it } from 'vitest'
import type { Ctx } from '../server/model'
import { syncShareLists } from '../server/people'
import { shareList } from '../shared/hr'
import { as, day, hire, hr, settle, unique } from './helpers'

type Entry = { id: string; validFrom: string; costCenter: string | null; costShares?: string[] | null }

const member = as('member')

const entryOf = async (client: typeof hr, employment: string, validFrom: string) => ((await client.collection('orgAssignments').list({ where: { employment, validFrom }, limit: 1 })) as unknown as Entry[])[0] ?? null

/** A legal entity with two cost centres of its own and one person in it. */
async function setUp() {
  const lab = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kosten GmbH') })
  const [x, y] = [unique('CX').replace(' ', '-'), unique('CY').replace(' ', '-')]
  for (const code of [x, y]) await hr.action('saveCostCenter', { code, name: code, legalEntity: lab.id })
  const made = await hire({ firstName: 'Kim', lastName: unique('Teilung'), startDate: day(-30), legalEntity: lab.id })
  return { x, y, made }
}

describe('cost centre split for other apps', () => {
  it('[S204] an org entry shares its whole cost centre split (org-assignment@1 costShares), largest first, with the readers of the entry and no one else', async () => {
    expect(shareList([{ code: 'A', share: 40 }, { code: 'B', share: 60 }])).toEqual(['B=60', 'A=40'])
    expect(shareList([])).toBeNull()
    const { x, y, made } = await setUp()
    await hr.action('assign', { employment: made.id, validFrom: day(0), costShares: { [x]: 40, [y]: 60 } })
    await settle()
    expect(await entryOf(hr, made.id, day(0))).toMatchObject({ costCenter: y, costShares: [`${y}=60`, `${x}=40`] })
    // The same readers as the entry: a member who is not HR, the person or their manager reads neither.
    expect(await entryOf(member, made.id, day(0))).toBeNull()
    // A later change carries the split over; one cost centre alone ends it.
    await hr.action('assign', { employment: made.id, validFrom: day(1), jobTitle: 'Analyst' })
    expect((await entryOf(hr, made.id, day(1)))?.costShares).toEqual([`${y}=60`, `${x}=40`])
    await hr.action('assign', { employment: made.id, validFrom: day(0), costCenter: x })
    await settle()
    expect((await entryOf(hr, made.id, day(0)))?.costShares ?? null).toBeNull()
  })

  it('[S205] a planned entry with a split can still be cancelled, and a split from before the shared copy gets it in the nightly run', async () => {
    const { x, y, made } = await setUp()
    await hr.action('assign', { employment: made.id, validFrom: day(20), costShares: { [x]: 50, [y]: 50 } })
    const planned = await entryOf(hr, made.id, day(20))
    expect(planned?.costShares).toEqual([`${x}=50`, `${y}=50`])
    await hr.action('removeAssignment', { entry: planned!.id })
    expect(await entryOf(hr, made.id, day(20))).toBeNull()
    expect(await hr.collection('costShares').list({ where: { assignment: planned!.id } })).toEqual([])

    // An entry split before the copy existed: the nightly run writes it, and leaves an entry already right alone.
    const rows: Record<string, Record<string, unknown>[]> = {
      costShares: [
        { id: 's1', assignment: 'old', code: 'A', share: 30 },
        { id: 's2', assignment: 'old', code: 'B', share: 70 },
        { id: 's3', assignment: 'new', code: 'A', share: 100 },
      ],
      orgAssignments: [
        { id: 'old', version: 3, costShares: null },
        { id: 'new', version: 1, costShares: ['A=100'] },
      ],
    }
    const updates: unknown[] = []
    const ctx = {
      db: {
        collection: (name: string) => ({
          list: async () => rows[name] ?? [],
          get: async (id: string) => rows[name]?.find((r) => r.id === id) ?? null,
          update: async (id: string, patch: Record<string, unknown>, opts: unknown) => updates.push([name, id, patch, opts]),
        }),
      },
    } as unknown as Ctx
    await syncShareLists(ctx)
    expect(updates).toEqual([['orgAssignments', 'old', { costShares: ['B=70', 'A=30'] }, { expectedVersion: 3 }]])
  })
})
