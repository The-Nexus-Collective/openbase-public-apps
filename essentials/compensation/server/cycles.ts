import { defineAction, defineTrigger, pageSize } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { BUDGET_BASES, CYCLE_KINDS, budgetOf, difference, filtersIssue, mayEdit, nextHolder, passes, percentOf, rateIssues, ratingLines, shareOf, suggestionOf, toMain, type BudgetBasis, type CycleFilters, type Ineligible, type Rates } from '../shared/cycles'
import { amountIssue, bandFor, cents, fromCents, fullTimeYearly, midOf, positionBetween, positionIn, effectiveYearly, type PayInterval, type Standing } from '../shared/pay'
import { cycleGaps, type GapMember } from '../shared/gap'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, formats, inEffect, nameOf, num, placesOf, quietly, text, type Item } from './hr'
import { pending, writeAgreed, type Agreed, type Written } from './writeback'
import { changeOfApproval } from './changes'
import { categoryOfJobs, reportApproved, reportOfApproval, reportRejected } from './gap'
import { minimumGroup } from './minimum'
import { conflict, forbidden, invalid, isHr, isPerson, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'

const STANDINGS = ['below', 'within', 'above'] as const

/** Whether the caller manages this cycle: HR (compensation) or a cycle manager HR named on it. */
async function managesCycle(ctx: Ctx, c: Rec<'cycles'>): Promise<boolean> {
  return (await isHr(ctx)) || (isPerson(ctx) && (c.managers ?? []).includes(ctx.user.id))
}

async function cycleOf(ctx: Ctx, id: string): Promise<Rec<'cycles'>> {
  const c = await ctx.db.collection('cycles').get(id)
  if (!c) throw notFound('Cycle')
  return c
}

const money = (v: unknown): Money | null => {
  const m = v as Money | null | undefined
  return m && typeof m.amount === 'string' && typeof m.currency === 'string' ? { amount: m.amount, currency: m.currency } : null
}

function checkAmount(m: Money | null | undefined, currency: string, field: string): Money | null {
  if (!m) return null
  const issue = amountIssue(m.amount, field)
  if (issue) throw invalid('An amount is not right', [issue])
  if (m.currency !== currency) throw invalid('Proposals are in the person’s pay currency', [`${field}: in ${currency}`])
  return { amount: fromCents(cents(m.amount)), currency }
}

/** "Your worksheet is open" no longer holds once the cycle closes: it counts as read for every manager told (OPEN-294). */
async function withdrawLaunchNotice(ctx: Ctx, cycle: string): Promise<void> {
  await quietly(() => ctx.notifications.withdraw({ key: launchKey(cycle) }), null)
}

const launchKey = (cycle: string) => `launch:${cycle}`

/** Every language's text of a string, for a notification in each reader's language. */
function everyLanguage(key: Key, vars: Record<string, string | number> = {}): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key, vars)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, t]) => [l, { title: t }])) }
}

export const cycleList = defineAction(
  app,
  {
    description: 'The review cycles the caller takes part in: every cycle for HR (compensation), the cycles they manage, and for supervisors the open cycles with people of theirs. With state, dates, currency and budget percent.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const cycles = await listAll(ctx, 'cycles')
    return {
      hr: await isHr(ctx),
      cycles: cycles
        .filter((c) => c.state !== 'archived')
        .map((c) => ({ id: c.id, name: c.name, kind: c.kind ?? 'review', state: c.state, currency: c.currency, budgetPercent: c.budgetPercent ?? 0, budgetAmount: c.budgetAmount ?? null, effectiveDate: c.effectiveDate ?? null, snapshotOn: c.snapshotOn ?? null, writtenAt: c.writtenAt ?? null }))
        .sort((a, b) => (b.snapshotOn ?? '9999').localeCompare(a.snapshotOn ?? '9999') || a.name.localeCompare(b.name)),
    }
  },
)

