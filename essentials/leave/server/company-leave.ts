import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isDay, overlaps, type Day } from '../rules/core'
import { typeOfAbsence } from '../shared/catalog'
import { partsOutside, type CountedDay, type Half } from '../shared/counting'
import { inPeriod } from '../shared/strings'
import { changeRequest, periodVars, prepareAbsence, tell, typesOf } from './absences'
import { accountOf, countryOf, formats, getEmployment, type Employment } from './hr'
import { invalid, listAll, requireHr, type Absence, type Ctx } from './model'

/** Reads at most this many pages of 100 employments of the legal entity. */
const MAX_PAGES = 20

const COMPANY_LEAVE = 'company-leave'

type Outcome = 'shortened' | 'split' | 'covered'

/**
 * The person's own leave that company leave may take days of: open absences of types that take annual leave,
 * other than company leave, on any of the shutdown's days. Anything else on those days (sickness, a release)
 * keeps the person out of the booking, as before.
 */
async function ownLeaveIn(ctx: Ctx, employment: Employment, person: string, from: Day, to: Day): Promise<Absence[]> {
  const types = await typesOf(ctx, await countryOf(ctx, employment.legalEntity))
  const annual = new Set(types.filter((t) => t.counts === 'annual' && t.key !== COMPANY_LEAVE).map((t) => t.key))
  const mine = await listAll(ctx, 'absences', { person })
  return mine.filter((a) => (a.state === 'requested' || a.state === 'approved') && overlaps({ from: a.startDate, to: a.endDate }, { from, to }) && annual.has(typeOfAbsence(a)))
}

/**
 * Company leave takes the days of the person's own leave it covers (Till, 2026-12-03): they count once, as
 * company leave. What lies before or after stays; leave on both sides is split in two, the second part keeping
 * the decision of the first. A request not decided yet is asked again for what it says now.
 */
async function giveWay(ctx: Ctx, a: Absence, companyLeave: string, from: Day, to: Day): Promise<Outcome> {
  const absences = ctx.db.collection('absences')
  const { before, after } = partsOutside({ startDate: a.startDate, endDate: a.endDate, half: (a.half ?? 'none') as Half, days: (a.days ?? []) as CountedDay[] }, from, to)
  const keep = before ?? after
  if (!keep) {
    await absences.update(a.id, { companyLeave })
    if (a.state === 'approved') await absences.transition(a.id, 'cancel', { data: { decidedBy: ctx.user.id, decidedAt: new Date().toISOString(), note: null } })
    else await absences.transition(a.id, 'withdraw', { data: { note: null } })
    return 'covered'
  }
  const changes = { startDate: keep.startDate, endDate: keep.endDate, half: keep.half, days: keep.days, amount: keep.amount, companyLeave }
  if (a.state === 'requested') await changeRequest(ctx, a, changes)
  else await absences.update(a.id, changes)
  if (before && after) {
    await absences.insert({
      person: a.person,
      employment: a.employment,
      type: a.type,
      healthType: a.healthType ?? null,
      shownAs: a.shownAs ?? null,
      startDate: after.startDate,
      endDate: after.endDate,
      half: after.half,
      away: a.away,
      amount: after.amount,
      unit: a.unit ?? null,
      days: after.days,
      comment: a.comment ?? null,
      bookedBy: a.bookedBy ?? null,
      partTimeWork: a.partTimeWork ?? null,
      planned: a.planned ?? null,
      inHours: a.inHours ?? null,
      team: a.team ?? null,
      companyLeave,
      splitFrom: a.id,
      state: 'requested',
    })
    return 'split'
  }
  return 'shortened'
}

export const bookCompanyLeave = defineAction(
  app,
  {
    title: 'Book company leave',
    description:
      'Books company leave (Betriebsferien, L22) for everyone of a legal entity whose employment covers the days: each person gets an absence of the type company leave that takes annual leave, booked by HR and approved at once. Only for a legal entity in Germany: it rests on a works agreement, named in `reference` (§ 87 (1) no. 5 BetrVG); Polish law has no such leave. Leave a person already asked for on those days gives way: those days count once, as company leave; the rest stays, shortened or split in two, and the person is told (`split`). People with another absence on those days (sickness, a release), or without an account, are left out and listed (`skipped`). HR Core’s company days stay paid closures that take no leave. HR for leave.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      startDate: f.date({ required: true, label: 'From' }),
      endDate: f.date({ required: true, label: 'Until' }),
      reference: f.string({ required: true, maxLength: 300, label: 'Agreement', description: 'The works agreement it rests on, with its date.' }),
    },
    output: { booked: f.number({ required: true }), skipped: f.json({ required: true }), split: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!isDay(input.startDate) || !isDay(input.endDate) || input.endDate < input.startDate) throw invalid('Not a period', ['startDate, endDate: days, endDate on or after startDate'])
    if (!input.reference.trim()) throw invalid('Name the works agreement', ['reference'])
    // German law only (§ 87 (1) no. 5 BetrVG). Polish law knows no leave the employer sets for everyone: leave is set per
    // person by the leave plan or by agreement (art. 161–163 KP), and a stoppage is paid, not leave (art. 81 KP) (Till, 2026-12-10).
    if ((await countryOf(ctx, input.legalEntity)) !== 'DE') throw invalid('Company leave is for legal entities in Germany only', ['legalEntity: a legal entity in Germany'])
    const skipped: { employment: string; reason: string }[] = []
    const split: { employment: string; absence: string; outcome: Outcome }[] = []
    let booked = 0
    let cursor: string | undefined
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await formats(ctx).list('employment@1', { where: { legalEntity: input.legalEntity }, limit: 100, ...(cursor ? { cursor } : {}) })
      for (const item of page.items) {
        const employment = await getEmployment(ctx, item.ref)
        if (!employment || employment.start > input.startDate || (employment.exit && employment.exit < input.endDate)) continue
        const person = await accountOf(ctx, employment)
        if (!person) {
          skipped.push({ employment: employment.ref, reason: 'no-account' })
          continue
        }
        const own = await ownLeaveIn(ctx, employment, person, input.startDate, input.endDate)
        let made: Absence
        try {
          const { data } = await prepareAbsence({ type: COMPANY_LEAVE, startDate: input.startDate, endDate: input.endDate, person, employment: employment.ref, comment: input.reference.trim(), besides: own.map((a) => a.id) }, ctx)
          made = await ctx.db.collection('absences').insert(data)
          booked++
        } catch (err) {
          skipped.push({ employment: employment.ref, reason: err instanceof Error ? err.message.slice(0, 200) : 'refused' })
          continue
        }
        // No sync of its own: the company leave's approval books the account once all of this is written.
        for (const a of own) {
          const outcome = await giveWay(ctx, a, made.id, input.startDate, input.endDate)
          split.push({ employment: employment.ref, absence: a.id, outcome })
          const vars = { ...periodVars(a), shutdown: inPeriod(made.startDate, made.endDate) }
          await tell(ctx, [person], a, outcome === 'covered' ? 'notifyLeaveCovered' : 'notifyLeaveSplit', vars)
        }
      }
      if (!page.next) break
      cursor = page.next
    }
    return { booked, skipped, split }
  },
)
