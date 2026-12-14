import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { allEmploymentsOfPerson, employeeOf, employmentByRef, employmentsOfEntity, legalEntityOf, type Employee, type Employment, type LegalEntity } from '../shared/hr'
import { valuesOn } from '../shared/master'
import { settingsOn } from '../shared/settings'
import { isDay } from '../rules/core'
import { AREAS, checkValues, maskIban, merge, missing, type Area, type FieldDef, type Values } from '../rules/fields'
import type { PayrollPack } from '../rules/payroll'
import { payrollPackFor } from '../rules/registry'
import { canPayroll, forbidden, invalid, notFound, reader, requireAdmin, requirePayrollFor, scopeOf, type Ctx, type Rec } from './model'
import { fileIntoPersonnelFile, proofTitle } from './personnel-file'
import { todayOfEmployment, todayOfLegalEntity, zonesOf } from './zones'

/** An employment with what Payroll data needs around it: the person, the legal entity and its country pack. */
export type Subject = { employment: Employment; employee: Employee | null; entity: LegalEntity; pack: PayrollPack }

/**
 * A legal entity as HR Core shares it with the caller, or null when it does not: HR Core refused or does not know it.
 * Any other failure is no "not found": it goes on with the reason, so payroll learns why a month cannot close (OPEN-240).
 */
export async function legalEntityByRef(ctx: Ctx, ref: string | null): Promise<LegalEntity | null> {
  if (!ref) return null
  const item = await readOrRefused(() => reader(ctx).get(ref), null)
  if (item?.format === 'legal-entity@1') return legalEntityOf(item)
  // The test bed saw get answer nothing where the list of the same contract had the legal entity (OPEN-240): the list decides then.
  let cursor: string | undefined
  for (let page = 0; page < 5; page++) {
    const res = await readOrRefused(() => reader(ctx).list('legal-entity@1', { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    const found = res.items.find((i) => i.ref === ref && i.format === 'legal-entity@1')
    if (found) return legalEntityOf(found)
    if (!res.next) break
    cursor = res.next
  }
  return null
}

/** A read of HR Core where its refusal means "not shared with you"; a failure says what HR Core answered. */
async function readOrRefused<T>(work: () => Promise<T>, refused: T): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof OpenBaseError && (err.status === 403 || err.status === 404)) return refused
    const status = err instanceof OpenBaseError && err.status >= 400 ? err.status : 503
    const reason = err instanceof Error ? err.message : String(err)
    throw new OpenBaseError(status, err instanceof OpenBaseError ? err.code : 'unavailable', `HR Core’s legal entity could not be read: ${reason}`.slice(0, 500))
  }
}

/** The employment as HR Core shares it with the caller, or 404. */
export async function subjectOf(ctx: Ctx, ref: string): Promise<Subject> {
  const employment = await employmentByRef(reader(ctx), ref)
  const entity = employment ? await legalEntityByRef(ctx, employment.legalEntity) : null
  if (!employment || !entity) throw notFound('Employment')
  return { employment, employee: await employeeOf(reader(ctx), employment.employee), entity, pack: payrollPackFor(entity.country) }
}

/** Whether the caller is the person of the employment. */
export const isSelf = (ctx: Ctx, s: Subject): boolean => Boolean(s.employee?.account && s.employee.account === ctx.user.id && !ctx.user.app)

/** The person reads their own payroll data; the payroll roles everyone's. */
export async function requireSelfOrPayroll(ctx: Ctx, s: Subject): Promise<void> {
  if (isSelf(ctx, s)) return
  if (!(await canPayroll(ctx, s.entity.ref))) throw forbidden('Only the person and payroll of the legal entity read payroll master data')
}

export async function rowsOf(ctx: Ctx, employment: string): Promise<Rec<'records'>[]> {
  return ctx.db.collection('records').list({ where: { employment }, limit: 1000 })
}

const fieldsOf = (pack: PayrollPack, area: Area): readonly FieldDef[] => pack.fields[area]

/** Every required field still empty, as `area.field`, on a day: what the close checks per person. */
export function missingOf(pack: PayrollPack, rows: readonly { area: string; validFrom: string; values?: Record<string, unknown> | null }[], on: string): string[] {
  return AREAS.flatMap((area) => missing(fieldsOf(pack, area), (valuesOn(rows, area, on)?.values ?? {}) as Values).map((k) => `${area}.${k}`))
}