export const saveCycle = defineAction(
  app,
  {
    title: 'Save a review cycle',
    description:
      'Adds a compensation review cycle or a bonus round (one-time payments only) as a draft, or changes one: its kind, its name (unique), the legal entities it covers (empty: all), its currency and the rates HR types for other currencies (C9), the budget as a percent of base pay counted at full time or as paid, the default effective date, whether the result needs a sign-off in the Approvals app, the cycle managers who may edit every proposal and the viewers who read every row. Rates, the effective date and the viewers may change until the cycle is completed; the rest only while it is a draft. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      cycle: f.ref('cycles', { label: 'Cycle', description: 'Empty adds one.' }),
      name: f.string({ required: true, maxLength: 120, label: 'Name' }),
      legalEntities: f.json<string[]>({ label: 'Legal entities', description: 'legal-entity@1 refs; empty: all.' }),
      currency: f.string({ required: true, maxLength: 3, label: 'Currency' }),
      rates: f.json<Record<string, string>>({ label: 'Rates', description: '{ "PLN": "0.23" }: one unit of that currency in the cycle’s currency.' }),
      kind: f.enum(CYCLE_KINDS, { label: 'Kind', description: 'review (default) or bonus: one-time payments only.' }),
      budgetPercent: f.number({ required: true, min: 0, max: 50, label: 'Budget in percent' }),
      budgetAmount: f.string({ maxLength: 20, label: 'Budget as an amount', description: 'A total in the cycle’s currency, e.g. "120000.00"; set, the percent is not used.' }),
      filters: f.json<Record<string, unknown>>({ label: 'Who takes part', description: '{ relationships: relationship values, teams: team@1 refs, locations: location@1 refs, startedBy: day, unchangedSince: day } besides the legal entities.' }),
      budgetBasis: f.enum(BUDGET_BASES, { required: true, label: 'Budget counted on' }),
      effectiveDate: f.date({ required: true, label: 'Effective from' }),
      signOff: f.boolean({ label: 'Sign-off in the Approvals app' }),
      managers: f.people({ label: 'Cycle managers' }),
      viewers: f.people({ label: 'Cycle viewers', description: 'Read every row, pay included, and change nothing.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    const currency = input.currency.trim().toUpperCase()
    const rates = (input.rates ?? {}) as Record<string, unknown>
    const issues = [...(name ? [] : ['name: required']), ...(/^[A-Z]{3}$/.test(currency) ? [] : ['currency: its three-letter code']), ...rateIssues(rates, currency)]
    if (!Array.isArray(input.legalEntities ?? []) || (input.legalEntities ?? []).some((x) => typeof x !== 'string')) issues.push('legalEntities: a list of legal-entity@1 refs')
    const filterProblem = filtersIssue(input.filters)
    if (filterProblem) issues.push(filterProblem)
    const budgetAmount = input.budgetAmount?.trim() ? input.budgetAmount.trim().replace(',', '.') : null
    if (budgetAmount !== null && (amountIssue(budgetAmount, 'budgetAmount') || Number(budgetAmount) <= 0)) issues.push('budgetAmount: a positive amount with at most two decimals')
    if (issues.length) throw invalid('The cycle is not right', issues)
    const [same] = await ctx.db.collection('cycles').list({ where: { name: name! }, limit: 1 })
    if (same && same.id !== input.cycle) throw conflict(`A cycle named ${name} exists already`)
    const late = { rates: rates as Rates, effectiveDate: input.effectiveDate, viewers: input.viewers ?? [] }
    const all = { ...late, name: name!, legalEntities: input.legalEntities ?? [], currency, kind: input.kind ?? 'review', budgetPercent: input.budgetPercent, budgetAmount: budgetAmount === null ? null : fromCents(cents(budgetAmount)), filters: (input.filters as Record<string, unknown> | null | undefined) ?? null, budgetBasis: input.budgetBasis, signOff: input.signOff ?? false, managers: input.managers ?? [] }
    if (!input.cycle) return ctx.db.collection('cycles').insert({ ...all, state: 'draft' })
    const have = await cycleOf(ctx, input.cycle)
    if (have.state === 'draft') return ctx.db.collection('cycles').update(have.id, all)
    if (have.state === 'completed' || have.state === 'archived') throw conflict('A completed cycle stays as it was decided')
    if (all.name !== have.name || all.currency !== have.currency || all.budgetPercent !== have.budgetPercent || all.budgetBasis !== have.budgetBasis || (all.budgetAmount ?? null) !== (have.budgetAmount ?? null) || JSON.stringify(all.filters ?? null) !== JSON.stringify(have.filters ?? null) || all.kind !== (have.kind ?? 'review')) throw conflict('Once launched, only the rates and the effective date change')
    const rowsNow = await listAll(ctx, 'participants', { cycle: have.id })
    // New rates change what the cycle's base pay is in its currency, and so each worksheet's share of an amount budget.
    const saved = await ctx.db.collection('cycles').update(have.id, { ...late, ...(have.budgetAmount ? { budgetBase: baseOf(rowsNow, { ...have, rates: late.rates }) } : {}) })
    // Viewers read the rows through the copy on each row, so a change reaches them at once.
    for (const r of rowsNow) {
      const readers = readersOf(r.reviewers ?? [], late.viewers)
      if ([...(r.readers ?? [])].sort().join() !== [...readers].sort().join()) await ctx.db.collection('participants').update(r.id, { readers })
    }
    return saved
  },
)

export const deleteCycle = defineAction(
  app,
  {
    title: 'Delete or archive a review cycle',
    description: 'Deletes a draft cycle with its guidelines; a cycle that was launched is archived instead, so its decisions stay. HR (compensation).',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state === 'draft') {
      for (const g of await listAll(ctx, 'guidelines', { cycle: c.id })) await ctx.db.collection('guidelines').delete(g.id)
      await ctx.db.collection('cycles').delete(c.id)
      return { removed: c.id }
    }
    if (c.state === 'open' || c.state === 'inApproval') throw conflict('Close the cycle or wait for its sign-off before archiving it')
    await ctx.db.collection('cycles').update(c.id, { state: 'archived' })
    return { archived: c.id }
  },
)

export const saveGuideline = defineAction(
  app,
  {
    title: 'Save a guideline',
    description:
      'Adds or changes a guideline of a cycle: a raise in percent (−50 to 50) for everyone who meets its conditions, each optional: a legal entity, a location, a team, and where pay sits in the band (below, within, above). The suggestion for a person is the sum of the guidelines they meet. While the cycle is a draft or open. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      guideline: f.ref('guidelines', { label: 'Guideline', description: 'Empty adds one.' }),
      cycle: f.ref('cycles', { required: true, label: 'Cycle' }),
      legalEntity: f.string({ maxLength: 300, label: 'Legal entity' }),
      location: f.string({ maxLength: 300, label: 'Location' }),
      team: f.string({ maxLength: 300, label: 'Team' }),
      standing: f.enum(STANDINGS, { label: 'Where pay sits in the band' }),
      rating: f.string({ maxLength: 60, label: 'Rating', description: 'A performance rating as HR imports it, e.g. Exceeds.' }),
      percent: f.number({ required: true, min: -50, max: 50, label: 'Raise in percent' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'draft' && c.state !== 'open') throw conflict('Guidelines change only while the cycle is a draft or open')
    const values = { cycle: c.id, legalEntity: input.legalEntity || null, location: input.location || null, team: input.team || null, standing: input.standing ?? null, rating: trimmed(input.rating), percent: Math.round(input.percent * 100) / 100, managers: c.managers ?? [] }
    const saved = input.guideline ? await ctx.db.collection('guidelines').update(input.guideline, values) : await ctx.db.collection('guidelines').insert(values)
    if (c.state === 'open') await refreshSuggestions(ctx, c.id)
    return saved
  },
)

export const deleteGuideline = defineAction(
  app,
  {
    title: 'Delete a guideline',
    description: 'Removes a guideline while its cycle is a draft or open; the suggestions follow. HR (compensation).',
    effect: 'write',
    api: true,
    input: { guideline: f.ref('guidelines', { required: true, label: 'Guideline' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const g = await ctx.db.collection('guidelines').get(input.guideline)
    if (!g) throw notFound('Guideline')
    const c = await cycleOf(ctx, g.cycle)
    if (c.state !== 'draft' && c.state !== 'open') throw conflict('Guidelines change only while the cycle is a draft or open')
    await ctx.db.collection('guidelines').delete(g.id)
    if (c.state === 'open') await refreshSuggestions(ctx, c.id)
    return { removed: g.id }
  },
)

async function refreshSuggestions(ctx: Ctx, cycle: string): Promise<void> {
  const guides = await listAll(ctx, 'guidelines', { cycle })
  for (const r of await listAll(ctx, 'participants', { cycle })) {
    if (r.state === 'ineligible') continue
    const suggestion = suggestionOf({ legalEntity: r.legalEntity ?? null, location: r.location ?? null, team: r.team ?? null, standing: (r.standing as Standing | null) ?? null, rating: r.rating ?? null }, guides)
    if (suggestion !== (r.suggestion ?? 0)) await ctx.db.collection('participants').update(r.id, { suggestion })
  }
}

/** Who reads a row besides HR and the cycle managers: its manager chain while that may read it, and the cycle's viewers. */
const readersOf = (chain: readonly string[], viewers: readonly string[]): string[] => [...new Set([...chain, ...viewers])].slice(0, 500)

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

/**
 * The accounts above an employment in HR Core's reporting line, nearest first: the manager's account, their
 * manager's, and so on, through each manager's running employment; people without an account are passed over and a
 * loop ends the line.
 */
function chainOf(e: Item, byEmployee: Map<string, Item>, account: Map<string, string | null>): string[] {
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

export const launchCycle = defineAction(
  app,
  {
    title: 'Launch a review cycle',
    description:
      'Opens a draft cycle: takes a snapshot of everyone running in its legal entities today as HR Core shows them to the caller (base pay, working time, target bonus, job, band), works out each person’s manager chain, puts each one on their manager’s worksheet with the guidelines’ suggestion, and tells the managers. Who has no manager with an account, no pay the caller reads or an hourly wage without hours takes no part, with the reason. Supervisors see the pay of their people in the worksheet while the cycle is open (C7). HR (compensation) with HR Core’s pay right.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'draft') throw conflict('Only a draft cycle is launched')
    const [entities, employments, people, pay, time, components, bands, guides] = await Promise.all([
      everyOf(ctx, 'legal-entity@1'),
      everyOf(ctx, 'employment@1'),
      everyOf(ctx, 'employee@1'),
      everyOf(ctx, 'compensation@1'),
      everyOf(ctx, 'working-time@1'),
      everyOf(ctx, 'pay-component@1'),
      listAll(ctx, 'bands'),
      listAll(ctx, 'guidelines', { cycle: c.id }),
    ])
    const day = companyDay(entities.map((e) => ({ ref: e.ref, name: '', legalEntity: null, timeZone: text(e.timeZone), isDefault: e.isDefault === true, country: null, fullTimeHours: null, currency: null, establishment: null, collectiveBinding: 'none', worksCouncil: false })))
    const scope = new Set(c.legalEntities ?? [])
    const running = employments.filter((e) => runsOn(e, day))
    const byEmployee = new Map(running.map((e) => [text(e.employee) ?? '', e]))
    const person = new Map(people.map((p) => [p.ref, p]))
    const account = new Map(people.map((p) => [p.ref, text(p.account)]))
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
    const parts = group(components)
    const supervisors = new Set<string>()
    let eligible = 0
    const filters = (c.filters ?? null) as CycleFilters | null
    const lastChange = (employment: string) => (payBy.get(employment) ?? []).map((p) => text(p.validFrom) ?? '').filter((d) => d && d <= day).sort().at(-1) ?? null
    const taking = running.filter((x) => (!scope.size || scope.has(text(x.legalEntity) ?? '')) && passes(filters, { relationship: text(x.relationship), team: text(x.team), location: text(x.location), startDate: text(x.startDate) }, lastChange(x.ref)))
    const rows: Record<string, unknown>[] = []
    for (const e of taking) {
      const chain = chainOf(e, byEmployee, account)
      const base = inEffect(payBy.get(e.ref) ?? [], day)
      const hours = inEffect(timeBy.get(e.ref) ?? [], day)
      const amount = money(base?.amount)
      const interval = text(base?.interval) as PayInterval | null
      const paymentsPerYear = num(base?.paymentsPerYear)
      const h = { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) }
      const fullTime = amount && interval ? fullTimeYearly({ amount, interval, paymentsPerYear }, h) : null
      const effective = amount && interval ? effectiveYearly({ amount, interval, paymentsPerYear }, h) : null
      const reason: Ineligible | null = !chain.length ? 'noManager' : !amount || !interval ? 'noPay' : !fullTime || !effective ? 'noHours' : null
      const job = text(e.job)
      const band = job ? bandFor(bands, job, { legalEntity: text(e.legalEntity), location: text(e.location) }, day) : null
      const place = band && fullTime && fullTime.currency === band.min.currency ? positionIn(fullTime, band) : null
      const target = (parts.get(e.ref) ?? []).find((p) => text(p.kind) === 'target-bonus' && text(p.recurrence) !== 'once' && (text(p.validFrom) ?? '') <= day && (!text(p.validTo) || (text(p.validTo) as string) >= day))
      const row = {
        cycle: c.id,
        employment: e.ref,
        employee: text(e.employee) ?? '',
        name: nameOf(person.get(text(e.employee) ?? '')),
        jobTitle: text(e.jobTitle),
        job,
        legalEntity: text(e.legalEntity),
        location: text(e.location),
        team: text(e.team),
        chain,
        reviewers: reason ? [] : chain,
        holder: reason ? null : chain[0]!,
        state: reason ? 'ineligible' : 'proposing',
        reason,
        base: amount,
        interval,
        paymentsPerYear,
        weeklyHours: h.weeklyHours,
        fullTimeHours: h.fullTimeHours,
        fullTime,
        effective,
        payFrom: text(base?.validFrom),
        targetBonus: money(target?.amount),
        targetBonusRef: target?.ref ?? null,
        targetRecurrence: text(target?.recurrence),
        bandMin: band?.min ?? null,
        bandMid: band?.mid ?? null,
        bandMax: band?.max ?? null,
        position: place?.position ?? null,
        standing: place?.standing ?? null,
        suggestion: reason ? 0 : suggestionOf({ legalEntity: text(e.legalEntity), location: text(e.location), team: text(e.team), standing: place?.standing ?? null }, guides),
        effectiveDate: c.effectiveDate,
        cycleTeam: c.managers ?? [],
        readers: readersOf(reason ? [] : chain, c.viewers ?? []),
        personnelNumber: text(e.personnelNumber),
      }
      rows.push(row)
      if (!reason) {
        eligible++
        for (const s of chain) supervisors.add(s)
      }
    }
    await together(ctx, rows, (row) => ctx.db.collection('participants').insert(row as never))
    const participants = await listAll(ctx, 'participants', { cycle: c.id })
    const opened = await ctx.db.collection('cycles').update(c.id, { state: 'open', snapshotOn: day, launchedBy: ctx.user.id, supervisors: [...supervisors].slice(0, 500), budgetBase: baseOf(participants, c) })
    const holders = new Set(participants.flatMap((r) => (r.holder ? [r.holder] : [])))
    if (holders.size) {
      const words = everyLanguage('notifyWorksheet', { name: c.name })
      await quietly(() => ctx.notify({ to: [...holders].slice(0, 500), title: words.title, translations: words.translations, path: `/cycles/${c.id}`, key: launchKey(c.id), record: { collection: 'cycles', id: c.id } }), null)
    }
    return { id: opened.id, state: opened.state, eligible }
  },
)

/**
 * Whether someone may change a row: its manager chain from the holder up while the cycle is open and the row with a
 * manager (C6); HR and the cycle managers any row that is not approved, until the cycle is completed.
 */
function mayPropose(c: Rec<'cycles'>, r: Rec<'participants'>, me: string, manages: boolean): boolean {
  if (manages) return (c.state === 'open' || c.state === 'closed') && (r.state === 'proposing' || r.state === 'submitted')
  return c.state === 'open' && r.state === 'proposing' && mayEdit(r.chain ?? [], r.holder ?? null, me)
}

/** Whether a manager decided on a row: a proposal of any kind, or no change. */
const decided = (r: Rec<'participants'>) => Boolean(r.noChange || r.newBase || r.newJob || r.newTargetBonus || r.oneTime)

const TIMES_A_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

/**
 * What else a worksheet row shows: whether it is decided, the budget it takes in the cycle's currency, the FTE, the
 * band and compa-ratio, the day base pay last changed, and on-target earnings (full-time base and target bonus a
 * year) with the base share, today and as proposed.
 */
function worksheetFigures(r: Rec<'participants'>, c: Rec<'cycles'>, newFullTime: Money | null) {
  const fullTime = money(r.fullTime)
  const min = money(r.bandMin)
  const max = money(r.bandMax)
  const mid = money(r.bandMid)
  const basis = (c.budgetBasis ?? 'fullTime') as BudgetBasis
  const base = money(basis === 'fullTime' ? r.fullTime : r.effective)
  const newBase = money(r.newBase)
  const hours = { weeklyHours: r.weeklyHours ?? null, fullTimeHours: r.fullTimeHours ?? null }
  const yearly = newBase && r.interval ? (basis === 'fullTime' ? fullTimeYearly : effectiveYearly)({ amount: newBase, interval: r.interval as PayInterval, paymentsPerYear: r.paymentsPerYear ?? null }, hours) : null
  const increase = c.kind === 'bonus' ? money(r.oneTime) : base && yearly ? difference(base, yearly) : null
  const inMain = increase ? toMain(increase, c.currency, (c.rates ?? {}) as Rates) : null
  const yearOf = (m: Money | null) => (m ? cents(m.amount) * (TIMES_A_YEAR[r.targetRecurrence ?? 'yearly'] ?? 1) : 0)
  const ote = (pay: Money | null, target: Money | null) => (pay ? cents(pay.amount) + yearOf(target) : null)
  const oteNow = ote(fullTime, money(r.targetBonus))
  const oteNew = newFullTime || r.newTargetBonus ? ote(newFullTime ?? fullTime, money(r.newTargetBonus) ?? money(r.targetBonus)) : null
  const currency = fullTime?.currency ?? c.currency
  return {
    decided: decided(r),
    noChange: Boolean(r.noChange),
    impact: inMain === null ? null : { amount: fromCents(inMain), currency: c.currency },
    fte: r.weeklyHours && r.fullTimeHours ? Math.round((r.weeklyHours / r.fullTimeHours) * 1000) / 10 : null,
    bandMid: mid,
    compaRatio: fullTime && min && max ? Math.round((cents(fullTime.amount) / midOf({ min, mid, max })) * 1000) / 10 : null,
    lastChange: r.payFrom ?? null,
    ote: oteNow === null ? null : { amount: fromCents(oteNow), currency },
    newOte: oteNew === null ? null : { amount: fromCents(oteNew), currency },
    baseShare: oteNow && fullTime ? Math.round((cents(fullTime.amount) / oteNow) * 1000) / 10 : null,
  }
}

function rowView(r: Rec<'participants'>, c: Rec<'cycles'>, me: string, manages: boolean) {
  const base = money(r.base)
  const newBase = money(r.newBase)
  const proposed = newBase && base ? percentOf(base, newBase) : null
  const newFullTime = newBase && r.interval ? fullTimeYearly({ amount: newBase, interval: r.interval as PayInterval, paymentsPerYear: r.paymentsPerYear ?? null }, { weeklyHours: r.weeklyHours ?? null, fullTimeHours: r.fullTimeHours ?? null }) : null
  const editable = mayPropose(c, r, me, manages)
  return {
    id: r.id,
    employment: r.employment,
    name: r.name ?? '',
    personnelNumber: r.personnelNumber ?? null,
    rating: r.rating ?? null,
    jobTitle: r.jobTitle ?? null,
    job: r.job ?? null,
    legalEntity: r.legalEntity ?? null,
    state: r.state,
    reason: r.reason ?? null,
    holder: r.holder ?? null,
    chain: r.chain ?? [],
    base,
    interval: r.interval ?? null,
    fullTime: money(r.fullTime),
    position: r.position ?? null,
    standing: r.standing ?? null,
    bandMin: money(r.bandMin),
    bandMax: money(r.bandMax),
    suggestion: r.suggestion ?? 0,
    newBase,
    raisePercent: proposed,
    newFullTime,
    // Where the proposal puts the person in the band they are in today.
    newPosition: newFullTime && r.bandMin && r.bandMax ? positionBetween(cents(newFullTime.amount), cents((r.bandMin as Money).amount), cents((r.bandMax as Money).amount)) : null,
    ...worksheetFigures(r, c, newFullTime),
    newJob: r.newJob ?? null,
    targetBonus: money(r.targetBonus),
    newTargetBonus: money(r.newTargetBonus),
    oneTime: money(r.oneTime),
    effectiveDate: r.effectiveDate ?? c.effectiveDate ?? null,
    note: r.note ?? null,
    written: (r.written as Record<string, string> | null) ?? null,
    problem: r.problem ?? null,
    letter: r.letterFiled ? 'filed' : r.letterPending ? 'pending' : r.signState === 'sent' ? 'sent' : r.signState === 'signed' ? 'signed' : r.signState === 'declined' ? 'declined' : r.letter ? 'ready' : null,
    letterFrom: r.letterFrom ?? null,
    letterFile: r.signedLetter ?? r.letter ?? null,
    editable,
  }
}

/** What a set of rows spends of their budget, in the cycle's currency. */
/** The base pay of rows taking part, in cents of the cycle's currency, as the budget counts it. */
function baseOf(rows: readonly Rec<'participants'>[], c: Rec<'cycles'>): number {
  const basis = (c.budgetBasis ?? 'fullTime') as BudgetBasis
  const counted = rows.filter((r) => r.state !== 'ineligible').flatMap((r) => {
    const m = money(basis === 'fullTime' ? r.fullTime : r.effective)
    return m ? [{ base: m, increase: null }] : []
  })
  return budgetOf(counted, 100, c.currency, (c.rates ?? {}) as Rates).budget
}

function budgetView(rows: readonly Rec<'participants'>[], c: Rec<'cycles'>, all: readonly Rec<'participants'>[] = rows) {
  const basis = (c.budgetBasis ?? 'fullTime') as BudgetBasis
  const counted = rows
    .filter((r) => r.state !== 'ineligible')
    .flatMap((r) => {
      const base = money(basis === 'fullTime' ? r.fullTime : r.effective)
      if (!base) return []
      const newBase = money(r.newBase)
      const hours = { weeklyHours: r.weeklyHours ?? null, fullTimeHours: r.fullTimeHours ?? null }
      // A bonus round spends its one-time payments; a review the raise of base pay over a year.
      if (c.kind === 'bonus') return [{ base, increase: money(r.oneTime) }]
      const yearly = newBase && r.interval ? (basis === 'fullTime' ? fullTimeYearly : effectiveYearly)({ amount: newBase, interval: r.interval as PayInterval, paymentsPerYear: r.paymentsPerYear ?? null }, hours) : null
      return [{ base, increase: yearly ? difference(base, yearly) : null }]
    })
  const rates = (c.rates ?? {}) as Rates
  const b = budgetOf(counted, c.budgetPercent ?? 0, c.currency, rates)
  if (c.budgetAmount) {
    // A total amount: each set of rows gets its share by base pay among all the cycle's rows, counted at launch.
    b.budget = rows === all && c.budgetBase === undefined ? cents(c.budgetAmount) : shareOf(cents(c.budgetAmount), baseOf(rows, c), c.budgetBase ?? baseOf(all, c))
    b.left = b.budget - b.spent
  }
  return { currency: c.currency, budget: fromCents(b.budget), spent: fromCents(b.spent), left: fromCents(b.left), unconverted: b.unconverted, people: counted.length }
}

export const worksheet = defineAction(
  app,
  {
    description:
      'A cycle as the caller sees it: the cycle, the rows they may read (HR and cycle managers all, a supervisor the people below them while the cycle is open; once it is completed, the managers who read a person’s pay in HR Core that person’s row with the reward letter), each with current pay, band position, suggestion, proposal and whether the caller may change it, and the budget of those rows and of the rows the caller holds. Read without reading HR Core again.',
    effect: 'read',
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    const c = await cycleOf(ctx, input.cycle)
    const manages = await managesCycle(ctx, c)
    const rows = await listAll(ctx, 'participants', { cycle: c.id })
    const views = !manages && (c.viewers ?? []).includes(ctx.user.id) && c.state !== 'draft'
    // Once completed, the managers who read a person's pay in HR Core read the row with its letter (letterReaders).
    const visible = manages || views ? rows : rows.filter((r) => (r.reviewers ?? []).includes(ctx.user.id) || (c.state === 'completed' && (r.letterReaders ?? []).includes(ctx.user.id)))
    if (!manages && !visible.length) throw forbidden('This cycle has nobody of yours')
    const mine = visible.filter((r) => r.holder === ctx.user.id && r.state === 'proposing')
    const guides = manages ? await listAll(ctx, 'guidelines', { cycle: c.id }) : []
    return {
      cycle: { id: c.id, name: c.name, state: c.state, currency: c.currency, rates: c.rates ?? {}, budgetPercent: c.budgetPercent ?? 0, kind: c.kind ?? 'review', budgetAmount: c.budgetAmount ?? null, filters: c.filters ?? null, hiddenColumns: c.hiddenColumns ?? null, budgetBasis: c.budgetBasis ?? 'fullTime', effectiveDate: c.effectiveDate ?? null, signOff: Boolean(c.signOff), legalEntities: c.legalEntities ?? [], managers: c.managers ?? [], viewers: c.viewers ?? [], snapshotOn: c.snapshotOn ?? null, writtenAt: c.writtenAt ?? null, secondNeeded: Boolean(c.secondNeeded), letterHint: c.letterHint ?? null },
      templates: manages && c.state === 'completed' ? (await listAll(ctx, 'letterTemplates')).some((x) => x.template) : false,
      manages,
      views,
      soleProposer: manages && c.state === 'closed' ? await soleProposer(ctx, c.id, ctx.user.id) : false,
      guidelines: guides.map((g) => ({ id: g.id, legalEntity: g.legalEntity ?? null, location: g.location ?? null, team: g.team ?? null, standing: g.standing ?? null, rating: g.rating ?? null, percent: g.percent })),
      rows: visible.map((r) => rowView(r, c, ctx.user.id, manages)).sort((a, b) => a.name.localeCompare(b.name)),
      budget: budgetView(visible, c, rows),
      mine: { count: mine.length, budget: budgetView(mine, c, rows) },
      // HR and cycle managers see each worksheet's budget, to steer the cycle.
      holders: manages ? [...new Set(rows.filter((r) => r.state !== 'ineligible' && r.holder).map((r) => r.holder as string))].map((holder) => ({ holder, people: rows.filter((r) => r.holder === holder).length, budget: budgetView(rows.filter((r) => r.holder === holder), c, rows) })) : [],
    }
  },
)

export const propose = defineAction(
  app,
  {
    title: 'Propose a change',
    description:
      'Sets the proposal for one person: the new base pay per the same interval as today (or null), a new job of HR Core’s catalog for a promotion (C18), a new target bonus, a one-time payment, the effective date and a note. While the cycle is open, anyone in the person’s manager chain from the one holding the row upwards; HR and the cycle managers until the cycle is completed. Amounts are in the person’s pay currency.',
    effect: 'write',
    api: true,
    input: {
      participant: f.ref('participants', { required: true, label: 'Person in the cycle' }),
      newBase: f.money({ label: 'New base pay' }),
      newJob: f.string({ maxLength: 300, label: 'New job', description: 'A job@1 ref; null: no promotion.' }),
      newTargetBonus: f.money({ label: 'New target bonus' }),
      oneTime: f.money({ label: 'One-time payment' }),
      effectiveDate: f.date({ label: 'Effective from' }),
      note: f.text({ maxLength: 2000, label: 'Note' }),
      noChange: f.boolean({ label: 'No change', description: 'true: no change for this person; clears the proposal. Any proposal clears it.' }),
    },
  },
  async (input, ctx) => {
    const r = await ctx.db.collection('participants').get(input.participant)
    if (!r) throw notFound('Person in the cycle')
    const c = await cycleOf(ctx, r.cycle)
    const manages = await managesCycle(ctx, c)
    if (!['open', 'closed'].includes(c.state) || !['proposing', 'submitted'].includes(r.state)) throw conflict('Proposals change only until the cycle is completed')
    if (!mayPropose(c, r, ctx.user.id, manages)) throw forbidden('Only the manager holding this person’s row, those above them, HR and the cycle managers change it')
    const currency = money(r.base)?.currency ?? c.currency
    if (c.kind === 'bonus' && (input.newBase || input.newJob || input.newTargetBonus)) throw invalid('A bonus round proposes one-time payments only', ['oneTime'])
    const patch: Record<string, unknown> = {}
    if (input.newBase !== undefined) {
      const m = checkAmount(input.newBase as Money | null, currency, 'newBase')
      const base = money(r.base)
      if (m && base && cents(m.amount) < cents(base.amount)) throw invalid('A review does not lower base pay', ['newBase: at least the current base pay'])
      patch.newBase = m
    }
    if (input.newJob !== undefined) {
      if (input.newJob) {
        const job = await quietly(() => formats(ctx).get(input.newJob!), null)
        if (!job || (job.format && job.format !== 'job@1')) throw invalid('That is no job of HR Core’s catalog', ['newJob: a job@1 ref'])
        if (input.newJob === r.job) throw invalid('That is the person’s job already', ['newJob: another job'])
        patch.newJobName = text(job.name)
      } else patch.newJobName = null
      patch.newJob = input.newJob || null
    }
    if (input.newTargetBonus !== undefined) patch.newTargetBonus = checkAmount(input.newTargetBonus as Money | null, currency, 'newTargetBonus')
    if (input.oneTime !== undefined) patch.oneTime = checkAmount(input.oneTime as Money | null, currency, 'oneTime')
    if (input.effectiveDate !== undefined) patch.effectiveDate = input.effectiveDate ?? c.effectiveDate
    if (input.note !== undefined) patch.note = trimmed(input.note)
    if (input.noChange === true) Object.assign(patch, { newBase: null, newJob: null, newJobName: null, newTargetBonus: null, oneTime: null, noChange: true })
    else if (patch.newBase || patch.newJob || patch.newTargetBonus || patch.oneTime) patch.noChange = false
    const saved = await ctx.db.collection('participants').update(r.id, { ...patch, proposedBy: ctx.user.id })
    return rowView(saved, c, ctx.user.id, manages)
  },
)

export const submitWorksheet = defineAction(
  app,
  {
    title: 'Submit my worksheet',
    description:
      'Hands the rows the caller holds in an open cycle to the next manager up, once each has a proposal or no change, who reviews and may change them; from the top of the chain they go to HR. The caller then reads them but changes them no more. The next managers are told.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'open') throw conflict('Worksheets are submitted while the cycle is open')
    const mine = (await listAll(ctx, 'participants', { cycle: c.id })).filter((r) => r.holder === ctx.user.id && r.state === 'proposing')
    if (!mine.length) throw conflict('You hold no rows in this cycle')
    const open = mine.filter((r) => !decided(r)).length
    if (open) throw conflict(`Decide every row first: ${open} without a proposal or no change`, ['decide'])
    const next = new Set<string>()
    for (const r of mine) {
      const up = nextHolder(r.chain ?? [], ctx.user.id)
      await ctx.db.collection('participants').update(r.id, up ? { holder: up } : { holder: null, state: 'submitted' })
      if (up) next.add(up)
    }
    if (next.size) {
      const words = everyLanguage('notifyReview', { name: c.name })
      await quietly(() => ctx.notify({ to: [...next], title: words.title, translations: words.translations, path: `/cycles/${c.id}`, key: `review:${c.id}:${ctx.user.id}:${Date.now()}`, record: { collection: 'cycles', id: c.id } }), null)
    }
    return { submitted: mine.length, to: next.size ? [...next] : null }
  },
)

export const importRatings = defineAction(
  app,
  {
    title: 'Import performance ratings',
    description:
      'Gives the people of a cycle their performance rating from a list HR pastes or exports from a performance tool: one line per person, the personnel number (or the full name) and the rating, split by a semicolon, a comma or a tab. Ratings feed the guidelines that name one. Lines that match nobody come back by their first value. While the cycle is a draft or open (ratings land on rows once launched). HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      cycle: f.ref('cycles', { required: true, label: 'Cycle' }),
      text: f.text({ required: true, maxLength: 100000, label: 'Ratings', description: 'e.g. "1001;Exceeds" per line; a header line that matches nobody is ignored.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'open') throw conflict('Ratings are imported while the cycle is open, once its people are on the worksheets')
    const rows = (await listAll(ctx, 'participants', { cycle: c.id })).filter((r) => r.state !== 'ineligible')
    const key = (v: string) => v.trim().toLowerCase()
    const byNumber = new Map(rows.filter((r) => r.personnelNumber).map((r) => [key(r.personnelNumber!), r]))
    const byName = new Map(rows.map((r) => [key(r.name ?? ''), r]))
    const unmatched: string[] = []
    let rated = 0
    for (const line of ratingLines(input.text)) {
      const r = byNumber.get(key(line.person)) ?? byName.get(key(line.person))
      if (!r) {
        unmatched.push(line.person.slice(0, 80))
        continue
      }
      if (r.rating !== line.rating) await ctx.db.collection('participants').update(r.id, { rating: line.rating.slice(0, 60) })
      rated++
    }
    await refreshSuggestions(ctx, c.id)
    return { rated, unmatched: unmatched.slice(0, 50) }
  },
)

export const closeCycle = defineAction(
  app,
  {
    title: 'Close a review cycle',
    description:
      'Closes an open cycle to supervisors: rows not submitted yet go to HR as they are, and supervisors no longer read the cycle’s pay (C7). HR and the cycle managers check the result before completing it. HR (compensation) or a cycle manager.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    const c = await cycleOf(ctx, input.cycle)
    if (!(await managesCycle(ctx, c))) throw forbidden('Only HR and the cycle managers close a cycle')
    if (c.state !== 'open') throw conflict('Only an open cycle is closed')
    await together(ctx, await listAll(ctx, 'participants', { cycle: c.id }), (r) =>
      ctx.db.collection('participants').update(r.id, { reviewers: [], readers: readersOf([], c.viewers ?? []), ...(r.state === 'proposing' ? { holder: null, state: 'submitted' } : {}) }),
    )
    const closed = await ctx.db.collection('cycles').update(c.id, { state: 'closed' })
    await withdrawLaunchNotice(ctx, c.id)
    return closed
  },
)

type Approvals = {
  call(format: 'approval@1', action: 'request', input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<{ status: 'ok'; result: { id: string; state: string } } | { status: 'none' }>
  get(ref: string): Promise<Record<string, unknown> | null>
}

async function approveRows(ctx: Ctx, rows: readonly Rec<'participants'>[]): Promise<void> {
  await together(ctx, rows.filter((r) => r.state === 'submitted'), (r) => ctx.db.collection('participants').update(r.id, { state: 'approved' }))
}

export const completeCycle = defineAction(
  app,
  {
    title: 'Complete a review cycle',
    description:
      'Locks every proposal of a closed cycle. Where the cycle needs a sign-off, it waits for the Approvals app (approval@1, kind compensation-cycle), which Compensation asks as itself, and completes once approved; rejected, it is closed again for changes. Without the Approvals app it completes at once. HR (compensation).',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'closed') throw conflict('Only a closed cycle is completed')
    // The request goes out from askSignOff, as the app: Approvals learns which app asks only from a call as itself.
    if (c.signOff) return ctx.db.collection('cycles').update(c.id, { state: 'inApproval', approval: null, completedBy: ctx.user.id, secondNeeded: false })
    const rows = await listAll(ctx, 'participants', { cycle: c.id })
    if (proposedOnlyBy(rows, ctx.user.id)) throw forbidden('A second person in HR completes this cycle: every proposal in it is yours')
    return complete(ctx, c.id, rows)
  },
)

/** Four eyes: whether `person` made every proposal of a cycle, so completing it alone would approve only their own. */
async function soleProposer(ctx: Ctx, cycle: string, person: string): Promise<boolean> {
  return proposedOnlyBy(await listAll(ctx, 'participants', { cycle }), person)
}

function proposedOnlyBy(rows: readonly Rec<'participants'>[], person: string): boolean {
  const proposers = new Set(rows.filter((r) => r.newBase || r.newJob || r.newTargetBonus || r.oneTime).map((r) => r.proposedBy ?? null))
  return proposers.size === 1 && proposers.has(person)
}

/** Participants hold files, which `ctx.db.atomic` refuses: their writes go out together, a step at a time. */
async function together<T>(ctx: Ctx, items: readonly T[], write: (item: T) => Promise<unknown>): Promise<void> {
  const size = pageSize(ctx, 20)
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(write))
}

async function complete(ctx: Ctx, cycle: string, rows?: readonly Rec<'participants'>[]) {
  await approveRows(ctx, rows ?? (await listAll(ctx, 'participants', { cycle })))
  const done = await ctx.db.collection('cycles').update(cycle, { state: 'completed', completedAt: new Date().toISOString() })
  // Also for cycles closed before closing withdrew it.
  await withdrawLaunchNotice(ctx, cycle)
  return done
}

export const askSignOff = defineTrigger(
  app,
  { on: { collection: 'cycles', event: 'updated' }, as: 'app', description: 'Asks the Approvals app to sign off a cycle that waits for it; without the Approvals app the cycle completes at once' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const c = await ctx.db.collection('cycles').get(event.recordId)
    if (!c || c.state !== 'inApproval' || c.approval) return
    const rows = await listAll(ctx, 'participants', { cycle: c.id })
    const b = budgetView(rows, c)
    const title = everyLanguage('approvalTitle', { name: c.name })
    const line = (key: Key, value: string) => ({ label: strings.for(strings.source)(key), labels: strings.byLanguage(key), value })
    const by = c.completedBy ?? c.launchedBy ?? null
    if (!by) return complete(ctx, c.id).then(() => undefined)
    let asked: Awaited<ReturnType<Approvals['call']>>
    try {
      asked = await (ctx.formats as unknown as Approvals).call(
        'approval@1',
        'request',
        {
          subject: by,
          requestedBy: by,
          kind: 'compensation-cycle',
          target: `cycle:${c.id}`,
          title: title.title.slice(0, 200),
          titles: Object.fromEntries(Object.entries(title.translations).map(([l, t]) => [l, t.title.slice(0, 200)])),
          summary: [line('people', String(b.people)), line('budget', `${b.budget} ${b.currency}`), line('spent', `${b.spent} ${b.currency}`)],
        },
        { idempotencyKey: `cycle:${c.id}:${c.version}` },
      )
    } catch {
      // The same request still running, or Approvals refusing it: the cycle keeps waiting, never completes unsigned.
      return
    }
    if (asked.status === 'ok') await ctx.db.collection('cycles').update(c.id, { approval: asked.result.id })
    // Without the Approvals app the sign-off is a second person: whoever made every proposal does not complete it alone.
    else if (await soleProposer(ctx, c.id, by)) await ctx.db.collection('cycles').update(c.id, { state: 'closed', completedBy: null, secondNeeded: true })
    else await complete(ctx, c.id)
  },
)

async function cycleOfApproval(ctx: Ctx, ref: string): Promise<Rec<'cycles'> | null> {
  const [c] = await ctx.db.collection('cycles').list({ where: { approval: ref }, limit: 1 })
  return c && c.state === 'inApproval' ? c : null
}

export const cycleApproved = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Completes a cycle once its sign-off is approved in the Approvals app, approves a pay change outside a cycle, or confirms a gender pay gap report' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const c = await cycleOfApproval(ctx, event.ref)
    if (c) await complete(ctx, c.id)
    const change = c ? null : await changeOfApproval(ctx, event.ref)
    if (change) await ctx.db.collection('changes').update(change.id, { state: 'approved' })
    const report = c || change ? null : await reportOfApproval(ctx, event.ref)
    if (report) await reportApproved(ctx, report)
  },
)

export const cycleRejected = defineTrigger(
  app,
  { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Closes a cycle again for changes when its sign-off is rejected in the Approvals app, rejects a pay change outside a cycle, or makes a gender pay gap report a draft again' },
  async (event, ctx) => {
    if (event.kind !== 'contract') return
    const c = await cycleOfApproval(ctx, event.ref)
    if (c) await ctx.db.collection('cycles').update(c.id, { state: 'closed', approval: null })
    const change = c ? null : await changeOfApproval(ctx, event.ref)
    if (change) await ctx.db.collection('changes').update(change.id, { state: 'rejected' })
    const report = c || change ? null : await reportOfApproval(ctx, event.ref)
    if (report) await reportRejected(ctx, report)
  },
)

export const writeBack = defineAction(
  app,
  {
    title: 'Write the cycle back to HR Core',
    description:
      'Writes every approved change of a completed cycle into HR Core as the caller, through its keyed contract actions (C5): a promotion as org-assignment@1 changeJob, the new base pay as compensation@1 adjust (reason promotion or raise), a new target bonus as pay-component@1 add replacing the current one, a one-time payment as a bonus paid once; each from the row’s effective date. A row whose base pay HR changed in HR Core since the snapshot is not written and says so. Sent again it writes nothing twice. HR (compensation) with HR Core’s pay right.',
    effect: 'write',
    api: true,
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    if (c.state !== 'completed') throw conflict('Only a completed cycle is written back')
    let written = 0
    let problems = 0
    for (const r of await listAll(ctx, 'participants', { cycle: c.id })) {
      if (r.state !== 'approved') continue
      const agreed: Agreed = {
        employment: r.employment,
        payFrom: r.payFrom ?? null,
        interval: r.interval ?? null,
        paymentsPerYear: r.paymentsPerYear ?? null,
        newBase: money(r.newBase),
        newJob: r.newJob ?? null,
        newTargetBonus: money(r.newTargetBonus),
        targetBonusRef: r.targetBonusRef ?? null,
        targetRecurrence: r.targetRecurrence ?? null,
        oneTime: money(r.oneTime),
        effectiveDate: r.effectiveDate ?? c.effectiveDate ?? '',
      }
      const before = (r.written as Written | null) ?? {}
      if (!pending(agreed, before)) continue
      const { done, problem } = await writeAgreed(ctx, agreed, `cycle:${c.id}:${r.id}`, c.name, before)
      await ctx.db.collection('participants').update(r.id, { written: done, problem })
      if (problem) problems++
      else written++
    }
    if (!problems) await ctx.db.collection('cycles').update(c.id, { writtenAt: new Date().toISOString() })
    return { written, problems }
  },
)

export const saveWorksheetColumns = defineAction(
  app,
  {
    title: 'Choose the worksheet columns',
    description: 'Sets which worksheet columns everyone in a cycle sees: the keys of the columns left out. HR and the cycle managers.',
    effect: 'write',
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }), hidden: f.json<string[]>({ required: true, label: 'Columns left out', description: 'Column keys, e.g. ["fte", "compa"].' }) },
  },
  async (input, ctx) => {
    const c = await cycleOf(ctx, input.cycle)
    if (!(await managesCycle(ctx, c))) throw forbidden('HR and the cycle managers choose the columns')
    const hidden = input.hidden
    if (!Array.isArray(hidden) || hidden.some((k) => typeof k !== 'string' || k.length > 40) || hidden.length > 40) throw invalid('Columns are a list of column keys', ['hidden'])
    if (JSON.stringify([...(c.hiddenColumns ?? [])].sort()) === JSON.stringify([...hidden].sort())) return c
    return ctx.db.collection('cycles').update(c.id, { hiddenColumns: hidden })
  },
)

export const cycleGapCheck = defineAction(
  app,
  {
    title: 'Check the cycle for pay gaps',
    description: 'Before a cycle completes, whether its proposals widen the gap between women and men in base pay at full time in a category (§ 7 EntgTranspG): per category, and per currency where pay is in more than one, the mean gap before and after; a category with fewer than the pack’s minimum of women or men shows no figure. Gender is read from HR Core as the HR person and kept nowhere (C4); never in managers’ worksheets. HR (compensation) with HR Core’s personal-details right.',
    effect: 'read',
    input: { cycle: f.ref('cycles', { required: true, label: 'Cycle' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await cycleOf(ctx, input.cycle)
    const [rows, details, categoryOf, places] = await Promise.all([listAll(ctx, 'participants', { cycle: c.id }), everyOf(ctx, 'personal-details@1'), categoryOfJobs(ctx), placesOf(ctx)])
    const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', (text(d.gender) as GapMember['sex']) ?? null]))
    const day = companyDay(places.entities)
    const counted = rows.flatMap((r) => {
      const fullTime = money(r.fullTime)
      if (!fullTime || r.state === 'ineligible') return []
      const newBase = money(r.newBase)
      const base = money(r.base)
      // The proposal at full time, as the worksheet compares it: the same factor from pay as paid to a year at full time.
      const after = newBase && base && cents(base.amount) > 0 ? Math.round((cents(fullTime.amount) * cents(newBase.amount)) / cents(base.amount)) : cents(fullTime.amount)
      return [{ sex: sexOf.get(r.employee ?? '') ?? null, category: categoryOf.get(r.job ?? '') ?? (r.jobTitle ? `job:${r.jobTitle}` : null), before: cents(fullTime.amount), after, currency: fullTime.currency }]
    })
    // A gap compares within one currency: each category is compared per currency, never across currencies.
    const currencies = new Set(counted.map((x) => x.currency))
    const keyed = counted.map((x) => ({ ...x, category: x.category && currencies.size > 1 ? `${x.category}|${x.currency}` : x.category }))
    // The largest smallest group of the cycle's legal entities' country packs, so no group shows a figure any law hides.
    const scope = new Set(c.legalEntities ?? [])
    const min = Math.max(5, ...places.entities.filter((e) => !scope.size || scope.has(e.ref)).map((e) => minimumGroup(e.country, day)))
    return { day, min, categories: cycleGaps(keyed, min).map((g) => { const [category, currency] = g.category.split('|'); return { ...g, category: category!, currency: currency ?? null } }) }
  },
)
