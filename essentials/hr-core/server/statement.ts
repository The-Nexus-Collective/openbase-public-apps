import { defineAction } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { contractKindOf } from '../shared/exits'
import { FORM_ITEMS, PL_NORM, plNoticeOf, statementFormOf, type StatementItem } from '../shared/statement'
import { forbidden, hrOf, hrScope, listAll, notFound, type Ctx, type Rec } from './model'
import { dayOf } from './zones'

/**
 * The written statement of the essential terms of an employment (§ 2 NachwG,
 * Q25), or for a Polish legal entity the information on the terms of
 * employment (art. 29 § 3 KP, OP17). HR Core holds the data that changes per
 * person; what is the same for everyone of a legal entity (when pay is paid,
 * breaks, overtime, training, pension provider, notice procedure; in Poland
 * also night time, how attendance is confirmed and absences justified) is its
 * `statementTerms` text. HR Core answers item by item and names what it lacks;
 * the page writes the document.
 */

type Address = { street: string | null; postalCode: string | null; city: string | null; country: string | null }
type Component = { kind: string; name: string | null; amount: Money; recurrence: string; validFrom: string; validTo: string | null }

const has = (a: Address | null) => Boolean(a && a.street && a.city)

/** A record read with the caller's rights; a field the caller may not read stays empty. */
async function readable<K extends 'legalEntities' | 'locations' | 'employees'>(ctx: Ctx, name: K, id: string | null | undefined): Promise<Rec<K> | null> {
  if (!id) return null
  return ctx.db.collection(name).get(id).catch(() => null) as Promise<Rec<K> | null>
}

/** The person's private address, where the caller may read personal details; null otherwise. */
async function privateAddress(ctx: Ctx, employee: string): Promise<Address | null> {
  const [d] = await ctx.db.collection('personalDetails').list({ where: { employee }, limit: 1 }).catch(() => [])
  if (!d) return null
  const masked = new Set(((d as { masked?: string[] }).masked ?? []) as string[])
  const field = (k: 'privateAddress' | 'privatePostalCode' | 'privateCity' | 'privateCountry') => (masked.has(k) ? null : ((d[k] as string | null | undefined) ?? null))
  const address = { street: field('privateAddress'), postalCode: field('privatePostalCode'), city: field('privateCity'), country: field('privateCountry') }
  return has(address) ? address : null
}

export const essentialTerms = defineAction(
  app,
  {
    title: 'Statement of the essential terms',
    description:
      'What HR Core holds for the written statement of the essential terms of an employment on a day (default: the start, or today once it started): employer and employee with their addresses, start, end of a fixed term, place of work, job title and description, probation, base pay and its components (with the pay right), working time, leave days, the collective agreement, and the legal entity’s further terms. `form` is nachwg (§ 2 NachwG) or, for a Polish legal entity, kp: the information on the terms of employment (art. 29 § 3 KP) with the working-time norm and the part of full time (`norm`) and the notice period (`notice`, art. 34 or 36 § 1 KP, counting earlier employments with the same employer). `missing` names the items of that form HR Core lacks (or the caller may not read). HR of the employment only.',
    effect: 'read',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      on: f.date({ label: 'On', description: 'The day the terms are stated for; default the start, or today once it started.' }),
    },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    const scope = await hrScope(ctx)
    if (!hrOf(scope, e)) throw forbidden('Only HR of this person writes the statement of the essential terms')
    const today = await dayOf(ctx, e)
    const day = input.on ?? (e.startDate > today ? e.startDate : today)
    const [person, entity, location] = await Promise.all([readable(ctx, 'employees', e.employee), readable(ctx, 'legalEntities', e.legalEntity), readable(ctx, 'locations', e.location)])
    if (!person) throw notFound('Person')
    const time = inEffect(await listAll(ctx, 'workingTimes', { employment: e.id }), day)
    const payRight = hrOf(scope, e, 'pay')
    const [entries, components] = payRight ? await Promise.all([listAll(ctx, 'payEntries', { employment: e.id }), listAll(ctx, 'payComponents', { employment: e.id })]) : [[], []]
    const base = inEffect(entries, day)
    const parts: Component[] = components
      .filter((c) => (c.recurrence === 'once' ? c.validFrom >= day : !c.validTo || c.validTo >= day))
      .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
      .map((c) => ({ kind: c.kind, name: c.name ?? null, amount: c.amount, recurrence: c.recurrence, validFrom: c.validFrom, validTo: c.validTo ?? null }))
    const employeeAddress = await privateAddress(ctx, e.employee)
    const employerAddress: Address | null = entity ? { street: entity.street ?? null, postalCode: entity.postalCode ?? null, city: entity.city ?? null, country: entity.country ?? null } : null
    const place: Address | null = location ? { street: location.street ?? null, postalCode: location.postalCode ?? null, city: location.city ?? null, country: location.country ?? null } : null
    const furtherTerms = entity?.statementTerms?.trim() || null
    const form = statementFormOf(entity?.country)
    const fullTime = entity?.fullTimeHours ?? PL_NORM.weeklyHours
    const norm = form === 'kp' ? { dailyHours: PL_NORM.dailyHours, weeklyHours: PL_NORM.weeklyHours, share: time?.weeklyHours ? Math.round((time.weeklyHours / fullTime) * 1000) / 1000 : null } : null
    const notice = form === 'kp' ? plNoticeOf(e, (await listAll(ctx, 'employments', { employee: e.employee, legalEntity: e.legalEntity })) as Rec<'employments'>[], day) : null
    const gaps: Record<StatementItem, boolean> = {
      employer: !entity || !has(employerAddress),
      employee: !has(employeeAddress),
      start: false,
      fixedTerm: false,
      place: !location || !has(place),
      work: !e.jobTitle && !e.jobDescription,
      probation: false,
      pay: !base,
      workingTime: !time,
      leave: !time?.leaveEntitlement,
      collectiveAgreement: false,
      furtherTerms: !furtherTerms,
      notice: false,
    }
    return {
      on: day,
      form,
      employer: { name: entity?.name ?? null, legalForm: entity?.legalForm ?? null, registerNumber: entity?.registerNumber ?? null, address: has(employerAddress) ? employerAddress : null },
      employee: { name: `${person.firstName} ${person.lastName}`, address: employeeAddress, personnelNumber: e.personnelNumber ?? null },
      startDate: e.startDate,
      contractEndDate: e.contractEndDate ?? null,
      contractKind: contractKindOf(e),
      place: location ? { name: location.name, address: has(place) ? place : null } : null,
      workMode: e.workMode ?? null,
      jobTitle: e.jobTitle ?? null,
      jobDescription: e.jobDescription ?? null,
      probationEndDate: e.probationEndDate ?? null,
      pay: payRight ? { base: base ? { amount: base.amount, interval: base.interval, paymentsPerYear: base.paymentsPerYear ?? null, validFrom: base.validFrom } : null, components: parts } : null,
      workingTime: time
        ? {
            kind: time.kind,
            weeklyHours: time.weeklyHours ?? null,
            daysPerWeek: time.daysPerWeek ?? null,
            weeks: time.weeks ?? 1,
            hours: [time.hoursMon, time.hoursTue, time.hoursWed, time.hoursThu, time.hoursFri, time.hoursSat, time.hoursSun].map((h) => h ?? 0),
          }
        : null,
      leaveDays: time?.leaveEntitlement ?? null,
      collectiveAgreement: e.collectiveAgreement ?? null,
      furtherTerms,
      norm,
      notice,
      missing: FORM_ITEMS[form].filter((k) => gaps[k]),
    }
  },
)