/**
 * Writes the values of an area from a day: the change merged into what is in
 * force that day, kept as the row of that day (the same day again replaces
 * it). Answers the row.
 */
type Extra = { source: Rec<'records'>['source']; proposal?: string | null; note?: string | null; document?: unknown }

/** The record a change of an area from a day makes, merged into the rows the employment has, and the row of that day it replaces. */
export function areaRecord(s: Subject, rows: readonly Rec<'records'>[], area: Area, validFrom: string, change: Values, extra: Extra, team: Rec<'records'>['team']) {
  const before = (valuesOn(rows as Rec<'records'>[], area, validFrom)?.values ?? {}) as Values
  const values = merge(fieldsOf(s.pack, area), before, change)
  const data = {
    person: s.employee?.account ?? null,
    employee: s.employee?.ref ?? s.employment.employee ?? '',
    employment: s.employment.ref,
    legalEntity: s.entity.ref,
    country: s.entity.country,
    area,
    validFrom,
    values,
    source: extra.source,
    proposal: extra.proposal ?? null,
    note: extra.note?.trim() || null,
    team,
    ...(extra.document ? { document: extra.document as never } : {}),
  }
  return { data, same: rows.find((r) => r.area === area && r.validFrom === validFrom) ?? null }
}

export async function writeArea(ctx: Ctx, s: Subject, area: Area, validFrom: string, change: Values, extra: Extra): Promise<Rec<'records'>> {
  const rows = await rowsOf(ctx, s.employment.ref)
  const { data, same } = areaRecord(s, rows, area, validFrom, change, extra, (await scopeOf(ctx, s.entity.ref)).team)
  const row = same ? await ctx.db.collection('records').update(same.id, { ...data, ...(extra.document ? { filed: null } : {}) }, { expectedVersion: same.version }) : await ctx.db.collection('records').insert(data)
  // The proof goes to the personnel file too (PD40); a write by the app itself, e.g. after an approval, leaves it for fileDocuments.
  if (extra.document) await fileIntoPersonnelFile(ctx, { collection: 'records', id: row.id, field: 'document' }, { employee: data.employee, person: data.person, title: (t) => proofTitle(t, area, validFrom), date: validFrom, notify: false })
  return row
}

/** Checks a change of one area for a subject; throws 400 with the issues. */
export function checkChange(s: Subject, area: string, validFrom: string, values: unknown, self: boolean): Values {
  const issues: string[] = []
  if (!(AREAS as readonly string[]).includes(area)) issues.push(`area: one of ${AREAS.join(', ')}`)
  if (!isDay(validFrom)) issues.push('validFrom: a day as YYYY-MM-DD')
  if (typeof values !== 'object' || values === null || Array.isArray(values)) issues.push('values: an object of fields')
  if (issues.length) throw invalid('The change is incomplete', issues)
  const defs = fieldsOf(s.pack, area as Area)
  if (!defs.length) throw invalid(`No ${area} data is kept for ${s.entity.country ?? 'this legal entity'}`)
  const checked = checkValues(defs, values as Values, { self })
  if (checked.issues.length) throw invalid('Some values are not valid', checked.issues)
  if (!Object.keys(checked.values).length) throw invalid('Nothing to change')
  return checked.values
}

