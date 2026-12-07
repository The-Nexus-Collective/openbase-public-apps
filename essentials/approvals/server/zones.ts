import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { localDay, type Zones } from '../shared/day'
import { readZones, zoneOfPerson } from '../shared/sources'
import { isPerson, unique, type Ctx, type Request } from './model'
import { reader } from './people'

// Keyed by ctx, so one action or one trigger run reads HR Core once.
const zones = new WeakMap<object, Promise<Zones>>()
const people = new WeakMap<object, Map<string, Promise<string>>>()

export function zonesOf(ctx: Ctx): Promise<Zones> {
  let hit = zones.get(ctx)
  if (!hit) {
    hit = readZones(reader(ctx))
    zones.set(ctx, hit)
  }
  return hit
}

/** The zone of a person's days (`records` names the employment when the person has several). */
export function zoneOf(ctx: Ctx, person: string, records: string[] = []): Promise<string> {
  let known = people.get(ctx)
  if (!known) {
    known = new Map()
    people.set(ctx, known)
  }
  const key = [person, ...records].join(' ')
  let hit = known.get(key)
  if (!hit) {
    hit = zonesOf(ctx).then((z) => zoneOfPerson(reader(ctx), z, person, records))
    known.set(key, hit)
  }
  return hit
}

/** Today for a person: the approver of a delegation, the people a step asks. */
export async function todayOf(ctx: Ctx, person: string): Promise<string> {
  return localDay(await zoneOf(ctx, person))
}

/** Today for a request: the day of the person it is about, as the employment it names counts it; the company's when HR Core knows no employment. */
export async function requestToday(ctx: Ctx, req: Pick<Request, 'subject' | 'records'>): Promise<string> {
  const records = Array.isArray(req.records) ? (req.records as unknown[]).filter((r): r is string => typeof r === 'string') : []
  return localDay(await zoneOf(ctx, req.subject, records))
}

export const dayZones = defineAction(
  app,
  {
    title: 'Day zones',
    description: 'The time zones days count in, as HR Core names them: the company’s, the caller’s own and those of the people asked for, so screens show the same day as the server.',
    effect: 'read',
    input: { people: f.people({ label: 'People', description: 'Whose zones, e.g. the approvers of the delegations shown; at most 200.' }) },
  },
  async (input, ctx) => {
    const { company } = await zonesOf(ctx)
    const mine = isPerson(ctx) ? await zoneOf(ctx, ctx.user.id) : company
    const wanted = unique(input.people ?? []).slice(0, 200)
    const zoned = await Promise.all(wanted.map(async (p) => [p, await zoneOf(ctx, p)] as const))
    return { company, mine, people: Object.fromEntries(zoned) }
  },
)
