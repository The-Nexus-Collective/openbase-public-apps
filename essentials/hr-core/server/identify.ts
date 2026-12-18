import { f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import { normalizeName } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { forbidden, hasRight, hrOf, hrScope, invalid, listAll, listIn, type Ctx, type HrScope, type Rec } from './model'

/** A person as a row of a file names them. */
export type Named = { key: string; personnelNumber?: string; workEmail?: string; firstName?: string; lastName?: string; name?: string; dateOfBirth?: string; legalEntity?: string }
export type Identified = { key: string; found: 'one' | 'none' | 'several' | 'unknownEntity'; employment?: string }

const MAX = 100

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The forms a file writes a person's name in, compared: "First Last", "Last, First", "Last First", and with the name they go by. */
function formsOf(p: Pick<Rec<'employees'>, 'firstName' | 'lastName' | 'displayName'>): Set<string> {
  const first = clean(p.firstName)
  const last = clean(p.lastName)
  const called = clean(p.displayName)
  if (!first || !last) return new Set()
  return new Set([`${first} ${last}`, `${last} ${first}`, ...(called ? [called, `${called} ${last}`] : [])].map(normalizeName).filter(Boolean))
}

/**
 * The name a row gives, compared: both names, or the one cell with both. Case, spaces, punctuation and accents do not
 * count (`MÜLLER, anna` is `Anna Müller`); the date of birth beside it must be equal, so two spellings of one name
 * meet only on the same day of birth. A row with one name only names nobody.
 */
function askedName(n: Named): string {
  const first = clean(n.firstName)
  const last = clean(n.lastName)
  if (first || last) return first && last ? normalizeName(`${first} ${last}`) : ''
  return /\S\s*[\s,]\s*\S/.test(clean(n.name)) ? normalizeName(clean(n.name)) : ''
}

/** Whether a person is the one a row names by first and last name (or both in `name`), compared as `askedName` says. */
export function sameName(p: Pick<Rec<'employees'>, 'firstName' | 'lastName' | 'displayName'>, n: Omit<Named, 'key'>): boolean {
  const asked = askedName({ key: '', ...n })
  return Boolean(asked) && formsOf(p).has(asked)
}

const today = () => new Date().toISOString().slice(0, 10)

/**
 * The one employment a person means among `jobs` (already narrowed to the row's legal entity): the one running, or
 * the only one. Several running, or several ended and none running, are several: never the first of them.
 */
function oneOf(key: string, jobs: readonly Rec<'employments'>[]): Identified {
  const now = today()
  const running = jobs.filter((e) => !e.exitDate || e.exitDate >= now)
  const pool = running.length ? running : jobs
  if (pool.length > 1) return { key, found: 'several' }
  return pool[0] ? { key, found: 'one', employment: pool[0].id } : { key, found: 'none' }
}

/** The legal entity a cell names: its name (case and accents aside), or its country code when one legal entity alone is in that country. */
function entityNamed(entities: readonly Rec<'legalEntities'>[], cell: string): string | null {
  const n = normalizeName(cell)
  const named = entities.filter((e) => normalizeName(e.name) === n)
  if (named.length === 1) return named[0]!.id
  const country = /^[A-Za-z]{2}$/.test(cell.trim()) ? entities.filter((e) => e.country?.toUpperCase() === cell.trim().toUpperCase()) : []
  return country.length === 1 ? country[0]!.id : null
}

/**
 * Finds the employments the rows of a file mean (decided by Till, 2026-12-18): by personnel number, work email, or
 * first and last name with the date of birth, each within the row's legal entity when it names one (personnel numbers
 * are unique only within a legal entity). Several matches are several, never the first. Reads as the caller, so only
 * employments they may read are found; by date of birth only people they are HR of with the personal-details right.
 * A few reads for up to 100 people, never one per person. Never logs or answers a name or a date.
 */
export async function identify(ctx: Ctx, people: readonly Named[], scope?: HrScope): Promise<{ items: Identified[]; birthDates: boolean }> {
  const s = scope ?? (await hrScope(ctx))
  const numbers = [...new Set(people.map((p) => clean(p.personnelNumber)).filter(Boolean))]
  const emails = [...new Set(people.map((p) => clean(p.workEmail).toLowerCase()).filter(Boolean))]
  const birthDates = hasRight(s, 'personalDetails')
  const named = birthDates ? people.filter((p) => !clean(p.personnelNumber) && !clean(p.workEmail) && clean(p.dateOfBirth) && askedName(p)) : []
  const dates = [...new Set(named.map((p) => clean(p.dateOfBirth)))]

  const [byNumber, mailed, details, entities] = await Promise.all([
    listIn(ctx, 'employments', 'personnelNumber', numbers),
    listIn(ctx, 'employees', 'workEmail', emails),
    listIn(ctx, 'personalDetails', 'dateOfBirth', dates),
    people.some((p) => clean(p.legalEntity)) ? listAll(ctx, 'legalEntities') : Promise.resolve([] as Rec<'legalEntities'>[]),
  ])
  const bornIds = [...new Set(details.map((d) => d.employee))]
  const [born, jobs] = await Promise.all([listIn(ctx, 'employees', 'id', bornIds), listIn(ctx, 'employments', 'employee', [...new Set([...mailed.map((p) => p.id), ...bornIds])])])
  const jobsOf = new Map<string, Rec<'employments'>[]>()
  for (const e of jobs) jobsOf.set(e.employee, [...(jobsOf.get(e.employee) ?? []), e])
  const byEmail = new Map(mailed.map((p) => [clean(p.workEmail).toLowerCase(), p.id]))
  const forms = new Map(born.map((p) => [p.id, formsOf(p)]))
  // A person counts by date of birth only where the caller is HR with the personal-details right for one of their employments.
  const readable = details.filter((d) => d.dateOfBirth && (jobsOf.get(d.employee) ?? []).some((e) => hrOf(s, e, 'personalDetails')))

  const items = people.map((p): Identified => {
    const entityCell = clean(p.legalEntity)
    const entity = entityCell ? entityNamed(entities, entityCell) : null
    if (entityCell && !entity) return { key: p.key, found: 'unknownEntity' }
    const within = (jobs: readonly Rec<'employments'>[]) => (entity ? jobs.filter((e) => e.legalEntity === entity) : jobs)
    const number = clean(p.personnelNumber)
    // A personnel number is unique within a legal entity only: without the entity it must be the only one in the workspace.
    if (number) {
      const hits = within(byNumber.filter((e) => e.personnelNumber === number))
      return hits.length > 1 ? { key: p.key, found: 'several' } : oneOf(p.key, hits)
    }
    const email = clean(p.workEmail).toLowerCase()
    if (email) {
      const person = byEmail.get(email)
      return person ? oneOf(p.key, within(jobsOf.get(person) ?? [])) : { key: p.key, found: 'none' }
    }
    const name = birthDates ? askedName(p) : ''
    const date = clean(p.dateOfBirth)
    if (!name || !date) return { key: p.key, found: 'none' }
    const hits = [...new Set(readable.filter((d) => d.dateOfBirth === date && forms.get(d.employee)?.has(name)).map((d) => d.employee))].filter((id) => within(jobsOf.get(id) ?? []).length)
    if (hits.length > 1) return { key: p.key, found: 'several' }
    return hits[0] ? oneOf(p.key, within(jobsOf.get(hits[0]) ?? [])) : { key: p.key, found: 'none' }
  })
  return { items, birthDates }
}

export const identifyEmployments = defineAction(
  app,
  {
    description:
      'For up to 100 people as a file names them, the employment each one means: by personnel number, work email, or first and last name with the date of birth, each within the legal entity a row names. Answers per item its key, found (one, none, several, unknownEntity) and the employment when exactly one matches, never the first of several; never a name or a date. Among people whoever may read the employment; by date of birth only HR with the personal-details right.',
    effect: 'read',
    input: { people: f.json<Named[]>({ required: true, label: 'People', description: 'Each with key and personnelNumber, workEmail, or firstName, lastName (or name) and dateOfBirth, and optionally legalEntity; at most 100.' }) },
  },
  async (input, ctx) => {
    const given = (Array.isArray(input.people) ? input.people : []).filter((p): p is Named => typeof p === 'object' && p !== null && typeof (p as Named).key === 'string')
    if (given.length > MAX) throw invalid(`At most ${MAX} people a call`, ['people'])
    if (ctx.user.app) throw forbidden('Only people find employments by how a file names them')
    if (!given.length) return { items: [], birthDates: false }
    const { items, birthDates } = await identify(ctx, given)
    return { items, birthDates }
  },
)