/** What the screens get for one employment: the fields of its country, the values in force per area and their history. */
async function viewOf(ctx: Ctx, s: Subject, on: string, withHistory: boolean) {
  const timeZone = (await zonesOf(ctx)).ofEmployment(s.employment)
  const rows = await rowsOf(ctx, s.employment.ref)
  const areas = AREAS.filter((a) => fieldsOf(s.pack, a).length).map((area) => {
    const now = valuesOn(rows, area, on)
    return {
      area,
      fields: fieldsOf(s.pack, area),
      validFrom: now?.validFrom ?? null,
      source: now?.source ?? null,
      values: (now?.values ?? {}) as Values,
      // The keys a country derives, as a suggestion next to the form (PD30); HR confirms them.
      suggested: area === 'insurance' ? s.pack.suggest({ category: (valuesOn(rows, 'category', on)?.values?.category as string | undefined) ?? null, insurance: (now?.values ?? {}) as Values }) : {},
      planned: rows.filter((r) => r.area === area && r.validFrom > on).map((r) => ({ validFrom: r.validFrom, values: r.values ?? {} })),
      history: withHistory
        ? rows
            .filter((r) => r.area === area)
            .sort((a, b) => b.validFrom.localeCompare(a.validFrom))
            .map((r) => ({ id: r.id, validFrom: r.validFrom, source: r.source, values: r.values ?? {}, note: r.note ?? null, at: r.updatedAt }))
        : [],
    }
  })
  const open = (await ctx.db.collection('proposals').list({ where: { employment: s.employment.ref, state: 'open' }, limit: 100 })).map((p) => ({
    id: p.id,
    area: p.area,
    validFrom: p.validFrom,
    changes: p.changes ?? {},
    approval: p.approval ?? null,
    createdAt: p.createdAt,
  }))
  return {
    employment: { ref: s.employment.ref, personnelNumber: s.employment.personnelNumber, relationship: s.employment.relationship, startDate: s.employment.startDate, exitDate: s.employment.exitDate },
    person: { ref: s.employee?.ref ?? null, name: s.employee?.name ?? '', account: s.employee?.account ?? null },
    legalEntity: { ref: s.entity.ref, name: s.entity.name, country: s.entity.country },
    timeZone,
    areas,
    missing: missingOf(s.pack, rows, on),
    proposals: open,
  }
}

export const masterData = defineAction(
  app,
  {
    title: 'Payroll master data of an employment',
    description:
      'The payroll master data of one employment as in force on a day (today when empty): per area (category, tax, insurance, bank, family) the fields of the legal entity’s country, the values, from when and by whom, rows planned for later, and for the payroll roles the history. Also what is still missing before the month can close, and open proposals. The person reads their own; the payroll roles everyone’s. Reads are logged.',
    api: true,
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), on: f.date({ label: 'On' }) },
    output: { data: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const s = await subjectOf(ctx, input.employment)
    await requireSelfOrPayroll(ctx, s)
    return { data: await viewOf(ctx, s, input.on ?? (await todayOfEmployment(ctx, s.employment)), await canPayroll(ctx, s.entity.ref)) }
  },
)

