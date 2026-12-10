import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { percentOf } from '../shared/cycles'
import { amountIssue, bandFor, cents, fromCents, fullTimeYearly, positionIn, type PayInterval } from '../shared/pay'
import { strings } from '../shared/strings'
import { companyDay, everyOf, formats, inEffect, jobsOf, nameOf, num, placesOf, quietly, text, type Item } from './hr'
import { conflict, forbidden, invalid, isHr, isPerson, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'
import { pending, writeAgreed, type Written } from './writeback'

const money = (v: unknown): Money | null => {
  const m = v as Money | null | undefined
  return m && typeof m.amount === 'string' && typeof m.currency === 'string' ? { amount: m.amount, currency: m.currency } : null
}

/** The accounts above an employment in HR Core's reporting line, nearest first (as a cycle's launch reads them). */
async function chainOf(ctx: Ctx, e: Item, day: string): Promise<string[]> {
  const [employments, people] = await Promise.all([everyOf(ctx, 'employment@1'), everyOf(ctx, 'employee@1')])
  const running = employments.filter((x) => (text(x.startDate) ?? '9999') <= day && (!text(x.exitDate) || (text(x.exitDate) as string) >= day))
  const byEmployee = new Map(running.map((x) => [text(x.employee) ?? '', x]))
  const account = new Map(people.map((p) => [p.ref, text(p.account)]))
  const out: string[] = []
  const seen = new Set<string>()
  let next = text(e.manager)
  while (next && !seen.has(next) && seen.size < 12) {
    seen.add(next)
    const acc = account.get(next)
    if (acc && !out.includes(acc)) out.push(acc)
    next = text(byEmployee.get(next)?.manager)
  }
  return out
}

function view(c: Rec<'changes'>, me: string, hr: boolean) {
  const base = money(c.base)
  const newBase = money(c.newBase)
  return {
    id: c.id,
    name: c.name ?? '',
    jobTitle: c.jobTitle ?? null,
    state: c.state,
    requestedBy: c.requestedBy ?? null,
    base,
    interval: c.interval ?? null,
    fullTime: money(c.fullTime),
    position: c.position ?? null,
    newBase,
    raisePercent: base && newBase ? percentOf(base, newBase) : null,
    newJob: c.newJob ?? null,
    newJobName: c.newJobName ?? null,
    targetBonus: money(c.targetBonus),
    newTargetBonus: money(c.newTargetBonus),
    oneTime: money(c.oneTime),
    effectiveDate: c.effectiveDate,
    note: c.note ?? null,
    problem: c.problem ?? null,
    written: (c.written as Written | null) ?? null,
    mayWithdraw: (c.state === 'inApproval' || c.state === 'toCheck' || c.state === 'approved') && (hr || c.requestedBy === me),
    mayWrite: hr && (c.state === 'approved' || c.state === 'toCheck') && c.requestedBy !== me,
  }
}

export const changeList = defineAction(
  app,
  {
    description: 'Pay changes outside a cycle: every one for HR (compensation), the ones they asked for for everyone else, newest first, with the pay as it was when asked, the change and its state.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const rows = await listAll(ctx, 'changes')
    return { hr, changes: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((c) => view(c, ctx.user.id, hr)) }
  },
)

export const changeCandidates = defineAction(
  app,
  {
    description: 'The people the caller may ask a pay change for: everyone running for HR (compensation), the people below them in HR Core’s reporting line for a manager; each with whether the caller reads their pay in HR Core.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    if (!isPerson(ctx)) throw forbidden('A person asks for a pay change')
    const hr = await isHr(ctx)
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const [employments, people, pay] = await Promise.all([everyOf(ctx, 'employment@1'), everyOf(ctx, 'employee@1'), everyOf(ctx, 'compensation@1')])
    const running = employments.filter((x) => (text(x.startDate) ?? '9999') <= day && (!text(x.exitDate) || (text(x.exitDate) as string) >= day))
    const person = new Map(people.map((p) => [p.ref, p]))
    const currencyOf = new Map(pay.map((p) => [text(p.employment), money(p.amount)?.currency ?? null]))
    const mine: Item[] = []
    for (const e of running) if (hr || (await chainOf(ctx, e, day)).includes(ctx.user.id)) mine.push(e)
    return {
      today: day,
      jobs: (await jobsOf(ctx)).map((j) => ({ ref: j.ref, name: j.name })),
      people: mine
        .map((e) => ({ employment: e.ref, name: nameOf(person.get(text(e.employee) ?? '')), jobTitle: text(e.jobTitle), job: text(e.job), payVisible: currencyOf.has(e.ref), currency: currencyOf.get(e.ref) ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }
  },
)

function checkMoney(m: Money | null | undefined, currency: string, field: string): Money | null {
  if (!m) return null
  const issue = amountIssue(m.amount, field)
  if (issue) throw invalid('An amount is not right', [issue])
  if (m.currency !== currency) throw invalid('A change is in the person’s pay currency', [`${field}: in ${currency}`])
  return { amount: fromCents(cents(m.amount)), currency }
}

export const requestChange = defineAction(
  app,
  {
    title: 'Ask for a pay change',
    description:
      'Asks for a pay change of one person outside a review cycle (C8): a new base pay per today’s interval, a promotion to another job of HR Core’s catalog, a new target bonus or a one-time payment, from a day, with a note. HR (compensation), or a manager above the person in HR Core’s reporting line who reads their pay there. Compensation keeps the pay as it is today, asks the Approvals app (approval@1, kind compensation-change) as itself, and without it the change is approved at once; HR then writes it to HR Core.',
    effect: 'write',
    api: true,
    input: {
      employment: f.string({ required: true, maxLength: 300, label: 'Employment', description: 'The employment@1 ref.' }),
      newBase: f.money({ label: 'New base pay' }),
      newJob: f.string({ maxLength: 300, label: 'New job', description: 'A job@1 ref.' }),
      newTargetBonus: f.money({ label: 'New target bonus' }),
      oneTime: f.money({ label: 'One-time payment' }),
      effectiveDate: f.date({ required: true, label: 'Effective from' }),
      note: f.text({ maxLength: 2000, label: 'Why' }),
    },
  },
  async (input, ctx) => {
    if (!isPerson(ctx)) throw forbidden('A person asks for a pay change')
    const e = await quietly(() => formats(ctx).get(input.employment), null)
    if (!e || (e.format && e.format !== 'employment@1')) throw notFound('Employment')
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const hr = await isHr(ctx)
    if (!hr && !(await chainOf(ctx, e, day)).includes(ctx.user.id)) throw forbidden('Only HR and the managers above the person ask for a change of their pay')
    const [pay, time, parts, bands, person] = await Promise.all([
      everyOf(ctx, 'compensation@1', { employment: e.ref }),
      everyOf(ctx, 'working-time@1', { employment: e.ref }),
      everyOf(ctx, 'pay-component@1', { employment: e.ref }),
      listAll(ctx, 'bands'),
      quietly(() => formats(ctx).get(text(e.employee) ?? ''), null),
    ])
    const base = inEffect(pay, day)
    const amount = money(base?.amount)
    const interval = text(base?.interval) as PayInterval | null
    if (!amount || !interval) throw forbidden('You see no pay of this person in HR Core, so you cannot ask to change it')
    const newBase = checkMoney(input.newBase as Money | null | undefined, amount.currency, 'newBase')
    if (newBase && cents(newBase.amount) < cents(amount.amount)) throw invalid('A raise does not lower base pay', ['newBase: at least the current base pay'])
    let newJobName: string | null = null
    if (input.newJob) {
      const job = await quietly(() => formats(ctx).get(input.newJob!), null)
      if (!job || (job.format && job.format !== 'job@1')) throw invalid('That is no job of HR Core’s catalog', ['newJob: a job@1 ref'])
      if (input.newJob === text(e.job)) throw invalid('That is the person’s job already', ['newJob: another job'])
      newJobName = text(job.name)
    }
    const newTargetBonus = checkMoney(input.newTargetBonus as Money | null | undefined, amount.currency, 'newTargetBonus')
    const oneTime = checkMoney(input.oneTime as Money | null | undefined, amount.currency, 'oneTime')
    if (!newBase && !input.newJob && !newTargetBonus && !oneTime) throw invalid('Say what changes', ['newBase, newJob, newTargetBonus or oneTime'])
    const hours = inEffect(time, day)
    const paymentsPerYear = num(base?.paymentsPerYear)
    const fullTime = fullTimeYearly({ amount, interval, paymentsPerYear }, { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) })
    const job = text(e.job)
    const band = job ? bandFor(bands, job, { legalEntity: text(e.legalEntity), location: text(e.location) }, day) : null
    const place = band && fullTime && fullTime.currency === band.min.currency ? positionIn(fullTime, band) : null
    const target = parts.find((p) => text(p.kind) === 'target-bonus' && text(p.recurrence) !== 'once' && (text(p.validFrom) ?? '') <= day && (!text(p.validTo) || (text(p.validTo) as string) >= day))
    const saved = await ctx.db.collection('changes').insert({
      employment: e.ref,
      employee: text(e.employee),
      name: nameOf(person),
      subject: text(person?.account),
      jobTitle: text(e.jobTitle),
      job,
      legalEntity: text(e.legalEntity),
      requestedBy: ctx.user.id,
      readers: [ctx.user.id],
      state: 'inApproval',
      base: amount,
      interval,
      paymentsPerYear,
      fullTime,
      payFrom: text(base?.validFrom),
      position: place?.position ?? null,
      outsideBand: place ? place.standing !== 'within' : null,
      targetBonus: money(target?.amount),
      targetBonusRef: target?.ref ?? null,
      targetRecurrence: text(target?.recurrence),
      newBase,
      newJob: input.newJob || null,
      newJobName,
      newTargetBonus,
      oneTime,
      effectiveDate: input.effectiveDate,
      note: trimmed(input.note),
    })
    return view(saved, ctx.user.id, hr)
  },
)

type Approvals = {
  call(format: 'approval@1', action: 'request' | 'withdraw', input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<{ status: 'ok'; result: { id: string; state: string } } | { status: 'none' }>
}

export const askChangeApproval = defineTrigger(
  app,
  { on: { collection: 'changes', event: 'created' }, as: 'app', description: 'Asks the Approvals app about a pay change outside a cycle; without it the change is approved at once' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const c = await ctx.db.collection('changes').get(event.recordId)
    if (!c || c.state !== 'inApproval' || c.approval) return
    const t = (l: string) => strings.for(l)
    const base = money(c.base)
    const newBase = money(c.newBase)
    const raise = base && newBase ? percentOf(base, newBase) : null
    const line = (key: 'raise' | 'newBase' | 'promotion' | 'oneTime' | 'newTargetBonus' | 'effectiveFrom', value: string) => ({ label: t(strings.source)(key), labels: strings.byLanguage(key), value })
    const summary = [
      ...(newBase ? [line('newBase', `${newBase.amount} ${newBase.currency}`), line('raise', `${raise ?? 0} %`)] : []),
      ...(c.newJobName ? [line('promotion', c.newJobName)] : []),
      ...(c.newTargetBonus ? [line('newTargetBonus', `${money(c.newTargetBonus)!.amount} ${money(c.newTargetBonus)!.currency}`)] : []),
      ...(c.oneTime ? [line('oneTime', `${money(c.oneTime)!.amount} ${money(c.oneTime)!.currency}`)] : []),
      line('effectiveFrom', c.effectiveDate),
    ]
    const titles = Object.fromEntries(strings.languages.map((l) => [l, t(l)('approvalChangeTitle', { name: c.name ?? '' }).slice(0, 200)]))
    let asked: Awaited<ReturnType<Approvals['call']>>
    try {
      asked = await (ctx.formats as unknown as Approvals).call(
        'approval@1',
        'request',
        {
          subject: c.subject ?? c.requestedBy,
          requestedBy: c.requestedBy,
          kind: 'compensation-change',
          target: `change:${c.id}`,
          title: titles[strings.source] ?? '',
          titles,
          summary: summary.map((s) => ({ ...s, confidential: true })),
          attributes: { raisePercent: raise ?? 0, promotion: c.newJob ? 'yes' : 'no', outsideBand: c.outsideBand ? 'yes' : 'no' },
          records: [c.employment],
        },
        { idempotencyKey: `change:${c.id}` },
      )
    } catch {
      return
    }
    if (asked.status === 'ok') await ctx.db.collection('changes').update(c.id, { approval: asked.result.id })
    else await ctx.db.collection('changes').update(c.id, { state: 'toCheck' })
  },
)

/** The change an approval of the Approvals app is about, while it waits for it. */
export async function changeOfApproval(ctx: Ctx, ref: string): Promise<Rec<'changes'> | null> {
  const [c] = await ctx.db.collection('changes').list({ where: { approval: ref }, limit: 1 })
  return c && c.state === 'inApproval' ? c : null
}

export const withdrawChange = defineAction(
  app,
  {
    title: 'Withdraw a pay change',
    description: 'Takes back a pay change that is waiting for approval or approved and not yet written; the request in the Approvals app is withdrawn too. Whoever asked, or HR (compensation).',
    effect: 'write',
    api: true,
    input: { change: f.ref('changes', { required: true, label: 'Pay change' }) },
  },
  async (input, ctx) => {
    const c = await ctx.db.collection('changes').get(input.change)
    if (!c) throw notFound('Pay change')
    if (!(await isHr(ctx)) && c.requestedBy !== ctx.user.id) throw forbidden('Only whoever asked and HR withdraw a pay change')
    if (c.state !== 'inApproval' && c.state !== 'toCheck' && c.state !== 'approved') throw conflict('Only a change waiting for approval or approved is withdrawn')
    if (c.approval) await quietly(() => (ctx.formats as unknown as Approvals).call('approval@1', 'withdraw', { approval: c.approval }, { idempotencyKey: `withdraw:${c.id}` }), null)
    return view(await ctx.db.collection('changes').update(c.id, { state: 'withdrawn' }), ctx.user.id, await isHr(ctx))
  },
)

export const writeChange = defineAction(
  app,
  {
    title: 'Write a pay change to HR Core',
    description:
      'Writes an approved pay change into HR Core as the caller through its keyed actions (C5), as a cycle does. Four eyes: never by whoever asked for it; without the Approvals app, writing it is the second person’s check. a promotion, the base pay, a target bonus replacing the current one, a one-time bonus, from the change’s day. If HR changed the base pay in HR Core since it was asked, the change says so and writes nothing of it. Sent again it writes nothing twice. HR (compensation) with HR Core’s pay right.',
    effect: 'write',
    api: true,
    input: { change: f.ref('changes', { required: true, label: 'Pay change' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('changes').get(input.change)
    if (!c) throw notFound('Pay change')
    if (c.state !== 'approved' && c.state !== 'toCheck') throw conflict('Only an approved change, or one waiting for a second person, is written to HR Core')
    // Four eyes: whoever asked never writes their own change, with or without the Approvals app.
    if (c.requestedBy === ctx.user.id) throw forbidden('A second person in HR writes this change; whoever asked for it never does')
    const agreed = {
      employment: c.employment,
      payFrom: c.payFrom ?? null,
      interval: c.interval ?? null,
      paymentsPerYear: c.paymentsPerYear ?? null,
      newBase: money(c.newBase),
      newJob: c.newJob ?? null,
      newTargetBonus: money(c.newTargetBonus),
      targetBonusRef: c.targetBonusRef ?? null,
      targetRecurrence: c.targetRecurrence ?? null,
      oneTime: money(c.oneTime),
      effectiveDate: c.effectiveDate,
    }
    const before = (c.written as Written | null) ?? {}
    const { done, problem } = pending(agreed, before) ? await writeAgreed(ctx, agreed, `change:${c.id}`, c.note ?? c.name ?? '', before) : { done: before, problem: null }
    const saved = await ctx.db.collection('changes').update(c.id, { written: done, problem, ...(problem ? {} : { state: 'written' }) })
    return view(saved, ctx.user.id, true)
  },
)
