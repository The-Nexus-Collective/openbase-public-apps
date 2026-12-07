import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { employmentByRef, quietly } from '../shared/hr'
import { strings, type Key } from '../shared/strings'

type T = ReturnType<typeof strings.for>
import { invalid, reader, requirePayrollFor, type Ctx } from './model'
import { todayOfEmployment, todayOfLegalEntity } from './zones'

type Formats = { call(contract: string, action: string, input: Record<string, unknown>): Promise<{ status: string; result: Record<string, unknown> }> }

/**
 * Files one file of Payroll data's records into the person's personnel file through HR Core's `employee@1` `file`
 * (ADR 0007 §7, PD40, section 12), titled in the person's language. Payroll data keeps its own copy, which the person
 * reads here. Only works in an action a payroll person runs: an app calling as itself sends no documents. Answers HR
 * Core's id, or null when HR Core refused, does not file yet or the caller is the app.
 */
export async function fileIntoPersonnelFile(
  ctx: Ctx,
  target: { collection: 'records' | 'payslips'; id: string; field: 'document' | 'file' },
  doc: { employee: string; person: string | null; title: (t: T) => string; date: string; notify: boolean },
): Promise<string | null> {
  const document = await quietly(() => ctx.files.grant(target), null)
  if (!document) return null
  const who = doc.person ? await quietly(() => ctx.people.get(doc.person!), null) : null
  const t = strings.for(who?.language ?? who?.locale ?? null)
  const res = await quietly(
    () =>
      (ctx.formats as unknown as Formats).call('employee@1', 'file', {
        employee: doc.employee,
        document,
        category: 'payroll',
        title: doc.title(t).slice(0, 200),
        date: doc.date,
        notify: doc.notify,
      }),
    null,
  )
  const id = res?.status === 'ok' && typeof res.result.id === 'string' ? res.result.id : null
  if (id) await ctx.db.collection(target.collection).update(target.id, { filed: id })
  return id
}

/** The title of a proof behind master data in the personnel file, e.g. "Payroll proof: Tax from 2026-01-01". */
export const proofTitle = (t: T, area: string, from: string) => t('proofTitle', { area: t(`area_${area}` as Key), from })

/** The documents of one employment that wait for the personnel file: proofs of master data, and payslips once released. */
export async function fileWaiting(ctx: Ctx, employment: string): Promise<{ filed: number; waiting: number }> {
  const records = (await ctx.db.collection('records').list({ where: { employment, filed: null }, limit: 500 })).filter((r) => r.document)
  const waiting = (await ctx.db.collection('payslips').list({ where: { employment, filed: null }, limit: 500 })).filter((p) => p.file)
  const job = waiting.length ? await employmentByRef(reader(ctx), employment) : null
  const today = job ? await todayOfEmployment(ctx, job) : await todayOfLegalEntity(ctx, waiting[0]?.legalEntity)
  const payslips = waiting.filter((p) => p.releaseOn <= today)
  let filed = 0
  for (const r of records) if (await fileIntoPersonnelFile(ctx, { collection: 'records', id: r.id, field: 'document' }, { employee: r.employee, person: r.person ?? null, title: (t) => proofTitle(t, r.area, r.validFrom), date: r.validFrom, notify: false })) filed++
  for (const p of payslips) if (await fileIntoPersonnelFile(ctx, { collection: 'payslips', id: p.id, field: 'file' }, { employee: p.employee ?? '', person: p.person, title: (t) => t('payslipOf', { month: p.month }), date: p.releaseOn, notify: false })) filed++
  return { filed, waiting: records.length + payslips.length - filed }
}

export const fileDocuments = defineAction(
  app,
  {
    title: 'File documents into the personnel file',
    description:
      'Files the documents of one employment that are not in HR Core’s personnel file yet: the proofs behind payroll master data and the payslips whose release day has come (PD40, section 12). HR Payroll data keeps its copies. Payroll roles of the legal entity only.',
    effect: 'write',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }) },
    output: { filed: f.number({ required: true }), waiting: f.number({ required: true }) },
  },
  async (input, ctx) => {
    const rows = await ctx.db.collection('records').list({ where: { employment: input.employment }, limit: 1 })
    const slips = rows.length ? [] : await ctx.db.collection('payslips').list({ where: { employment: input.employment }, limit: 1 })
    const legalEntity = rows[0]?.legalEntity ?? slips[0]?.legalEntity
    if (!legalEntity) throw invalid('employment: nothing to file for it')
    await requirePayrollFor(ctx, legalEntity)
    return fileWaiting(ctx, input.employment)
  },
)
