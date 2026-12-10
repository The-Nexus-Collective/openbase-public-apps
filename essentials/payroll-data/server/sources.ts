import { createSettings, type Facts } from '../rules/core'
import { AREAS, type Area, type Values } from '../rules/fields'
import type { PayrollPack } from '../rules/payroll'
import { employeeOf, employmentsOfEntity, quietly, text, type ContractItem, type Employee, type Employment, type LegalEntity } from '../shared/hr'
import { valuesOn } from '../shared/master'
import { firstOf, inPool, lastOf, type AbsenceRow, type BasePay, type Component, type LeaveBalance, type Month, type PersonMonth, type SourceState, type TimeMonth } from '../shared/close'
import { reader, type Ctx, type Rec } from './model'

/**
 * Reads what the month close needs from the apps that hold it: HR Core (base
 * pay, pay components, personal details, working time), Leave
 * (`absence-payroll@1`) and Time (`time-month@1`). Each source answers, is
 * missing (no app holds it) or refuses (HR has not named Payroll data there
 * yet); the checklist names a source that did not answer instead of guessing.
 */

type Called = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }
type Formats = {
  list(format: string, query: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: ContractItem[]; next?: string | null }>
  call(format: string, action: string, input: Record<string, unknown>): Promise<Called>
}
const formats = (ctx: Ctx) => ctx.formats as unknown as Formats

const refusal = (err: unknown) => typeof err === 'object' && err !== null && 'status' in err && [401, 403].includes(Number((err as { status: unknown }).status))