export const saveMasterData = defineAction(
  app,
  {
    title: 'Save payroll master data',
    description:
      'Sets fields of one area of an employment’s payroll master data from a day: only the fields of the legal entity’s country, each checked (IBAN, tax ID and social security number check digits, NIP, ZUS title code). The change is merged into what is in force that day; null clears a field; the same day again replaces that row. Payroll roles only.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      area: f.enum(AREAS, { required: true, label: 'Area' }),
      validFrom: f.date({ required: true, label: 'Valid from' }),
      values: f.json({ required: true, label: 'Values', description: 'The fields to set, e.g. { "iban": "DE89 3704 0044 0532 0130 00" }.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
      document: f.file({ accept: ['application/pdf', 'image/png', 'image/jpeg'], label: 'Document' }),
    },
    output: { id: f.string({ required: true }), missing: f.json({ required: true }) },
  },
  async (input, ctx) => {
    const s = await subjectOf(ctx, input.employment)
    await requirePayrollFor(ctx, s.entity.ref)
    const change = checkChange(s, input.area, input.validFrom, input.values, false)
    const row = await writeArea(ctx, s, input.area, input.validFrom, change, { source: 'hr', note: input.note ?? null, document: input.document })
    return { id: row.id, missing: missingOf(s.pack, await rowsOf(ctx, s.employment.ref), await todayOfEmployment(ctx, s.employment)) }
  },
)

export const payrollPeople = defineAction(
  app,
  {
    title: 'People on a legal entity’s payroll',
    description:
      'The employments of a legal entity that run on a day (today when empty) or ended within the three months before it, each with name, personnel number, relationship, start and exit, whether the legal entity pays it through payroll, the payroll category, a masked IBAN and the master data still missing. Payroll roles only.',
    api: true,
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), on: f.date({ label: 'On' }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    const on = input.on ?? (await todayOfLegalEntity(ctx, input.legalEntity))
    const entity = await legalEntityByRef(ctx, input.legalEntity)
    if (!entity) throw notFound('Legal entity')
    const pack = payrollPackFor(entity.country)
    const settings = settingsOn(await ctx.db.collection('settings').list({ where: { legalEntity: entity.ref }, limit: 200 }), entity.ref, on)
    // Leavers stay visible three months after their exit, for late payments (section 11).
    const since = new Date(`${on}T00:00:00Z`)
    since.setUTCMonth(since.getUTCMonth() - 3)
    const cutoff = since.toISOString().slice(0, 10)
    const employments = (await employmentsOfEntity(reader(ctx), entity.ref)).filter((e) => (!e.startDate || e.startDate <= on) && (!e.exitDate || e.exitDate >= cutoff))
    const all = await ctx.db.collection('records').list({ where: { legalEntity: entity.ref }, limit: 5000 })
    const items = []
    for (const e of employments) {
      const rows = all.filter((r) => r.employment === e.ref)
      const employee = await employeeOf(reader(ctx), e.employee)
      const iban = valuesOn(rows, 'bank', on)?.values?.iban
      items.push({
        employment: e.ref,
        name: employee?.name ?? '',
        personnelNumber: e.personnelNumber,
        relationship: e.relationship,
        startDate: e.startDate,
        exitDate: e.exitDate,
        onPayroll: !settings.notOnPayroll.includes(e.relationship ?? ''),
        category: (valuesOn(rows, 'category', on)?.values?.category as string | undefined) ?? null,
        iban: typeof iban === 'string' ? maskIban(iban) : null,
        missing: missingOf(pack, rows, on),
      })
    }
    return { items: items.sort((a, b) => a.name.localeCompare(b.name)) }
  },
)

export const myPayrollData = defineAction(
  app,
  {
    title: 'My payroll data',
    description:
      'The caller’s own employments with their payroll master data as in force today, the fields they may propose changes to, what is missing and their open proposals (P10). Each person reads only their own.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const own = await allEmploymentsOfPerson(reader(ctx), ctx.user.id)
    const items = []
    for (const e of own) {
      const entity = await legalEntityByRef(ctx, e.legalEntity)
      if (!entity) continue
      const s: Subject = { employment: e, employee: await employeeOf(reader(ctx), e.employee), entity, pack: payrollPackFor(entity.country) }
      if (!isSelf(ctx, s)) continue
      items.push(await viewOf(ctx, s, await todayOfEmployment(ctx, e), false))
    }
    return { items }
  },
)

export const saveEmployer = defineAction(
  app,
  {
    title: 'Save employer numbers',
    description:
      'Sets a legal entity’s employer numbers from a day: in Germany the company number (Betriebsnummer), tax number, tax office, the DATEV advisor and client numbers, the sector for immediate registration, the U1 levy and the last audit; in Poland NIP, REGON, the payer kind, tax office and accident rate. Checked by the country pack; merged into what is in force; the same day again replaces that row. Payroll admins only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      validFrom: f.date({ required: true, label: 'Valid from' }),
      values: f.json({ required: true, label: 'Values', description: 'The employer fields of the legal entity’s country to set, e.g. { "companyNumber": "12345678", "taxNumber": "27/123/45678" } in Germany or { "nip": "5260250995", "payerKind": "legal-person" } in Poland; null clears one.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const entity = await legalEntityByRef(ctx, input.legalEntity)
    if (!entity) throw invalid('legalEntity: not a legal entity HR Core shares with you')
    if (!isDay(input.validFrom)) throw invalid('validFrom: a day as YYYY-MM-DD')
    const pack = payrollPackFor(entity.country)
    const raw = input.values
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid('values: an object of fields')
    const checked = checkValues(pack.employer, raw as Values)
    if (checked.issues.length) throw invalid('Some values are not valid', checked.issues)
    const rows = await ctx.db.collection('employers').list({ where: { legalEntity: entity.ref }, limit: 200 })
    const before = rows.filter((r) => r.validFrom <= input.validFrom).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    const data = {
      legalEntity: entity.ref,
      name: entity.name.slice(0, 200),
      country: entity.country,
      validFrom: input.validFrom,
      values: merge(pack.employer, (before?.values ?? {}) as Values, checked.values),
      note: input.note?.trim() || null,
      ...(await scopeOf(ctx, entity.ref)),
    }
    const same = rows.find((r) => r.validFrom === input.validFrom)
    const saved = same ? await ctx.db.collection('employers').update(same.id, data, { expectedVersion: same.version }) : await ctx.db.collection('employers').insert(data)
    return { id: saved.id }
  },
)
