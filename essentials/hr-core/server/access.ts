import { OpenBaseError, f } from '@openbase/app-sdk'
import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays } from '../shared/dates'
import { invalid, listAll, requireAnyHr, requireHr, hrOfPerson, type Ctx, type Rec } from './model'
import { zonesOf } from './zones'

/**
 * The end of a person's Openbase access (ADR 0063, Q19): the start of the day
 * after the last day of their last employment, plus a delay HR sets (0 to 30
 * days, default 0). HR Core works it out and hands it to the OS whenever HR
 * records, changes or takes back an exit, hires again, or changes the delay;
 * the OS keeps the date and ends access on time, even when HR Core is down.
 * An end the OS holds for a second person waits for another HR person.
 */

export const MAX_END_DELAY = 30

/** The instant a calendar day starts in a time zone. */
export function startOfDayIn(date: string, timeZone: string): string {
  const guess = new Date(`${date}T00:00:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'))
  return new Date(guess.getTime() - (shown - guess.getTime())).toISOString()
}

/** The last day of the person's last employment when every one of them ends; null while one runs on. */
export function lastDayOf(employments: readonly Pick<Rec<'employments'>, 'exitDate' | 'contractEndDate'>[]): string | null {
  if (!employments.length) return null
  let last = ''
  for (const e of employments) {
    const end = e.exitDate ?? e.contractEndDate ?? null
    if (!end) return null
    if (end > last) last = end
  }
  return last
}

export async function endDelay(ctx: Ctx): Promise<number> {
  const [s] = await ctx.db.collection('accessSettings').list({ limit: 1 })
  return s?.endDelayDays ?? 0
}

/** When the person's access should end, or null: the start of the day after, where their last employment counts its days. */
export async function accessEndOf(ctx: Ctx, employee: string, delay?: number): Promise<string | null> {
  const employments = await listAll(ctx, 'employments', { employee })
  const last = lastDayOf(employments)
  if (!last) return null
  const ending = employments.find((e) => (e.exitDate ?? e.contractEndDate) === last) ?? employments[0]!
  const zone = (await zonesOf(ctx)).ofEmployment(ending)
  return startOfDayIn(addDays(last, 1 + (delay ?? (await endDelay(ctx)))), zone)
}

function notChosen(err: unknown): boolean {
  return err instanceof OpenBaseError && err.code === 'forbidden' && /not chosen|has not chosen/.test(err.message)
}

/**
 * Hands the OS the end of a person's access, moves it, or withdraws it.
 * Never fails the HR change that led here: when no admin lets HR Core manage
 * members, or the OS refuses (e.g. the person is HR themself), the person
 * simply keeps no end and HR sees none.
 */
export async function syncAccessEnd(ctx: Ctx, employee: string, options: { handoverTo?: string | null; delay?: number; person?: Rec<'employees'> } = {}): Promise<Rec<'employees'> | null> {
  const person = options.person ?? (await ctx.db.collection('employees').get(employee))
  if (!person?.account) return person
  const at = await accessEndOf(ctx, employee, options.delay)
  try {
    if (at) {
      if (at === person.accessEndsAt && person.accessEndStatus && options.handoverTo === undefined) return person
      const status = await ctx.members.end({ member: person.account, at, ...(options.handoverTo ? { handover: { to: options.handoverTo } } : {}) })
      const state = status.status === 'held' ? 'held' : status.status === 'ended' ? 'ended' : 'ending'
      return ctx.db.collection('employees').update(employee, { accessEndsAt: at, accessEndStatus: state })
    }
    if (person.accessEndsAt && person.accessEndStatus !== 'ended') {
      await ctx.members.keep({ member: person.account })
      return ctx.db.collection('employees').update(employee, { accessEndsAt: null, accessEndStatus: null })
    }
  } catch (err) {
    if (!notChosen(err) && !(err instanceof OpenBaseError)) throw err
  }
  return person
}

/** The account of the line manager of the person's running or last employment, for "hand over to the line manager". */
export async function managerAccountOf(ctx: Ctx, employment: Rec<'employments'>): Promise<string | null> {
  if (!employment.manager) return null
  const manager = await ctx.db.collection('employees').get(employment.manager)
  return manager?.account ?? null
}

export const saveAccessSettings = defineAction(
  app,
  {
    title: 'Set when access ends',
    description: `Sets how many days after the last working day a person’s Openbase access ends: 0 (the day after, default) to ${MAX_END_DELAY}. Moves the ends already handed to the workspace. Only HR of the whole company.`,
    effect: 'write',
    api: true,
    input: { endDelayDays: f.number({ required: true, min: 0, max: MAX_END_DELAY, integer: true, label: 'Days after the last working day' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const [have] = await ctx.db.collection('accessSettings').list({ limit: 1 })
    const saved = have ? await ctx.db.collection('accessSettings').update(have.id, { endDelayDays: input.endDelayDays }) : await ctx.db.collection('accessSettings').insert({ endDelayDays: input.endDelayDays })
    for (const p of await listAll(ctx, 'employees', { accessEndStatus: { in: ['ending', 'held'] } })) await syncAccessEnd(ctx, p.id, { delay: input.endDelayDays })
    return saved
  },
)

export const confirmAccessEnds = defineAction(
  app,
  {
    title: 'Confirm ends of access',
    description:
      'Confirms ends of access the workspace holds for a second person (many at once, or an admin’s). A second HR person confirms, never the one who handed the end over; when nobody else may, that person can after 24 hours. Returns what became of each.',
    effect: 'write',
    api: true,
    input: { employees: f.refs('employees', { required: true, label: 'People' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const people: Rec<'employees'>[] = []
    for (const id of [...new Set(input.employees)].slice(0, 50)) {
      const p = await ctx.db.collection('employees').get(id)
      if (!p) throw invalid('Some people are unknown', [`${id}: no such person`])
      if (!(await hrOfPerson(ctx, scope, p.id, 'exits'))) throw new OpenBaseError(403, 'forbidden', 'Only HR with the exits right confirms the end of someone’s access')
      if (p.account) people.push(p)
    }
    if (!people.length) return { results: [] }
    const answers = await ctx.members.confirm(people.map((p) => p.account!))
    const results: { employee: string; status: string }[] = []
    for (const p of people) {
      const a = answers.find((x) => x.member === p.account)
      if (a?.status === 'confirmed' || a?.status === 'self_confirmed') await ctx.db.collection('employees').update(p.id, { accessEndStatus: 'ending' })
      results.push({ employee: p.id, status: a?.status ?? 'not_held' })
    }
    return { results }
  },
)

/** Every end of a membership, also an admin's removal: the person shows access ended. */
export const accountEnded = defineTrigger(
  app,
  { on: { members: 'ended' }, as: 'app', description: 'Shows on the person that their Openbase access has ended' },
  async (event, ctx) => {
    if (event.kind !== 'members' || event.event !== 'ended') return
    const [person] = await ctx.db.collection('employees').list({ where: { account: event.member }, limit: 1 })
    if (person) await ctx.db.collection('employees').update(person.id, { accessEndStatus: 'ended', accessEndsAt: person.accessEndsAt ?? event.at })
  },
)

/** A restored membership: the person's access runs again until HR Core hands over a new end. */
export const accountRestored = defineTrigger(
  app,
  { on: { members: 'restored' }, as: 'app', description: 'Shows on the person that their Openbase access is back' },
  async (event, ctx) => {
    if (event.kind !== 'members' || event.event !== 'restored') return
    const [person] = await ctx.db.collection('employees').list({ where: { account: event.member }, limit: 1 })
    if (person) await ctx.db.collection('employees').update(person.id, { accessEndsAt: null, accessEndStatus: null })
  },
)
