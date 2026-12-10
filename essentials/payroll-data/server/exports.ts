import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { settingsOn } from '../shared/settings'
import { dataText, monthText, strings, type Key } from '../shared/strings'
import { firstOf, lastOf, type Check, type Correction, type Figures, type Month } from '../shared/close'
import { AREA_FILES, areaCsv, exportFileName, lodasFile, MAPPING_TABLES, monthHtml, READABLE_PARTS, readableCsv, reportCsv, type ExportPerson, type Mapping, type ReadablePart, type ReportLine } from '../shared/exports'
import type { Values } from '../rules/fields'
import { closeOf, liveMonth } from './close'
import { exportWords } from '../shared/export-words'
import { hrNamesOf } from './hr-names'
import { legalEntityByRef } from './master'
import { CSV_TYPE, csvFormat } from '../shared/table-csv'
import { canPayroll, conflict, forbidden, invalid, isAdvisor, notFound, requireAdmin, requirePayrollFor, scopeOf, type Ctx } from './model'

import { EXPORT_KINDS } from '../shared/settings'
export type ExportKind = (typeof EXPORT_KINDS)[number]

/** The people of a month as an export reads them: the frozen figures of a closed month, the live ones of an open month (a draft). */
async function peopleOf(ctx: Ctx, legalEntity: string, month: Month): Promise<{ people: ExportPerson[]; status: 'draft' | 'final'; close: string | null }> {
  const c = await closeOf(ctx, legalEntity, month)
  if (c?.state === 'closed') {
    const rows = (await ctx.db.collection('figures').list({ where: { close: c.id, kind: 'month' }, limit: 5000 })).filter((r) => !r.superseded)
    const people = rows
      .map((r) => ({ employment: r.employment, name: r.name ?? '', personnelNumber: r.personnelNumber ?? null, figures: r.values as unknown as Figures, checks: (r.checks ?? []) as Check[], blocked: r.blocked === true, corrections: (r.corrections ?? []) as Correction[] }))
      .sort((a, b) => (a.personnelNumber ?? '').localeCompare(b.personnelNumber ?? '', undefined, { numeric: true }))
    return { people, status: 'final', close: c.id }
  }
  if (c?.state === 'inApproval') throw conflict('The month waits for approval; export it once it is closed, or a draft after a rejection')
  const entity = await legalEntityByRef(ctx, legalEntity)
  if (!entity) throw notFound('Legal entity')
  const view = await liveMonth(ctx, entity, month)
  return { people: view.people.map((p) => ({ employment: p.employment, name: p.name, personnelNumber: p.personnelNumber, figures: p.figures, checks: p.checks, blocked: p.blocked, corrections: p.corrections })), status: 'draft', close: c?.id ?? null }
}

const CONTENT: Record<ExportKind, { type: string; ext: string }> = {
  readable: { type: CSV_TYPE, ext: 'csv' },
  'month-file': { type: 'text/html', ext: 'html' },
  people: { type: CSV_TYPE, ext: 'csv' },
  absences: { type: CSV_TYPE, ext: 'csv' },
  hours: { type: CSV_TYPE, ext: 'csv' },
  pay: { type: CSV_TYPE, ext: 'csv' },
  'datev-lodas': { type: 'text/plain', ext: 'txt' },
}