/** Every item of a contract list, with what the holder answered. */
export async function listAll(ctx: Ctx, format: string, where: Record<string, string>, max = 1000): Promise<{ items: ContractItem[]; state: SourceState }> {
  const items: ContractItem[] = []
  let cursor: string | undefined
  try {
    for (let page = 0; page < Math.ceil(max / 100); page++) {
      const res = await formats(ctx).list(format, { where, limit: 100, ...(cursor ? { cursor } : {}) })
      items.push(...res.items.filter((i) => i.format === format))
      if (!res.next) break
      cursor = res.next
    }
    return { items, state: 'ok' }
  } catch (err) {
    return { items, state: refusal(err) ? 'refused' : 'none' }
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

function moneyOf(v: unknown): { amount: number; currency: string } | null {
  if (typeof v !== 'object' || v === null) return null
  const m = v as { amount?: unknown; currency?: unknown }
  const amount = num(m.amount)
  return amount !== null && typeof m.currency === 'string' ? { amount, currency: m.currency } : null
}

export function basePayOf(i: ContractItem): BasePay | null {
  const amount = moneyOf(i.amount)
  const interval = i.interval === 'month' || i.interval === 'year' || i.interval === 'hour' ? i.interval : null
  const validFrom = text(i.validFrom)
  if (!amount || !interval || !validFrom) return null
  return { validFrom, validTo: text(i.validTo), amount, interval, paymentsPerYear: num(i.paymentsPerYear) }
}

/** A target bonus is an agreed term, not a payment (HR Core's `target-bonus`, Compensation C10): what is paid out comes as a `bonus`. */
const UNPAID_KINDS = new Set(['target-bonus'])

export function componentOf(i: ContractItem): Component | null {
  const amount = moneyOf(i.amount)
  if (!amount || UNPAID_KINDS.has(text(i.kind) ?? '')) return null
  return { kind: text(i.kind) ?? 'other', name: text(i.name) ?? '', amount, recurrence: text(i.recurrence) ?? 'monthly', validFrom: text(i.validFrom), validTo: text(i.validTo) }
}

function absenceOf(i: Record<string, unknown>): AbsenceRow & { employment: string | null } {
  const counters = Array.isArray(i.counters) ? (i.counters as Record<string, unknown>[]) : []
  return {
    employment: text(i.employment),
    absence: String(i.absence ?? ''),
    type: text(i.type) ?? '',
    category: text(i.category) ?? 'other',
    unit: text(i.unit) ?? 'days',
    startDate: text(i.startDate) ?? '',
    endDate: text(i.endDate) ?? '',
    half: text(i.half),
    from: text(i.from) ?? '',
    to: text(i.to) ?? '',
    calendarDays: num(i.calendarDays) ?? 0,
    days: num(i.days) ?? 0,
    hours: num(i.hours) ?? 0,
    amount: num(i.amount),
    certificate: text(i.certificate),
    certificateKind: text(i.certificateKind),
    followsIllness: text(i.followsIllness),
    counters: counters.map((c) => ({ rule: text(c.rule) ?? '', used: num(c.used) ?? 0, limit: num(c.limit) ?? 0, unit: text(c.unit) ?? '', endsOn: text(c.endsOn) })),
  }
}

/** Leave's absences of a legal entity in a month, by employment (`absence-payroll@1` month, 500 a page). */
export async function absencesOf(ctx: Ctx, legalEntity: string, month: Month): Promise<{ byEmployment: Map<string, AbsenceRow[]>; state: SourceState }> {
  const byEmployment = new Map<string, AbsenceRow[]>()
  let cursor: string | null = null
  try {
    for (let page = 0; page < 20; page++) {
      const res = await formats(ctx).call('absence-payroll@1', 'month', { legalEntity, month, ...(cursor ? { cursor } : {}) })
      if (res.status === 'none') return { byEmployment, state: 'none' }
      for (const raw of (res.result.absences as Record<string, unknown>[] | undefined) ?? []) {
        const { employment, ...row } = absenceOf(raw)
        if (employment) byEmployment.set(employment, [...(byEmployment.get(employment) ?? []), row])
      }
      cursor = typeof res.result.next === 'string' ? res.result.next : null
      if (!cursor) break
    }
    return { byEmployment, state: 'ok' }
  } catch (err) {
    return { byEmployment, state: refusal(err) ? 'refused' : 'none' }
  }
}

/** Leave's figures at the exit: what is left and paid in lieu. */
export async function exitOf(ctx: Ctx, employment: string): Promise<PersonMonth['exit']> {
  try {
    const res = await formats(ctx).call('absence-payroll@1', 'exit', { employment })
    if (res.status !== 'ok') return null
    return { unit: text(res.result.unit) ?? 'days', left: num(res.result.left) ?? 0, inLieu: num(res.result.inLieu) ?? 0 }
  } catch {
    return null
  }
}

const namesOf = (e: Employee | null) => Object.fromEntries(Object.entries({ firstName: e?.firstName, lastName: e?.lastName, title: e?.title }).filter(([, v]) => v))

/**
 * What the reminder before the close tells HR without reading a personal detail (Till, 2026-12-04): how many people of
 * a legal entity lack personal details the country needs, and in Poland how many turn 26 in the month. HR Core's narrow
 * employment@1 questions answer an app reading as itself; the values stay with HR Core.
 */
export async function personalGaps(ctx: Ctx, entity: LegalEntity, month: Month, needed: readonly string[]): Promise<{ missing: number; turns26: number }> {
  const from = firstOf(month)
  const to = lastOf(month)
  const employments = (await employmentsOfEntity(reader(ctx), entity.ref)).filter((e) => (!e.startDate || e.startDate <= to) && (!e.exitDate || e.exitDate >= from))
  let missing = 0
  let turns26 = 0
  for (const e of employments) {
    if (needed.length) {
      const res = await quietly(() => formats(ctx).call('employment@1', 'missingPersonalDetails', { employment: e.ref, fields: [...needed] }), null)
      if (res?.status === 'ok' && Array.isArray(res.result.missing) && res.result.missing.length) missing++
    }
    if (entity.country === 'PL') {
      const res = await quietly(() => formats(ctx).call('employment@1', 'reachesAge', { employment: e.ref, age: 26, from, to }), null)
      if (res?.status === 'ok' && res.result.reached === false && res.result.reaches === true) turns26++
    }
  }
  return { missing, turns26 }
}

/** Leave's account of an employment at the end of `on` (`balance`): taken and left summed over its leave years. */
export async function balanceOf(ctx: Ctx, employment: string, on: string): Promise<LeaveBalance | null> {
  try {
    const res = await formats(ctx).call('absence-payroll@1', 'balance', { employment, on })
    if (res.status !== 'ok') return null
    const lines = Array.isArray(res.result.lines) ? (res.result.lines as Record<string, unknown>[]) : []
    const sum = (k: string) => Math.round(lines.reduce((t, l) => t + (num(l[k]) ?? 0), 0) * 100) / 100
    return { unit: text(res.result.unit) ?? 'days', on, available: num(res.result.available) ?? sum('left'), taken: sum('taken'), left: sum('left') }
  } catch {
    return null
  }
}

/** Time's month of each employment of a legal entity (`time-month@1`). */
export async function timeMonthsOf(ctx: Ctx, legalEntity: string, month: Month): Promise<{ byEmployment: Map<string, TimeMonth>; state: SourceState }> {
  const res = await listAll(ctx, 'time-month@1', { legalEntity, month }, 2000)
  const byEmployment = new Map<string, TimeMonth>()
  for (const i of res.items) {
    const employment = text(i.employment)
    if (!employment) continue
    const fields: Record<string, number | string | null> = {}
    for (const [k, v] of Object.entries(i)) if (typeof v === 'number') fields[k] = v
    byEmployment.set(employment, { ...fields, month, state: i.state === 'closed' ? 'closed' : 'open' } as TimeMonth)
  }
  return { byEmployment, state: res.state }
}

/** The hours of public holidays an employment would have worked in a span (§ 2 EFZG): HR Core's planned days (`working-time@1` personDays). */
export async function holidayHoursOf(ctx: Ctx, employment: string, from: string, to: string): Promise<number | null> {
  try {
    const res = await formats(ctx).call('working-time@1', 'personDays', { employment, from, to })
    if (res.status !== 'ok') return null
    const days = (res.result.days as { reason?: string; scheduled?: number }[] | undefined) ?? []
    return Math.round(days.filter((d) => d.reason === 'holiday').reduce((s, d) => s + (typeof d.scheduled === 'number' ? d.scheduled : 0), 0) * 100) / 100
  } catch {
    return null
  }
}

/** The facts the pack reads of an employment: its dates, relationship and working time from HR Core. */
export async function factsOf(ctx: Ctx, e: Employment, entity: LegalEntity, records: readonly { area: string; validFrom: string; values?: Values | null }[], employers?: readonly Rec<'employers'>[]): Promise<Facts> {
  const [wt, rows] = await Promise.all([listAll(ctx, 'working-time@1', { employment: e.ref }, 100), employers ?? ctx.db.collection('employers').list({ where: { legalEntity: entity.ref }, limit: 200 })])
  // The legal entity's last social security audit (PD47) is a setting the German retention reads.
  const audits = rows.filter((r) => typeof (r.values as Values | null)?.lastAuditOn === 'string').map((r) => ({ key: 'de.lastAuditOn', value: (r.values as Values).lastAuditOn as string, validFrom: r.validFrom }))
  return {
    employment: e.ref,
    legalEntity: entity.ref,
    country: entity.country,
    start: e.startDate ?? '2000-01-01',
    exit: e.exitDate,
    lastWorkingDay: null,
    relationship: e.relationship ?? 'employee',
    collectiveAgreement: null,
    workingTime: wt.items.map((w) => ({
      from: text(w.validFrom) ?? e.startDate ?? '2000-01-01',
      to: text(w.validTo),
      kind: (text(w.kind) ?? 'fixed') as Facts['workingTime'][number]['kind'],
      weeklyHours: num(w.weeklyHours) ?? 40,
      daysPerWeek: num(w.daysPerWeek) ?? 5,
      fte: num(w.fte) ?? 1,
      contractualLeave: num(w.leaveEntitlement),
    })),
    leaveSeniority: null,
    // A Polish employment first started before 2019 without ZUS OSW and RIA keeps its file 50 years (PL32): HR marks it in the category area.
    flags: valuesOn(records, 'category', e.startDate ?? '2000-01-01')?.values?.records50Years === true ? [{ kind: 'records-50-years', from: e.startDate ?? '2000-01-01', to: null }] : [],
    previous: {},
    settings: createSettings(audits),
  }
}

/** How many people of a month are read at once: enough to hide the round trips, few enough not to flood the platform. */
const PEOPLE_AT_ONCE = 8

export type Collected = {
  people: { person: PersonMonth; facts: Facts }[]
  sources: { leave: SourceState; time: SourceState; pay: SourceState; personal: SourceState }
}

/** Everyone the legal entity pays through payroll in a month, with the month's figures from every source. */
export async function collect(ctx: Ctx, input: { entity: LegalEntity; pack: PayrollPack; month: Month; timeMonth: Month; notOnPayroll: readonly string[]; records: readonly Rec<'records'>[]; answers: readonly Rec<'answers'>[] }): Promise<Collected> {
  const from = firstOf(input.month)
  const to = lastOf(input.month)
  const employments = (await employmentsOfEntity(reader(ctx), input.entity.ref)).filter(
    (e) => (!e.startDate || e.startDate <= to) && (!e.exitDate || e.exitDate >= from) && !input.notOnPayroll.includes(e.relationship ?? ''),
  )
  const [absences, times, employers] = await Promise.all([absencesOf(ctx, input.entity.ref, input.month), timeMonthsOf(ctx, input.entity.ref, input.timeMonth), ctx.db.collection('employers').list({ where: { legalEntity: input.entity.ref }, limit: 200 })])
  const sources = { leave: absences.state, time: times.state, pay: 'ok' as SourceState, personal: 'ok' as SourceState }
  // Each person's reads are independent: a few people at a time, each person's calls together (OPEN-237: a month took 40 s one call after another).
  const people = await inPool(employments, PEOPLE_AT_ONCE, async (e): Promise<Collected['people'][number]> => {
    const rows = input.records.filter((r) => r.employment === e.ref)
    const master: Partial<Record<Area, Values>> = {}
    for (const area of AREAS) {
      const v = valuesOn(rows, area, to)?.values
      if (v) master[area] = v as Values
    }
    const exiting = Boolean(e.exitDate && e.exitDate >= from && e.exitDate <= to)
    // Personal details reach only the person and HR (Till, 2026-12-04): read in the close an HR person runs, frozen into the month's figures.
    // The names and the title are employee@1's; personal-details@1 holds the rest.
    const [employee, org, pay, components, personal, exit, balance, facts] = await Promise.all([
      employeeOf(reader(ctx), e.employee),
      listAll(ctx, 'org-assignment@1', { employment: e.ref }, 100),
      listAll(ctx, 'compensation@1', { employment: e.ref }, 200),
      listAll(ctx, 'pay-component@1', { employment: e.ref }, 200),
      e.employee ? listAll(ctx, 'personal-details@1', { employee: e.employee }, 5) : Promise.resolve({ items: [] as ContractItem[], state: 'none' as SourceState }),
      exiting ? exitOf(ctx, e.ref) : Promise.resolve(null),
      balanceOf(ctx, e.ref, exiting && e.exitDate ? e.exitDate : to),
      factsOf(ctx, e, input.entity, rows, employers),
    ])
    if (pay.state !== 'ok') sources.pay = pay.state
    if (personal.state !== 'ok') sources.personal = personal.state
    const orgNow = org.items.filter((o) => (text(o.validFrom) ?? '') <= to && (!text(o.validTo) || text(o.validTo)! >= to)).sort((a, b) => (text(b.validFrom) ?? '').localeCompare(text(a.validFrom) ?? ''))[0]
    const costShares = Array.isArray(orgNow?.costShares) ? (orgNow!.costShares as unknown[]).filter((x): x is string => typeof x === 'string' && /=\d/.test(x)) : null
    const basePay = pay.items.map(basePayOf).filter((b): b is BasePay => b !== null)
    const hourly = basePay.some((b) => b.interval === 'hour' && b.validFrom <= to && (!b.validTo || b.validTo >= from))
    return {
      person: {
        employment: e.ref,
        employee: e.employee,
        person: employee?.account ?? null,
        name: employee?.name ?? '',
        personnelNumber: e.personnelNumber,
        relationship: e.relationship,
        startDate: e.startDate,
        exitDate: e.exitDate,
        costCenter: (orgNow && text(orgNow.costCenter)) ?? e.costCenter,
        costShares: costShares?.length ? costShares : null,
        exitType: e.exitType,
        master,
        basePay,
        holidayHours: hourly ? await holidayHoursOf(ctx, e.ref, from, to) : null,
        components: components.items.map(componentOf).filter((c): c is Component => c !== null),
        absences: absences.byEmployment.get(e.ref) ?? [],
        time: times.byEmployment.get(e.ref) ?? null,
        exit,
        balance,
        personal: personal.items[0] ? { ...namesOf(employee), ...Object.fromEntries(Object.entries(personal.items[0]).filter(([k, v]) => !['ref', 'format', 'state', 'employee'].includes(k) && v !== null && v !== '')) } : null,
        answers: Object.fromEntries(input.answers.filter((a) => a.employment === e.ref).map((a) => [a.absence, (a.values ?? {}) as Values])),
        changes: rows.filter((r) => r.validFrom >= from && r.validFrom <= to).map((r) => ({ area: r.area, validFrom: r.validFrom })),
      },
      facts,
    }
  })
  return { people: people.sort((a, b) => (a.person.personnelNumber ?? '').localeCompare(b.person.personnelNumber ?? '', undefined, { numeric: true }) || a.person.name.localeCompare(b.person.name)), sources }
}
