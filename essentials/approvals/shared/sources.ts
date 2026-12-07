import { zonesFrom, type Zones } from './day'
import type { ContractSource } from './rules'

/**
 * Approvers named by contract records (ADR 0009, decision 4): the `manager`
 * of the subject's `employment@1`, and the leads of that employment's
 * `team@1` (ADR 0007). Person fields that hold an `employee@1` ref are read
 * through that employee's `account`. The reader is `ctx.formats` on the
 * server; without a holder it finds nothing, and the sources name nobody.
 */

export type ContractItem = { ref: string; format: string; state: string | null } & Record<string, unknown>

export type ContractReader = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: ContractItem[]; next?: string | null }>
}

export const ASKED_CONTRACTS = ['employee@1', 'employment@1', 'team@1', 'legal-entity@1', 'location@1'] as const

const TEAM_FIELD: Record<Exclude<ContractSource, 'manager'>, string> = { teamLead: 'lead', teamCoLead: 'coLead', teamDeputyLead: 'deputyLead' }

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    // A holder that refuses this read names nobody, so the step escalates, and no time zone, so the next one counts.
    return empty
  }
}

/** The employments a request is about: those it names, or the subject's that have not ended. */
export async function employmentsOf(reader: ContractReader, subject: string, records: string[]): Promise<ContractItem[]> {
  const named = (await Promise.all(records.map((r) => quietly(() => reader.get(r), null)))).filter((i): i is ContractItem => i?.format === 'employment@1')
  if (named.length) return named
  const people = (await quietly(() => reader.list('employee@1', { where: { account: subject }, limit: 5 }), { items: [] })).items
  const out: ContractItem[] = []
  for (const p of people) {
    const found = (await quietly(() => reader.list('employment@1', { where: { employee: p.ref }, limit: 20 }), { items: [] })).items
    out.push(...found.filter((e) => e.state !== 'left'))
  }
  return out
}

async function accountOf(reader: ContractReader, employeeRef: string, cache: Map<string, string | null>): Promise<string | null> {
  if (cache.has(employeeRef)) return cache.get(employeeRef) ?? null
  const e = await quietly(() => reader.get(employeeRef), null)
  const account = e?.format === 'employee@1' ? text(e.account) : null
  cache.set(employeeRef, account)
  return account
}

/** The people one contract source names for the subject, as Openbase accounts. */
export async function contractApprovers(reader: ContractReader, source: ContractSource, subject: string, records: string[]): Promise<string[]> {
  const employments = await employmentsOf(reader, subject, records)
  const cache = new Map<string, string | null>()
  const refs: string[] = []
  if (source === 'manager') {
    for (const e of employments) {
      const m = text(e.manager)
      if (m) refs.push(m)
    }
  } else {
    for (const e of employments) {
      const teamRef = text(e.team)
      const team = teamRef ? await quietly(() => reader.get(teamRef), null) : null
      const lead = team?.format === 'team@1' ? text(team[TEAM_FIELD[source]]) : null
      if (lead) refs.push(lead)
    }
  }
  const people: string[] = []
  for (const ref of refs) {
    const account = await accountOf(reader, ref, cache)
    if (account && !people.includes(account)) people.push(account)
  }
  return people
}

/** Every record of a format the reader may read, in pages of 100; a refusal ends the reading with what came so far. */
async function readAll(reader: ContractReader, format: string): Promise<ContractItem[]> {
  const out: ContractItem[] = []
  let cursor: string | undefined
  for (let page = 0; page < 50; page++) {
    const res = await quietly(() => reader.list(format, { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => i.format === format))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

/** The zones HR Core names: legal entities (dissolved ones too: their people still have days) and locations. */
export async function readZones(reader: ContractReader): Promise<Zones> {
  const [entities, locations] = await Promise.all([readAll(reader, 'legal-entity@1'), readAll(reader, 'location@1')])
  return zonesFrom(
    entities.map((e) => ({ ref: e.ref, timeZone: text(e.timeZone), isDefault: e.isDefault === true })),
    new Map(locations.map((l) => [l.ref, text(l.timeZone)])),
  )
}

/**
 * The zone of a person's days: that of the employment `records` name, else
 * of their running one (an active one before one that has not started);
 * the company's when HR Core knows no employment of them.
 */
export async function zoneOfPerson(reader: ContractReader, zones: Zones, person: string, records: string[] = []): Promise<string> {
  const found = await employmentsOf(reader, person, records)
  const e = found.find((x) => x.state === 'active') ?? found[0]
  return e ? zones.ofEmployment({ location: text(e.location), legalEntity: text(e.legalEntity) }) : zones.company
}