export const makeExport = defineAction(
  app,
  {
    title: 'Make a payroll export',
    description:
      'Makes one file of a legal entity’s month (P9, section 10): `readable` (every value with its source, columns as the legal entity chose), `month-file` (a page per person for the accounting office or tax advisor), `people`, `absences`, `hours` or `pay` (the documented CSV per area), or `datev-lodas` (Germany: the LODAS import file with its report, under the wage types and absence keys mapped for the legal entity). Before the close a draft from the sources now; after it the frozen figures, final the first time and updated after that; corrections to earlier months are marked with their month. Kept with the month. Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      kind: f.enum(EXPORT_KINDS, { required: true, label: 'Kind' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'Of the column names and the month file; the person’s language when empty.' }),
    },
    output: { id: f.string({ required: true }), status: f.string({ required: true }), people: f.number({ required: true }), held: f.number({ required: true }) },
  },
  async (input, ctx) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw invalid('month: YYYY-MM')
    const payroll = await canPayroll(ctx, input.legalEntity)
    if (!payroll && !(await isAdvisor(ctx, input.legalEntity))) throw forbidden('Only payroll and the advisors of this legal entity make its files')
    // The advisor, also a guest who does not read HR Core, works from the frozen figures of a closed month.
    const c = await closeOf(ctx, input.legalEntity, input.month)
    if (!payroll && c?.state !== 'closed') throw forbidden('The advisor makes the files of a closed month')
    // A closed month names its legal entity as it froze it: its files never depend on reading HR Core again (OPEN-240).
    const frozen = c?.state === 'closed' ? { ref: c.legalEntity, name: c.name ?? '', country: c.country ?? null } : null
    const entity = frozen?.country ? frozen : ((await legalEntityByRef(ctx, input.legalEntity)) ?? frozen)
    if (!entity) throw notFound('Legal entity')
    if (input.kind === 'datev-lodas' && entity.country !== 'DE') throw invalid('kind: the DATEV LODAS file is for German legal entities')
    const me = await ctx.people.get(ctx.user.id).catch(() => null)
    const t = strings.for(input.language ?? me?.locale ?? null)
    // The files people read follow the reader's language; the documented ones keep their format (PROGRAM_CSV).
    const readerCsv = csvFormat(input.language ?? me?.locale ?? t.language)
    const { people, status, close } = await peopleOf(ctx, entity.ref, input.month)
    const names = input.kind === 'readable' || input.kind === 'month-file' ? await hrNamesOf(ctx) : {}
    const settings = settingsOn(await ctx.db.collection('settings').list({ where: { legalEntity: entity.ref }, limit: 200 }), entity.ref, firstOf(input.month))
    const earlier = await ctx.db.collection('exports').list({ where: { legalEntity: entity.ref, month: input.month, kind: input.kind }, limit: 100 })
    const final = status === 'final' ? (earlier.some((e) => e.status === 'final' || e.status === 'updated') ? 'updated' : 'final') : 'draft'
    const mappings = (await ctx.db.collection('mappings').list({ where: { legalEntity: entity.ref }, limit: 2000 })).map((m) => ({ table: m.table, source: m.source, target: m.target, options: (m.options ?? null) as Record<string, unknown> | null }))
    let body = ''
    let report: ReportLine[] = []
    if (input.kind === 'readable') {
      const header = ['personnelNumber', 'name', 'part', 'field', 'value', 'currency', 'month', 'source'].map((k) => t(`col_${k}` as Key))
      body = readableCsv(people, input.month, header, exportWords(t, names), settings.exportColumns.length ? settings.exportColumns : READABLE_PARTS, readerCsv)
    } else if (input.kind === 'month-file') {
      const money = (amount: number, currency: string) => new Intl.NumberFormat(t.language, { style: 'currency', currency }).format(amount)
      body = monthHtml(
        people,
        input.month,
        {
          title: t('monthFileTitle', { name: entity.name, month: monthText(input.month, t.language) }),
          status: t(`exportStatus_${final}` as Key),
          labels: { person: t('name'), number: t('personnelNumber'), master: t('masterData'), pay: t('part_pay'), absences: t('part_absences'), hours: t('part_time'), corrections: t('corrections'), heldBack: t('heldBack'), notes: t('checklist'), leaveBalance: t('leaveBalance') },
          money,
          words: exportWords(t, names),
        },
        t.language,
      )
    } else if (input.kind === 'datev-lodas') {
      const employerRow = (await ctx.db.collection('employers').list({ where: { legalEntity: entity.ref }, limit: 200 })).filter((r) => r.validFrom <= lastOf(input.month)).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
      const employer = (employerRow?.values ?? {}) as Values
      if (!employer.advisorNumber || !employer.clientNumber) throw invalid('The DATEV advisor and client numbers are missing in the employer numbers')
      const made = lodasFile({ people, month: input.month, employer, mappings })
      body = made.text
      report = made.report
    } else {
      body = areaCsv(input.kind, people, input.month, mappings)
    }
    const { ext, type } = CONTENT[input.kind]
    const label = { name: entity.name || t('appName'), month: monthText(input.month, t.language) }
    const name = exportFileName({ ...label, what: t(`fileName_${input.kind.replace(/-/g, '_')}` as Key), draft: final === 'draft' ? t('exportStatus_draft') : null }, ext)
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name, contentType: type }, body)
    const reportFile = report.length
      ? await ctx.files.upload(
          { collection: 'exports', field: 'report', name: exportFileName({ ...label, what: t('exportReport') }, 'csv'), contentType: CSV_TYPE },
          reportCsv(report, ['personnelNumber', 'name', 'level', 'note'].map((k) => t(`col_${k}` as Key)), (r) => t(`report_${r.code.replace(/[.-]/g, '_')}` as Key, Object.fromEntries(Object.entries(r.data).map(([k, v]) => [k, dataText(v, t.language)]))), readerCsv),
        )
      : null
    const held = people.filter((p) => p.blocked).length
    const row = await ctx.db.collection('exports').insert({
      legalEntity: entity.ref,
      name: entity.name.slice(0, 200),
      country: entity.country,
      month: input.month,
      kind: input.kind,
      status: final,
      close,
      people: people.length,
      held,
      file,
      ...(reportFile ? { report: reportFile } : {}),
      reportLines: report.filter((r) => r.level !== 'info' || r.code !== 'export.sent'),
      ...(await scopeOf(ctx, entity.ref)),
    })
    return { id: row.id, status: final, people: people.length, held }
  },
)

