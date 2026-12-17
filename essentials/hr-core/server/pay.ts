import { defineAction } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { addDays, inEffect } from '../shared/dates'
import { CURRENCY, placeEntry, sameDayRefusal } from '../shared/hr'
import { amountIssue, bandFor, changePercent, type PayForManagers, type PayRange, COMPONENT_KINDS, componentYearly, dueDayOf, MAX_PAYMENTS, MAX_PERCENT, MIN_PAYMENTS, MIN_PERCENT, monthlyBaseOf, PAY_INTERVALS, PAY_REASONS, percentOf, RECURRENCES, yearlyOf, type PayInterval, type PayReason } from '../shared/pay'
import { hrTeamsOf, conflict, covers, forbidden, grantOf, hrOf, hrScope, invalid, listAll, notFound, ownPlaces, patchAll, requireAnyHr, requireHrOf, trimmed, type Check, type Ctx, type HrScope, type Patch, type Rec, listIn } from './model'
import { noteTermChange } from './term-changes'
import { dayOf, daysOf } from './zones'

/** Who reads one employment's pay besides HR of the workspace: the person's account, the HR team members with the pay right and the managers its legal entity lets read it. */
export type PayReaders = { account: string | null; payHr: string[]; payManagers: string[] }

type Lookups = { account: (employee: string) => Promise<string | null>; managersOf: (employee: string) => Promise<string[]> }

/**
 * Accounts of the managers who read an employment's pay: none, the line
 * manager, or everyone above in the reporting line, as its legal entity says;
 * nobody once the employment has ended, as managers see only running ones.
 * Above the line manager the walk follows every running employment of each
 * manager, as the reporting line does (`managerChains`), not only the latest.
 */
export async function payManagersOf(e: Pick<Rec<'employments'>, 'manager' | 'state'>, setting: PayForManagers | null | undefined, look: Lookups): Promise<string[]> {
  if (!setting || setting === 'none' || e.state === 'left' || !e.manager) return []
  const out = new Set<string>()
  const seen = new Set<string>()
  const queue = [e.manager]
  while (queue.length && seen.size < MAX_CHAIN) {
    const next = queue.shift()!
    if (seen.has(next)) continue
    seen.add(next)
    const account = await look.account(next)
    if (account) out.add(account)
    if (setting === 'line') break
    queue.push(...(await look.managersOf(next)))
  }
  return [...out].sort()
}

/** How many managers a walk up the reporting line visits at most; reader lists stop at 200 as well. */
const MAX_CHAIN = 200

/** Lookups for the walk up the reporting line, read as the caller. */
function lookupsOf(ctx: Ctx): Lookups {
  return {
    account: async (employee) => (await ctx.db.collection('employees').get(employee))?.account ?? null,
    managersOf: async (employee) => (await listAll(ctx, 'employments', { employee })).filter((x) => x.state !== 'left' && x.manager).map((x) => x.manager!),
  }
}

/** Lookups as `lookupsOf`, each person read once per call: for many employments sharing managers. */
function cachedLookupsOf(ctx: Ctx): Lookups {
  const look = lookupsOf(ctx)
  const accounts = new Map<string, Promise<string | null>>()
  const above = new Map<string, Promise<string[]>>()
  return {
    account: (employee) => accounts.get(employee) ?? (accounts.set(employee, look.account(employee)), accounts.get(employee)!),
    managersOf: (employee) => above.get(employee) ?? (above.set(employee, look.managersOf(employee)), above.get(employee)!),
  }
}

/** The largest batch `payManagersFor` answers. */
const MAX_BATCH = 100

/**
 * employment@1 payManagers: for each employment the caller reads, the accounts of the managers who read its pay as
 * its legal entity says (payForManagers), as HR Core itself enforces it, so another app that shows pay documents
 * (Compensation's reward letters) gives them to exactly these people. Ids or refs in, the same strings out.
 */
export const payManagersFor = defineAction(
  app,
  {
    description:
      'For up to 100 employments the caller reads, the accounts of the managers who read each one’s pay: none, the line manager, or everyone above in the reporting line, as the legal entity’s setting says; nobody once the employment ended. For apps that show pay documents to the same people. Apps acting as themselves for employments HR lets them read; among people whoever may read the employment.',
    effect: 'read',
    api: true,
    input: { employments: f.json<string[]>({ required: true, label: 'Employments', description: 'employment@1 refs or ids, at most 100.' }) },
  },
  async (input, ctx) => {
    const given = (Array.isArray(input.employments) ? input.employments : []).filter((s): s is string => typeof s === 'string' && s.length > 0)
    if (given.length > MAX_BATCH) throw invalid(`At most ${MAX_BATCH} employments a call`, ['employments'])
    const idOf = new Map(given.map((g) => [g.split(':').pop() ?? g, g]))
    if (!idOf.size) return { items: [] }
    const rows = await ctx.db.collection('employments').list({ where: { id: { in: [...idOf.keys()] } }, limit: MAX_BATCH })
    const entityIds = [...new Set(rows.map((e) => e.legalEntity))]
    const entities = new Map((await ctx.db.collection('legalEntities').list({ where: { id: { in: entityIds } }, limit: MAX_BATCH })).map((x) => [x.id, x]))
    const look = cachedLookupsOf(ctx)
    const items: { employment: string; managers: string[] }[] = []
    for (const e of rows) items.push({ employment: idOf.get(e.id) ?? e.id, managers: await payManagersOf(e, entities.get(e.legalEntity)?.payForManagers, look) })
    return { items }
  },
)

