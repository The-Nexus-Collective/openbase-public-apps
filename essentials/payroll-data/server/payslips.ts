import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { quietly } from '../shared/hr'
import { strings } from '../shared/strings'
import { isMonth } from '../shared/close'
import { isDay } from '../rules/core'
import { subjectOf, today } from './master'
import { invalid, requirePayrollFor, scopeOf, type Ctx, type Rec } from './model'
import { fileWaiting } from './personnel-file'

/** Makes a payslip readable to its person and tells them, in their language. */
async function release(ctx: Ctx, p: Rec<'payslips'>): Promise<void> {
  if (p.reader) return
  await ctx.db.collection('payslips').update(p.id, { reader: p.person })
  const { [strings.source]: en, ...others } = strings.byLanguage('payslipReady', { month: p.month })
  await quietly(() => ctx.notify({ to: [p.person], title: en ?? '', translations: Object.fromEntries(Object.entries(others).map(([l, title]) => [l, { title }])), path: '/me', key: `payslip:${p.id}`, record: { collection: 'payslips', id: p.id } }), null)
}

export const uploadPayslip = defineAction(
  app,
  {
    title: 'File a payslip',
    description:
      'Files the payslip the tax advisor’s or accounting office’s software made for one employment and month (PDF) with the day the person may read it (section 12); on that day the person is told. Once released it also goes into HR Core’s personnel file (employee@1 file); a later release day is filed by the next upload for the employment or by fileDocuments. HR Payroll data keeps the copy the person reads here. Payroll roles only.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      month: f.string({ required: true, maxLength: 7, label: 'Month' }),
      file: f.file({ required: true, accept: ['application/pdf'], label: 'Payslip' }),
      releaseOn: f.date({ label: 'Released on', description: 'Today when empty.' }),
    },
    output: { id: f.string({ required: true }), released: f.boolean({ required: true }), filed: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    if (!isMonth(input.month)) throw invalid('month: YYYY-MM')
    const releaseOn = input.releaseOn ?? today()
    if (!isDay(releaseOn)) throw invalid('releaseOn: a day as YYYY-MM-DD')
    const s = await subjectOf(ctx, input.employment)
    await requirePayrollFor(ctx, s.entity.ref)
    if (!s.employee?.account) throw invalid('The person has no account to read the payslip with')
    const made = await ctx.db.collection('payslips').insert({ person: s.employee.account, employee: s.employee.ref, employment: s.employment.ref, legalEntity: s.entity.ref, month: input.month, file: input.file as never, releaseOn, team: (await scopeOf(ctx, s.entity.ref)).team })
    if (releaseOn <= today()) await release(ctx, made)
    await fileWaiting(ctx, s.employment.ref)
    const filed = Boolean((await ctx.db.collection('payslips').get(made.id))?.filed)
    return { id: made.id, released: releaseOn <= today(), filed }
  },
)

export const releasePayslips = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '06:00' }, as: 'app', description: 'Makes payslips readable to their person on their release day and tells them (section 12)' },
  async (_event, ctx) => {
    const due = (await ctx.db.collection('payslips').list({ where: { reader: null }, limit: 1000 })).filter((p) => p.releaseOn <= today())
    for (const p of due) await release(ctx, p)
  },
)
