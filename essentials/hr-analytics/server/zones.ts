import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { localDay, zonesFrom, type Zones } from '../shared/day'
import type { Ctx } from './read'

type Item = { ref: string; format: string } & Record<string, unknown>
// legal-entity@1 `timeZone` and `isDefault` are newer than openbase.contracts.d.ts, so these reads are untyped.
type Reader = { list(format: string, query: { limit?: number; cursor?: string }): Promise<{ items: Item[]; next?: string | null }> }

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** Every record of a format the caller may read, in pages of 100; a holder that refuses, or none at all, gives what came so far. */
async function readAll(reader: Reader, format: string): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  for (let page = 0; page < 50; page++) {
    let res: { items: Item[]; next?: string | null }
    try {
      res = await reader.list(format, { limit: 100, ...(cursor ? { cursor } : {}) })
    } catch {
      break
    }
    out.push(...res.items.filter((i) => i.format === format))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

async function readZones(reader: Reader): Promise<Zones> {
  const [entities, locations] = await Promise.all([readAll(reader, 'legal-entity@1'), readAll(reader, 'location@1')])
  return zonesFrom(
    entities.map((e) => ({ ref: e.ref, timeZone: text(e.timeZone), isDefault: e.isDefault === true })),
    new Map(locations.map((l) => [l.ref, text(l.timeZone)])),
  )
}

// Keyed by ctx, so one call reads HR Core's zones once.
const cache = new WeakMap<object, Promise<Zones>>()

/** The zones HR Core names, legal entities that were dissolved included. */
export function zonesOf(ctx: Ctx): Promise<Zones> {
  let hit = cache.get(ctx)
  if (!hit) {
    hit = readZones(ctx.formats as unknown as Reader)
    cache.set(ctx, hit)
  }
  return hit
}

/** Today for the company: the default of every report's day, timeframe and birthdays window. */
export async function companyToday(ctx: Ctx): Promise<string> {
  return localDay((await zonesOf(ctx)).company)
}

export const dayZones = defineAction(
  app,
  {
    title: 'Day zones',
    description: 'The time zone the company’s days count in, as HR Core names it (its default legal entity’s), so screens show the same today as the reports.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => ({ company: (await zonesOf(ctx)).company }),
)