/** Whether the caller reads this employment's pay as one of its managers. */
export async function managerSees(ctx: Ctx, e: Rec<'employments'>): Promise<boolean> {
  const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
  return (await payManagersOf(e, entity?.payForManagers, lookupsOf(ctx))).includes(ctx.user.id)
}

/** Writes the readers of one employment's pay onto its records, read as the app so the whole reporting line is seen. */
export async function refreshPayOf(ctx: Ctx, employment: string): Promise<void> {
  const e = await ctx.db.collection('employments').get(employment)
  if (!e) return
  await refreshPayReaders(ctx, new Map([[e.id, await readersOf(ctx, e)]]))
  // A base pay entry made elsewhere (an import, an approved proposal) moves the components given as a percent.
  await refreshPercentPay(ctx, e.id)
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * The apps HR lets read pay as themselves (`readerGrants.payApps`), sorted,
 * and the grant at the version they were read: they are written onto pay
 * only in atomic calls that check it, so a list read before HR took an app
 * away is never written after (as for the apps that read people).
 */
export async function payGrant(ctx: Ctx): Promise<{ apps: string[]; check: Check | null }> {
  const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
  return grantOf(grant, 'payApps')
}

/** Writes the readers, and the apps HR lets read pay, onto every pay record of these employments where they changed. */
export async function refreshPayReaders(ctx: Ctx, readers: ReadonlyMap<string, PayReaders>, read?: { apps: string[]; check: Check | null }, only?: readonly string[]): Promise<void> {
  if (only && !only.length) return
  const grant = read ?? (await payGrant(ctx))
  const patches: Patch[] = []
  for (const name of ['payEntries', 'payComponents'] as const) {
    // `only`: the pay of these employments alone, whose readers may have changed.
    for (const r of only ? await listIn(ctx, name, 'employment', only) : await listAll(ctx, name)) {
      const want = r.employment ? readers.get(r.employment) : undefined
      if (!want) continue
      const patch: Partial<PayReaders> & { payApps?: string[] } = {}
      if ((r.account ?? null) !== want.account) patch.account = want.account
      if (!same([...(r.payHr ?? [])].sort(), want.payHr)) patch.payHr = want.payHr
      if (!same([...(r.payManagers ?? [])].sort(), want.payManagers)) patch.payManagers = want.payManagers
      if (!same([...(r.payApps ?? [])].sort(), grant.apps)) patch.payApps = grant.apps
      if (Object.keys(patch).length) patches.push({ collection: name, id: r.id, version: r.version, patch })
    }
  }
  await patchAll(ctx, patches, grant.check ? { check: grant.check, fields: ['payApps'] } : undefined, undefined, Boolean(only))
}

/**
 * Pay goes with the small record and with the person, also when HR who may
 * not read pay reduces or deletes them, so the app does it: the pay of a
 * reduced person's employments, and entries whose employment was deleted.
 * Otherwise a new or changed account of the person is written onto their pay.
 */
export async function followPerson(ctx: Ctx, employee: string, read?: Rec<'employees'>, employments?: readonly Rec<'employments'>[]): Promise<void> {
  const person = read ?? (await ctx.db.collection('employees').get(employee))
  if (!person) return
  const ids = (employments ?? (await listAll(ctx, 'employments', { employee }))).map((e) => e.id)
  if (!ids.length) return
  for (const name of ['payEntries', 'payComponents'] as const) {
    for (const r of await listAll(ctx, name, { employment: { in: ids.slice(0, 50) } })) {
      if (person.reducedOn) await ctx.db.collection(name).delete(r.id)
      else if ((r.account ?? null) !== (person.account ?? null)) await ctx.db.collection(name).update(r.id, { account: person.account ?? null })
    }
  }
}

export async function dropOrphanPay(ctx: Ctx): Promise<void> {
  for (const name of ['payEntries', 'payComponents'] as const) for (const r of await listAll(ctx, name, { employment: null })) await ctx.db.collection(name).delete(r.id)
}

/** HR team members with the pay right who cover an employment, e.g. the HR who read a proposal that changes its pay. */
export async function payHrOf(ctx: Ctx, e: Rec<'employments'>): Promise<string[]> {
  return (await readersOf(ctx, e)).payHr
}

/** The readers of an employment's pay as of now, for a record written before the next refresh. */
async function readersOf(ctx: Ctx, e: Rec<'employments'>): Promise<PayReaders> {
  const [person, teams, entity] = await Promise.all([ctx.db.collection('employees').get(e.employee), hrTeamsOf(ctx), ctx.db.collection('legalEntities').get(e.legalEntity)])
  const withPay = teams.filter((t) => t.pay)
  const places = await ownPlaces(ctx, withPay.filter((t) => (t.own ?? []).length).flatMap((t) => [...(t.people ?? [])]))
  const payHr = new Set(withPay.flatMap((t) => [...(t.people ?? [])].filter((m) => covers(t, e, (t.own ?? []).length ? (places.get(m) ?? null) : null))))
  return { account: person?.account ?? null, payHr: [...payHr].sort().slice(0, 200), payManagers: await payManagersOf(e, entity?.payForManagers, lookupsOf(ctx)) }
}

async function payEmployment(ctx: Ctx, id: string): Promise<{ scope: HrScope; e: Rec<'employments'> }> {
  const scope = await requireAnyHr(ctx)
  const e = await ctx.db.collection('employments').get(id)
  if (!e) throw notFound('Employment')
  requireHrOf(scope, e, 'pay')
  return { scope, e }
}

function withinEmployment(e: Rec<'employments'>, date: string, field: string): void {
  if (date < e.startDate || (e.exitDate && date > e.exitDate)) throw invalid('The date lies outside the employment', [`${field}: between ${e.startDate} and ${e.exitDate ?? 'its end'}`])
}

function checkMoney(m: Money, field: string): Money {
  const issues = [amountIssue(m.amount, field), CURRENCY.test(m.currency) ? null : `${field}: currency is its three-letter ISO code, e.g. EUR`].filter((x): x is string => Boolean(x))
  if (issues.length) throw invalid('The amount is not right', issues)
  return { amount: Number(m.amount).toFixed(2), currency: m.currency }
}

/** The currency pay is entered in by default: the location's, else the legal entity's, else EUR. */
async function currencyOf(ctx: Ctx, e: Rec<'employments'>): Promise<string> {
  const location = e.location ? await ctx.db.collection('locations').get(e.location) : null
  if (location?.currency) return location.currency
  const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
  return entity?.currency ?? 'EUR'
}

/** A change of base pay from a date: what setPay takes, and what a planned org change carries along (assign). */
export type PayChange = { amount: Money; interval: PayInterval; paymentsPerYear?: number | null; reason?: PayReason | null; note?: string | null }

/** Checks a base pay change of one employment before anything is written, and returns it with the amount as stored. */
export async function checkPayChange(ctx: Ctx, e: Rec<'employments'>, validFrom: string, pay: PayChange, read?: readonly Rec<'payEntries'>[]): Promise<PayChange> {
  withinEmployment(e, validFrom, 'validFrom')
  const amount = checkMoney(pay.amount, 'amount')
  if (pay.interval !== 'month' && pay.paymentsPerYear) throw invalid('Salaries a year are for a monthly salary only', ['paymentsPerYear: leave it out for a yearly salary or an hourly wage'])
  const refusal = sameDayRefusal(read ?? (await listAll(ctx, 'payEntries', { employment: e.id })), validFrom, await dayOf(ctx, e))
  if (refusal) throw conflict(refusal)
  return { ...pay, amount }
}

/** The base pay in effect on a day, as a proposal shows it before the change. */
export async function payOn(ctx: Ctx, employment: string, day: string): Promise<PayChange | null> {
  const entry = inEffect(await listAll(ctx, 'payEntries', { employment }), day)
  return entry ? { amount: entry.amount, interval: entry.interval, paymentsPerYear: entry.paymentsPerYear ?? null, reason: entry.reason ?? null } : null
}

/**
 * Writes a checked base pay change as a dated entry: one from the same date
 * is replaced, the entry before ends the day before. The entry carries its
 * readers and the apps HR lets read pay from the start, so the trigger on new
 * pay finds nothing to change and a second entry right after this one does
 * not meet a record the trigger just wrote. When a record it read changed
 * before the write anyway (upkeep, someone else), it reads again and retries.
 */
export async function writePay(ctx: Ctx, e: Rec<'employments'>, validFrom: string, pay: PayChange, read?: readonly Rec<'payEntries'>[]): Promise<Rec<'payEntries'>> {
  const readers = await readersOf(ctx, e)
  for (let attempt = 0; ; attempt++) {
    // The entries the caller just read serve the first try; a retry reads them again.
    const [entries, grant] = await Promise.all([attempt === 0 && read ? [...read] : listAll(ctx, 'payEntries', { employment: e.id }), payGrant(ctx)])
    const place = placeEntry(entries, validFrom)
    const values = {
      amount: pay.amount,
      interval: pay.interval,
      paymentsPerYear: pay.interval === 'month' ? (pay.paymentsPerYear ?? MIN_PAYMENTS) : null,
      reason: pay.reason ?? (place.replaces ? (place.replaces.reason ?? null) : place.before ? null : 'hire'),
      note: trimmed(pay.note),
      ...readers,
      payApps: grant.apps,
    }
    try {
      const { results } = await ctx.db.atomic({
        checks: grant.check ? [grant.check] : [],
        operations: [
          ...(place.before && !place.replaces && place.before.validTo !== addDays(validFrom, -1)
            ? [{ op: 'update' as const, collection: 'payEntries' as const, id: place.before.id, patch: { validTo: addDays(validFrom, -1) }, expectedVersion: place.before.version }]
            : []),
          place.replaces
            ? { op: 'update' as const, collection: 'payEntries' as const, id: place.replaces.id, patch: values, expectedVersion: place.replaces.version }
            : { op: 'insert' as const, collection: 'payEntries' as const, data: { employment: e.id, validFrom, validTo: place.validTo, ...values } },
        ],
      })
      // A raise under the pay scale of the agreement the statement names is a change of the agreement, not of the terms; a correction fixes the data.
      if (pay.reason !== 'correction' && !(pay.reason === 'pay-scale' && e.collectiveAgreement)) await noteTermChange(ctx, e, ['pay'], validFrom)
      return results[results.length - 1] as unknown as Rec<'payEntries'>
    } catch (err) {
      if (attempt >= 2 || !(await movedSince(ctx, e.id, entries, grant.check))) throw err
    }
  }
}

/** Whether an employment's pay entries or the pay grant changed since they were read, so a refused write is worth another try. */
async function movedSince(ctx: Ctx, employment: string, entries: readonly Rec<'payEntries'>[], check: Check | null): Promise<boolean> {
  const [now, grant] = await Promise.all([listAll(ctx, 'payEntries', { employment }), payGrant(ctx)])
  const versions = (xs: readonly Rec<'payEntries'>[]) => xs.map((x) => `${x.id}:${x.version}`).sort().join()
  return versions(now) !== versions(entries) || grant.check?.expectedVersion !== check?.expectedVersion
}

/** A month of an employment's base pay on a day, what a percentage component counts from; null without base pay (or weekly hours for an hourly wage). */
async function monthlyBaseOn(ctx: Ctx, employment: string, day: string): Promise<Money | null> {
  const entry = inEffect(await listAll(ctx, 'payEntries', { employment }), day)
  if (!entry) return null
  const time = inEffect(await listAll(ctx, 'workingTimes', { employment }), day)
  return monthlyBaseOf({ amount: entry.amount, interval: entry.interval as PayInterval }, time?.weeklyHours ?? null)
}

/**
 * Keeps the amount of components given as a percent of base pay current:
 * the percent of a month of base pay on the day each is due (`dueDayOf`).
 * Runs after base pay changes and every day; a component whose base pay is
 * gone keeps its last amount.
 */
export async function refreshPercentPay(ctx: Ctx, employment?: string): Promise<void> {
  const parts = (await listAll(ctx, 'payComponents', employment ? { employment } : undefined)).filter((c) => typeof c.percent === 'number' && c.employment)
  if (!parts.length) return
  const days = await daysOf(ctx)
  const employments = new Map((employment ? [await ctx.db.collection('employments').get(employment)].filter((e): e is Rec<'employments'> => Boolean(e)) : await listAll(ctx, 'employments')).map((e) => [e.id, e]))
  for (const c of parts) {
    const e = employments.get(c.employment!)
    const base = await monthlyBaseOn(ctx, c.employment!, dueDayOf(c, e ? days.of(e) : days.company))
    if (!base) continue
    const amount = percentOf(base, c.percent!)
    if (amount.amount !== c.amount.amount || amount.currency !== c.amount.currency) await ctx.db.collection('payComponents').update(c.id, { amount })
  }
}

function checkPercent(percent: number): number {
  if (!(percent >= MIN_PERCENT && percent <= MAX_PERCENT) || Math.round(percent * 100) !== percent * 100) throw invalid('The percent is not right', [`percent: between ${MIN_PERCENT} and ${MAX_PERCENT}, at most two decimals`])
  return percent
}

export const setPay = defineAction(
  app,
  {
    title: 'Change base pay',
    description:
      'Sets an employment’s base pay from a date on, as a dated entry: a monthly salary (with the salaries a year, 12 to 15), a yearly salary or an hourly wage, gross, with a reason (hire, raise, promotion, pay-scale, working-time, correction, other). The first entry’s reason defaults to hire. An entry from the same date today or before is replaced, which corrects it; a second one ahead is refused. HR with the pay right. Returns the entry.',
    effect: 'write',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From', description: 'YYYY-MM-DD, within the employment.' }),
      amount: f.money({ required: true, label: 'Amount', description: 'Gross per interval, e.g. { "amount": "4250.00", "currency": "EUR" }.' }),
      interval: f.enum(PAY_INTERVALS, { required: true, label: 'Per', description: 'month or year for a salary, hour for an hourly wage.' }),
      paymentsPerYear: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true, label: 'Salaries a year', description: `Monthly salary only; default ${MIN_PAYMENTS}.` }),
      reason: f.enum(PAY_REASONS, { label: 'Reason' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    const { e } = await payEmployment(ctx, input.employment)
    const pay = await checkPayChange(ctx, e, input.validFrom, input)
    const entry = await writePay(ctx, e, input.validFrom, pay)
    await refreshPercentPay(ctx, e.id)
    return entry
  },
)

export const removePay = defineAction(
  app,
  {
    title: 'Cancel planned base pay',
    description: 'Removes a base pay entry that has not started yet (it starts after today); the entry before it then runs on. Entries that started stay; correct them with setPay from the same date. HR with the pay right.',
    effect: 'write',
    api: true,
    input: { entry: f.ref('payEntries', { required: true, label: 'Base pay entry' }) },
  },
  async (input, ctx) => {
    const entry = await ctx.db.collection('payEntries').get(input.entry)
    if (!entry?.employment) throw notFound('Base pay entry')
    const { e } = await payEmployment(ctx, entry.employment)
    if (entry.validFrom <= (await dayOf(ctx, e))) throw conflict('This base pay has started and stays; correct it with a new entry from the same date')
    const entries = await listAll(ctx, 'payEntries', { employment: entry.employment })
    const before = entries.filter((x) => x.validFrom < entry.validFrom).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    await ctx.db.atomic({
      operations: [
        ...(before ? [{ op: 'update' as const, collection: 'payEntries' as const, id: before.id, patch: { validTo: entry.validTo ?? null }, expectedVersion: before.version }] : []),
        { op: 'delete', collection: 'payEntries', id: entry.id, expectedVersion: entry.version },
      ],
    })
    await refreshPercentPay(ctx, entry.employment)
    return { removed: entry.id }
  },
)

/** The fields of a pay component that are terms of the statement of terms: what is paid, how much, how often and when. */
const TERM_FIELDS = ['kind', 'amount', 'percent', 'recurrence', 'validFrom', 'validTo'] as const

/** Adds a pay component that names the apps HR lets read pay from the start, as the grant stands when it is written, like a base pay entry. */
async function insertComponent(ctx: Ctx, data: Record<string, unknown> & { employment: string }): Promise<Rec<'payComponents'>> {
  for (let attempt = 0; ; attempt++) {
    const grant = await payGrant(ctx)
    try {
      const { results } = await ctx.db.atomic({ checks: grant.check ? [grant.check] : [], operations: [{ op: 'insert', collection: 'payComponents', data: { ...data, payApps: grant.apps } }] })
      return results[0] as unknown as Rec<'payComponents'>
    } catch (err) {
      if (attempt >= 2 || (await payGrant(ctx)).check?.expectedVersion === grant.check?.expectedVersion) throw err
    }
  }
}

export const savePayComponent = defineAction(
  app,
  {
    title: 'Save a pay component',
    description:
      'Adds a part of pay beyond the base to an employment, or changes one when `component` is given, as a fixed amount or as a percent of a month of base pay (e.g. a holiday allowance of 50 %; HR Core keeps its amount current): an allowance, a benefit in kind or a company car (its taxable value) paid monthly, quarterly, half-yearly or yearly from `validFrom` until `validTo` (empty: until further notice; a quarterly, half-yearly or yearly one is paid in the month of `validFrom` and every three, six or twelve months after), or a bonus, a commission or a special payment paid once on `validFrom`. Gross amounts. Fields left out keep their value when changing. HR with the pay right. Returns the component.',
    effect: 'write',
    api: true,
    input: {
      component: f.ref('payComponents', { label: 'Component', description: 'The component to change; empty adds one.' }),
      employment: f.ref('employments', { label: 'Employment', description: 'Required when adding.' }),
      kind: f.enum(COMPONENT_KINDS, { label: 'Kind' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      amount: f.money({ label: 'Amount', description: 'A fixed gross amount; leave it out when giving percent.' }),
      percent: f.number({ min: MIN_PERCENT, max: MAX_PERCENT, label: 'Percent of base pay', description: 'Instead of an amount: this percent of a month of base pay on the day it is due, e.g. 50 for a holiday allowance of half a month; HR Core keeps the amount current. null turns it back into a fixed amount.' }),
      recurrence: f.enum(RECURRENCES, { label: 'Paid', description: 'monthly, quarterly, half-yearly, yearly or once.' }),
      validFrom: f.date({ label: 'From', description: 'For a one-time payment the day it is paid; within the employment.' }),
      validTo: f.date({ label: 'Until', description: 'Recurring components only; null: until further notice.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    const have = input.component ? await ctx.db.collection('payComponents').get(input.component) : null
    if (input.component && !have) throw notFound('Pay component')
    const employment = have?.employment ?? input.employment
    if (!employment) throw invalid('Name the employment', ['employment: required when adding a component'])
    if (have && input.employment && input.employment !== have.employment) throw invalid('A component stays with its employment', ['employment: add a new component instead'])
    const { e } = await payEmployment(ctx, employment)
    const kind = input.kind ?? have?.kind
    const recurrence = input.recurrence ?? have?.recurrence
    const validFrom = input.validFrom ?? have?.validFrom
    if (input.amount && typeof input.percent === 'number') throw invalid('Give an amount or a percent, not both', ['percent: leave it out with an amount'])
    const percent = input.percent !== undefined ? (input.percent === null ? null : checkPercent(input.percent)) : input.amount ? null : (have?.percent ?? null)
    const rawAmount = percent === null ? (input.amount ?? have?.amount) : null
    const missing = [!kind && 'kind', !recurrence && 'recurrence', !validFrom && 'validFrom', percent === null && !rawAmount && 'amount'].filter((x): x is string => Boolean(x))
    if (missing.length) throw invalid('Some values are missing', missing.map((m) => `${m}: required`))
    withinEmployment(e, validFrom!, 'validFrom')
    const validTo = recurrence === 'once' ? null : input.validTo !== undefined ? input.validTo : (have?.validTo ?? null)
    let amount: Money
    if (percent === null) amount = checkMoney(rawAmount!, 'amount')
    else {
      const base = await monthlyBaseOn(ctx, e.id, dueDayOf({ recurrence: recurrence!, validFrom: validFrom!, validTo }, await dayOf(ctx, e)))
      if (!base) throw conflict('A percent counts from base pay, and this employment has none on that day (or no weekly hours for an hourly wage)')
      amount = percentOf(base, percent)
    }
    checkKind(kind!, recurrence!)
    if (recurrence === 'once' && input.validTo) throw invalid('A one-time payment has no end', ['validTo: leave it out for a one-time payment'])
    if (validTo && validTo < validFrom!) throw invalid('The end lies before the start', ['validTo: on or after validFrom'])
    const values = {
      kind: kind!,
      name: input.name !== undefined ? trimmed(input.name) : (have?.name ?? null),
      amount,
      percent,
      recurrence: recurrence!,
      validFrom: validFrom!,
      validTo,
      note: input.note !== undefined ? trimmed(input.note) : (have?.note ?? null),
      ...(await readersOf(ctx, e)),
    }
    const saved = have ? await ctx.db.collection('payComponents').update(have.id, values) : await insertComponent(ctx, { employment: e.id, ...values })
    // A new component changes the terms from its first day. A change to one that runs changes them from now on, never
    // back on the day it began; a new name or note changes no term.
    const termsChanged = !have || TERM_FIELDS.some((k) => JSON.stringify(values[k] ?? null) !== JSON.stringify(have[k] ?? null))
    const day = await dayOf(ctx, e)
    if (termsChanged) await noteTermChange(ctx, e, ['pay'], have && validFrom! < day ? day : validFrom!)
    return saved
  },
)

export const removePayComponent = defineAction(
  app,
  {
    title: 'Remove a pay component',
    description: 'Deletes a pay component entered by mistake; the record’s history keeps it. To end a recurring component, set its validTo instead. HR with the pay right.',
    effect: 'write',
    api: true,
    input: { component: f.ref('payComponents', { required: true, label: 'Component' }) },
  },
  async (input, ctx) => {
    const have = await ctx.db.collection('payComponents').get(input.component)
    if (!have?.employment) throw notFound('Pay component')
    await payEmployment(ctx, have.employment)
    await ctx.db.collection('payComponents').delete(have.id)
    return { removed: have.id }
  },
)

const keyInput = f.string({ required: true, maxLength: 200, label: 'Key', description: 'The same key for the same employment writes once.' })

/** Pay written through a contract is HR's act: a person with the pay right runs it, never an app as itself (Compensation C5). */
function requirePerson(ctx: Ctx): void {
  if (ctx.user.app) throw forbidden('Pay is changed by HR with the pay right in an action they run; an app acting as itself changes no pay')
}

/** A target bonus is an agreed term paid out as a bonus, so it has a frequency, never once. */
function checkKind(kind: string, recurrence: string): void {
  if (kind === 'target-bonus' && recurrence === 'once') throw invalid('A target bonus is agreed for a period', ['recurrence: yearly, half-yearly, quarterly or monthly; a payout is a bonus'])
}

/**
 * compensation@1 adjust (ADR 0007 §7, Compensation C5): another app, e.g.
 * Compensation writing back a review cycle, sets base pay as HR with the pay
 * right; the key makes a retried write-back write once.
 */
export const adjustPay = defineAction(
  app,
  {
    title: 'Change base pay from another app',
    description:
      'Sets an employment’s base pay from `validFrom` as setPay does, for another app such as Compensation writing back a review: a monthly salary (12 to 15 a year), a yearly salary or an hourly wage, gross, with reason and note. Only HR of the person with the pay right, in an action they run; never an app acting as itself. Refused when an entry later than `validFrom` exists. The same `key` for the same employment answers the entry it wrote, with `repeated: true`.',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From' }),
      amount: f.money({ required: true, label: 'Amount' }),
      interval: f.enum(PAY_INTERVALS, { required: true, label: 'Per' }),
      paymentsPerYear: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true, label: 'Salaries a year' }),
      reason: f.enum(PAY_REASONS, { label: 'Reason' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
      key: keyInput,
    },
  },
  async (input, ctx) => {
    requirePerson(ctx)
    const { e } = await payEmployment(ctx, input.employment)
    const [done] = await ctx.db.collection('payEntries').list({ where: { employment: e.id, writeKey: input.key }, limit: 1 })
    if (done) return { id: done.id, repeated: true }
    const later = (await listAll(ctx, 'payEntries', { employment: e.id })).find((x) => x.validFrom > input.validFrom)
    if (later) throw conflict(`A base pay from ${later.validFrom} is planned after this date: change or cancel that one first`)
    const pay = await checkPayChange(ctx, e, input.validFrom, { amount: input.amount, interval: input.interval, paymentsPerYear: input.paymentsPerYear ?? null, reason: input.reason ?? null, note: input.note ?? null })
    const entry = await writePay(ctx, e, input.validFrom, pay)
    await ctx.db.collection('payEntries').update(entry.id, { writeKey: input.key })
    await refreshPercentPay(ctx, e.id)
    return { id: entry.id, repeated: false }
  },
)

/**
 * pay-component@1 add (Compensation C5): another app adds a one-time payment
 * or a target bonus as HR with the pay right, optionally ending the component
 * it replaces; the key makes a retried write-back write once.
 */
export const addPayComponent = defineAction(
  app,
  {
    title: 'Add a pay component from another app',
    description:
      'Adds a pay component to an employment for another app such as Compensation: kind, gross amount, how often it is paid (monthly, quarterly, half-yearly, yearly or once on validFrom), until validTo. With `replaces`, a recurring component of the same employment ends the day before validFrom. Only HR of the person with the pay right, in an action they run; never an app acting as itself. The same `key` for the same employment answers the component it wrote, with `repeated: true`.',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      kind: f.enum(COMPONENT_KINDS, { required: true, label: 'Kind' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      amount: f.money({ required: true, label: 'Amount' }),
      recurrence: f.enum(RECURRENCES, { required: true, label: 'Paid' }),
      validFrom: f.date({ required: true, label: 'From' }),
      validTo: f.date({ label: 'Until' }),
      replaces: f.ref('payComponents', { label: 'Replaces', description: 'A recurring component of the same employment that ends the day before.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
      key: keyInput,
    },
  },
  async (input, ctx) => {
    requirePerson(ctx)
    const { e } = await payEmployment(ctx, input.employment)
    const [done] = await ctx.db.collection('payComponents').list({ where: { employment: e.id, writeKey: input.key }, limit: 1 })
    if (done) return { id: done.id, repeated: true }
    withinEmployment(e, input.validFrom, 'validFrom')
    checkKind(input.kind, input.recurrence)
    const amount = checkMoney(input.amount, 'amount')
    const validTo = input.recurrence === 'once' ? null : (input.validTo ?? null)
    if (input.recurrence === 'once' && input.validTo) throw invalid('A one-time payment has no end', ['validTo: leave it out for a one-time payment'])
    if (validTo && validTo < input.validFrom) throw invalid('The end lies before the start', ['validTo: on or after validFrom'])
    if (input.replaces) {
      const old = await ctx.db.collection('payComponents').get(input.replaces)
      const end = addDays(input.validFrom, -1)
      if (!old || old.employment !== e.id) throw notFound('Pay component to replace')
      if (old.recurrence === 'once' || old.validFrom >= input.validFrom) throw conflict('Only a recurring component that started before validFrom is replaced')
      if (!old.validTo || old.validTo > end) await ctx.db.collection('payComponents').update(old.id, { validTo: end })
    }
    const saved = await insertComponent(ctx, {
      employment: e.id,
      kind: input.kind,
      name: trimmed(input.name),
      amount,
      percent: null,
      recurrence: input.recurrence,
      validFrom: input.validFrom,
      validTo,
      note: trimmed(input.note),
      writeKey: input.key,
      ...(await readersOf(ctx, e)),
    })
    await noteTermChange(ctx, e, ['pay'], input.validFrom)
    return { id: saved.id, repeated: false }
  },
)

type PayInfo = { amount: Money; interval: PayInterval; paymentsPerYear?: number | null }

/** Payslips the pay page lists: at most this many, newest first. */
const PAYSLIPS_SHOWN = 6

/**
 * The newest documents of the person's file in the payroll category, as the
 * caller may read them (the category decides: by default the person and HR,
 * never managers), so the pay page leads to the payslips Payroll data files.
 */
async function payslipsOf(ctx: Ctx, employee: string): Promise<{ id: string; title: string; date: string; file: unknown }[]> {
  const [category] = await ctx.db.collection('documentCategories').list({ where: { system: 'payroll' }, limit: 1 })
  if (!category) return []
  const docs = await ctx.db.collection('personnelDocuments').list({ where: { employee, category: category.id }, orderBy: { field: 'date', direction: 'desc' }, limit: PAYSLIPS_SHOWN })
  return docs.map((d) => ({ id: d.id, title: d.title, date: d.date, file: d.file }))
}

export const personPay = defineAction(
  app,
  {
    description:
      'The pay of one person, for the person themself, HR with the pay right and the managers their legal entity lets read it: per employment (newest first) the base pay entries (newest first) with the yearly figure and the change against the entry before in percent, the base pay valid today, the recurring components and one-time payments, what recurring components add up to a year, the newest documents of the person’s file in the payroll category the caller may read (payslips), whether the caller may change it (HR with the pay right only), which managers see it (none, line, chain), and the currency pay is entered in by default (location, else legal entity, else EUR). Others are refused.',
    effect: 'read',
    api: true,
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const [employments, scope] = await Promise.all([listAll(ctx, 'employments', { employee: person.id }), hrScope(ctx)])
    const self = Boolean(person.account) && person.account === ctx.user.id
    const asManager = new Set<string>()
    if (!self) for (const e of employments) if (!hrOf(scope, e, 'pay') && (await managerSees(ctx, e))) asManager.add(e.id)
    const canRead = self || asManager.size > 0 || employments.some((e) => hrOf(scope, e, 'pay'))
    if (!canRead) throw forbidden('Only the person and HR with the pay right see pay here, and only HR with the pay right changes it')
    const ids = employments.filter((e) => self || asManager.has(e.id) || hrOf(scope, e, 'pay')).map((e) => e.id).slice(0, 50)
    const [entries, components, times] = ids.length
      ? await Promise.all([listAll(ctx, 'payEntries', { employment: { in: ids } }), listAll(ctx, 'payComponents', { employment: { in: ids } }), listAll(ctx, 'workingTimes', { employment: { in: ids } })])
      : [[], [], []]
    const days = await daysOf(ctx)
    const out = []
    const entities = new Map((await listAll(ctx, 'legalEntities')).map((l) => [l.id, l]))
    for (const e of [...employments].filter((x) => ids.includes(x.id)).sort((a, b) => b.startDate.localeCompare(a.startDate))) {
      const day = days.of(e)
      const mine = entries.filter((x) => x.employment === e.id).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
      const work = times.filter((w) => w.employment === e.id)
      const hoursOn = (date: string) => inEffect(work, date)?.weeklyHours ?? null
      const shaped = mine.map((x, i) => ({
        ...x,
        yearly: yearlyOf(x as PayInfo, hoursOn(x.validFrom)),
        changePercent: changePercent(i ? (mine[i - 1] as PayInfo) : null, x as PayInfo),
      }))
      const own = components.filter((c) => c.employment === e.id)
      const recurring = own.filter((c) => c.recurrence !== 'once').sort((a, b) => b.validFrom.localeCompare(a.validFrom))
      const current = inEffect(mine, day) ?? null
      const running = recurring.filter((c) => c.validFrom <= day && (!c.validTo || c.validTo >= day))
      const currencies = new Set(running.map((c) => c.amount.currency))
      out.push({
        id: e.id,
        startDate: e.startDate,
        exitDate: e.exitDate ?? null,
        legalEntity: e.legalEntity,
        jobTitle: e.jobTitle ?? null,
        canEdit: hrOf(scope, e, 'pay'),
        managersSee: entities.get(e.legalEntity)?.payForManagers ?? 'none',
        currency: await currencyOf(ctx, e),
        current: current ? { ...current, yearly: yearlyOf(current as PayInfo, hoursOn(day)) } : null,
        entries: shaped.reverse(),
        recurring,
        oneTime: own.filter((c) => c.recurrence === 'once').sort((a, b) => b.validFrom.localeCompare(a.validFrom)),
        recurringYearly: currencies.size === 1 ? { amount: running.reduce((s, c) => s + componentYearly(c), 0).toFixed(2), currency: [...currencies][0]! } : null,
      })
    }
    // HR who change pay see where it sits in the band Compensation shares (pay-range@1), when it is installed.
    const editable = [...employments].filter((x) => ids.includes(x.id) && hrOf(scope, x, 'pay') && x.job)
    const ranges = editable.length ? await payRangesOf(ctx) : []
    for (const row of out) {
      const e = editable.find((x) => x.id === row.id)
      const band = e?.job ? bandFor(ranges, e.job, { legalEntity: e.legalEntity, location: e.location ?? null }, days.of(e)) : null
      const work = inEffect(times.filter((w) => w.employment === row.id), days.of(e ?? employments.find((x) => x.id === row.id)!))
      Object.assign(row, { band: band ? { min: band.min, max: band.max } : null, weeklyHours: work?.weeklyHours ?? null, fullTimeHours: work?.fullTimeHours ?? null })
    }
    return { self, employments: out, payslips: await payslipsOf(ctx, person.id) }
  },
)

type Ranges = { list(format: 'pay-range@1', query: { limit: number; cursor?: string }): Promise<{ items: Record<string, unknown>[]; next: string | null }> }

/** Compensation's bands as `pay-range@1` shares them, read as the caller; none without Compensation or a band the caller may read. */
async function payRangesOf(ctx: Ctx): Promise<PayRange[]> {
  const out: PayRange[] = []
  let cursor: string | undefined
  // A list reads at most 100 a page and 500 deep.
  for (let page = 0; page < 5; page++) {
    const res = await (ctx.formats as unknown as Ranges).list('pay-range@1', { limit: 100, ...(cursor ? { cursor } : {}) }).catch(() => null)
    if (!res) break
    for (const i of res.items) {
      const min = i.min as Money | undefined
      const max = i.max as Money | undefined
      // Contract refs name HR Core's own records (job@1:<holder>:<id>); the record id is what an employment holds.
      const own = (v: unknown) => (typeof v === 'string' && v ? (v.split(':').at(-1) ?? null) : null)
      if (typeof i.job === 'string' && typeof i.validFrom === 'string' && min && max) out.push({ job: own(i.job)!, legalEntity: own(i.legalEntity), location: own(i.location), min, max, validFrom: i.validFrom })
    }
    if (!res.next) break
    cursor = res.next
  }
  return out
}
