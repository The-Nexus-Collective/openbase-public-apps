import { defineAction } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { payAttributesOf, type PayAttributes } from '../shared/pay-report'
import { bandFor, fullTimeYearly, positionIn, type PayInterval, type Standing } from '../shared/pay'
import { shownBand } from './bands'
import { companyDay, everyOf, inEffect, jobsOf, nameOf, num, placesOf, text, type Item } from './hr'
import { listAll, requireHr, type Ctx } from './model'

/** Why a person has no position in a band: no job of the catalog, no band for it, no pay the caller may read, or pay in another currency. */
export type Gap = 'noJob' | 'noBand' | 'noPay' | 'otherCurrency'

export type Position = {
  /** With `attributes`: what the person is paid this year, for HR's export. */
  attributes?: PayAttributes
  employment: string
  employee: string
  name: string
  job: string | null
  jobName: string | null
  jobTitle: string | null
  grade: string | null
  legalEntity: string | null
  location: string | null
  hourly: boolean
  pay: Money | null
  band: ReturnType<typeof shownBand> | null
  position: number | null
  compaRatio: number | null
  standing: Standing | Gap
}

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

/**
 * Where the pay of each running employment sits in its band on a day, read as the caller: HR Core shares pay only
 * with HR who may read it (C7), so everyone else's pay stays empty and shows as "no pay". Pay is compared as a year at
 * full time (C17); a band in another currency is not converted (C9). `people` is false while the caller reads no
 * employment at all, running or not: HR Core has nobody yet, is not installed or shares nothing.
 */
export async function positionsOf(ctx: Ctx, filter: { employee?: string; legalEntity?: string } = {}, attributes = false): Promise<{ day: string; people: boolean; positions: Position[] }> {
  const [places, jobs, bands] = await Promise.all([placesOf(ctx), jobsOf(ctx), listAll(ctx, 'bands')])
  const day = companyDay(places.entities)
  const where: Record<string, string> | undefined = filter.employee ? { employee: filter.employee } : filter.legalEntity ? { legalEntity: filter.legalEntity } : undefined
  const read = await everyOf(ctx, 'employment@1', where)
  const employments = read.filter((e) => runsOn(e, day))
  if (!employments.length) return { day, people: read.length > 0, positions: [] }
  const one = employments.length === 1 ? { employment: employments[0]!.ref } : undefined
  const [people, pay, time, components] = await Promise.all([
    filter.employee ? everyOf(ctx, 'employee@1').then((all) => all.filter((p) => p.ref === filter.employee)) : everyOf(ctx, 'employee@1'),
    everyOf(ctx, 'compensation@1', one),
    everyOf(ctx, 'working-time@1', one),
    attributes ? everyOf(ctx, 'pay-component@1', one) : Promise.resolve([] as Item[]),
  ])
  const person = new Map(people.map((p) => [p.ref, p]))
  const job = new Map(jobs.map((j) => [j.ref, j]))
  const group = (items: Item[]) => {
    const by = new Map<string, Item[]>()
    for (const i of items) {
      const e = text(i.employment)
      if (e) by.set(e, [...(by.get(e) ?? []), i])
    }
    return by
  }
  const payBy = group(pay)
  const timeBy = group(time)
  const partsBy = group(components)
  const positions = employments.map((e): Position => {
    const jobRef = text(e.job)
    const j = jobRef ? job.get(jobRef) : undefined
    const legalEntity = text(e.legalEntity)
    const location = text(e.location)
    const stored = jobRef ? bandFor(bands, jobRef, { legalEntity, location }, day) : null
    const band = stored ? shownBand(stored) : null
    const base = inEffect(payBy.get(e.ref) ?? [], day)
    const hours = inEffect(timeBy.get(e.ref) ?? [], day)
    const amount = base?.amount as Money | undefined
    const interval = text(base?.interval) as PayInterval | null
    const fullTime =
      amount && interval
        ? fullTimeYearly({ amount, interval, paymentsPerYear: num(base?.paymentsPerYear) }, { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) })
        : null
    const place = position(band, fullTime, jobRef)
    return {
      employment: e.ref,
      employee: text(e.employee) ?? '',
      name: nameOf(person.get(text(e.employee) ?? '')),
      job: jobRef,
      jobName: j?.name ?? null,
      jobTitle: text(e.jobTitle),
      grade: j?.grade ?? null,
      legalEntity,
      location,
      hourly: interval === 'hour',
      pay: fullTime,
      band,
      ...place,
      ...(attributes
        ? { attributes: payAttributesOf({ base: amount && interval ? { amount, interval, paymentsPerYear: num(base?.paymentsPerYear) } : null, weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours), components: (partsBy.get(e.ref) ?? []).map((p) => ({ kind: text(p.kind) ?? 'other', amount: p.amount as Money, recurrence: text(p.recurrence) ?? 'once', validFrom: text(p.validFrom) ?? '', validTo: text(p.validTo) })), day }) }
        : {}),
    }
  })
  return { day, people: true, positions: positions.sort((a, b) => a.name.localeCompare(b.name)) }
}

function position(band: ReturnType<typeof shownBand> | null, pay: Money | null, job: string | null): Pick<Position, 'position' | 'compaRatio' | 'standing'> {
  const gap = (standing: Gap) => ({ position: null, compaRatio: null, standing })
  if (!job) return gap('noJob')
  if (!band) return gap('noBand')
  if (!pay) return gap('noPay')
  if (pay.currency !== band.min.currency) return gap('otherCurrency')
  return positionIn(pay, band)
}

export const positions = defineAction(
  app,
  {
    description:
      'Where each running employment’s pay sits in the band of its job today: the pay as a year at full time, the band (location, else legal entity, else everywhere), the position from 0 % at the minimum to 100 % at the maximum, the compa-ratio against the midpoint and below, within or above; or why there is none (no job of the catalog, no band, no pay the caller may read in HR Core, another currency). `people` says whether the caller reads any employment in HR Core at all, so an empty page can say people are missing there. Optionally for one legal entity. HR (compensation); pay only as HR Core lets the caller read it.',
    effect: 'read',
    input: { legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    return positionsOf(ctx, input.legalEntity ? { legalEntity: input.legalEntity } : {})
  },
)

export const personPositions = defineAction(
  app,
  {
    description: 'The positions in band of one person’s running employments, for the Compensation tab on HR Core’s person page. HR (compensation); pay only as HR Core lets the caller read it.',
    effect: 'read',
    input: { employee: f.string({ required: true, maxLength: 300, label: 'Person', description: 'The employee@1 ref.' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    return positionsOf(ctx, { employee: input.employee })
  },
)

export const payReport = defineAction(
  app,
  {
    title: 'Export pay attributes',
    description: 'Everyone running today with what they are paid this year, for HR’s export: FTE, base pay a year as paid (prorated) and at full time, the hourly rate at full time, recurring components a year, one-time payments and bonuses paid this year, the target bonus a year, on-target earnings, the total payout, and the band with position and compa-ratio. Optionally for one legal entity. HR (compensation); pay only as HR Core lets the caller read it. Overtime payouts are Time’s and not in it.',
    effect: 'read',
    input: { legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    return positionsOf(ctx, input.legalEntity ? { legalEntity: input.legalEntity } : {}, true)
  },
)