export const listExports = defineAction(
  app,
  {
    title: 'Files of a legal entity',
    description: 'The files made for a legal entity, newest first, each with month, kind, status (draft, final, updated), people and held back, the file and the report to download: for a payroll provider or the accounting office’s program reading by key. Payroll of the legal entity and its advisors.',
    api: true,
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), month: f.string({ maxLength: 7, label: 'Month' }) },
    output: { items: f.json({ required: true }) },
  },
  async (input, ctx) => {
    if (!(await canPayroll(ctx, input.legalEntity)) && !(await isAdvisor(ctx, input.legalEntity))) throw forbidden('Only payroll and the advisors of this legal entity read its files')
    const rows = await ctx.db.collection('exports').list({ where: { legalEntity: input.legalEntity, ...(input.month ? { month: input.month } : {}) }, limit: 500 })
    return {
      items: rows
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => ({ id: x.id, month: x.month, kind: x.kind, status: x.status, people: x.people ?? 0, held: x.held ?? 0, file: x.file ?? null, report: x.report ?? null, createdAt: x.createdAt })),
    }
  },
)

export const saveMapping = defineAction(
  app,
  {
    title: 'Map to the advisor’s numbers',
    description:
      'Sets one line of a legal entity’s mapping for the exports (section 10): a wage type for base pay (`base`, `base:month`, `hours`), a component (`component:<kind>` or `component:<kind>:<name>`) or an HR Time field (`time:overtimeHours`, `time:nightHours` …); an absence key for an HR Leave category or type (`absence:sick`, `absence:de.child-sick`); a cost-centre number (`cost:<HR Core cost centre>`); in Poland the ZUS code of an exit type (`exit:<type>`, ZWUA) and RSA codes as absence keys. No catalogue is shipped: the numbers are those agreed with the tax advisor. An empty target removes the line. Options keep Polish flags per component (in the contribution base, counts toward the minimum wage, variable, creative work). Payroll roles only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }),
      table: f.enum(MAPPING_TABLES, { required: true, label: 'Table' }),
      source: f.string({ required: true, maxLength: 200, label: 'Source' }),
      target: f.string({ maxLength: 20, label: 'Number', description: 'The advisor’s or accounting office’s number; empty removes the line.' }),
      options: f.json({ label: 'Options', description: 'Polish flags of a component, each true or false: { "inBase": true, "countsMinimum": false, "variable": true, "creative": false }.' }),
    },
    output: { id: f.string() },
  },
  async (input, ctx) => {
    await requirePayrollFor(ctx, input.legalEntity)
    if (!/^(base(:(month|year))?|hours|component:[a-z-]+(:.+)?|time:[a-zA-Z0-9]+|absence:[a-z0-9.-]+|cost:.+|exit:[a-z-]+)$/.test(input.source)) throw invalid('source: base, hours, component:<kind>[:<name>], time:<field>, absence:<category or type>, cost:<cost centre>, exit:<exit type>')
    if (input.target && !/^[A-Za-z0-9 ._/-]{1,20}$/.test(input.target)) throw invalid('target: the advisor’s number, at most 20 letters and digits')
    if (input.options !== undefined && input.options !== null && (typeof input.options !== 'object' || Array.isArray(input.options))) throw invalid('options: an object')
    const rows = ctx.db.collection('mappings')
    const [row] = await rows.list({ where: { legalEntity: input.legalEntity, table: input.table, source: input.source }, limit: 1 })
    if (!input.target) {
      if (row) await rows.delete(row.id)
      return { id: null }
    }
    const data = { legalEntity: input.legalEntity, table: input.table, source: input.source, target: input.target, options: (input.options ?? null) as Record<string, unknown> | null, ...(await scopeOf(ctx, input.legalEntity)) }
    const saved = row ? await rows.update(row.id, data, { expectedVersion: row.version }) : await rows.insert(data)
    return { id: saved.id }
  },
)

export const exportColumns = defineAction(
  app,
  {
    title: 'Choose the readable export’s parts',
    description: 'Sets which parts the readable export of a legal entity carries and in which order (job, master, personal, pay, absences, time, exit, corrections, checks), from a day on. Payroll admins only.',
    effect: 'write',
    input: { legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity' }), validFrom: f.date({ required: true, label: 'Valid from' }), parts: f.json({ required: true, label: 'Parts', description: 'The parts in order, e.g. ["job", "master", "pay", "absences", "time", "corrections"].' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const parts = input.parts
    if (!Array.isArray(parts) || !parts.length || parts.some((p) => !(READABLE_PARTS as readonly unknown[]).includes(p)) || new Set(parts).size !== parts.length) throw invalid(`parts: a list of ${READABLE_PARTS.join(', ')}, each once`)
    const rows = ctx.db.collection('settings')
    const [row] = await rows.list({ where: { legalEntity: input.legalEntity, validFrom: input.validFrom }, limit: 1 })
    const before = settingsOn(await rows.list({ where: { legalEntity: input.legalEntity }, limit: 200 }), input.legalEntity, input.validFrom)
    const data = { exportColumns: parts as ReadablePart[] }
    const saved = row
      ? await rows.update(row.id, data, { expectedVersion: row.version })
      : await rows.insert({ legalEntity: input.legalEntity, validFrom: input.validFrom, notOnPayroll: before.notOnPayroll, variableItems: before.variableItems, payDay: before.payDay, reminderDay: before.reminderDay, proration: before.proration, fourEyes: before.fourEyes, ...data })
    return { id: saved.id }
  },
)

export { AREA_FILES }
