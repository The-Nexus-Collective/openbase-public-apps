import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isDay } from '../rules/core'
import { prepareAbsence } from './absences'
import { accountOf, formats, getEmployment } from './hr'
import { invalid, requireHr } from './model'

/** Reads at most this many pages of 100 employments of the legal entity. */
const MAX_PAGES = 20

export const bookCompanyLeave = defineAction(
  app,
  {
    title: 'Book company leave',
    description:
      'Books company leave (Betriebsferien, L22) for everyone of a legal entity whose employment covers the days: each person gets an absence of the type company leave that takes annual leave, booked by HR and approved at once. Rests on a works agreement, named in `reference` (§ 87 (1) no. 5 BetrVG). People whose days already hold an absence, or who have no account, are left out and listed. HR Core’s company days stay paid closures that take no leave. HR for leave.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      startDate: f.date({ required: true, label: 'From' }),
      endDate: f.date({ required: true, label: 'Until' }),
      reference: f.string({ required: true, maxLength: 300, label: 'Agreement', description: 'The works agreement it rests on, with its date.' }),
    },
    output: { booked: f.number({ required: true }), skipped: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!isDay(input.startDate) || !isDay(input.endDate) || input.endDate < input.startDate) throw invalid('Not a period', ['startDate, endDate: days, endDate on or after startDate'])
    if (!input.reference.trim()) throw invalid('Name the works agreement', ['reference'])
    const skipped: { employment: string; reason: string }[] = []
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
        try {
          const { data } = await prepareAbsence({ type: 'company-leave', startDate: input.startDate, endDate: input.endDate, person, employment: employment.ref, comment: input.reference.trim() }, ctx)
          await ctx.db.collection('absences').insert(data)
          booked++
        } catch (err) {
          skipped.push({ employment: employment.ref, reason: err instanceof Error ? err.message.slice(0, 200) : 'refused' })
        }
      }
      if (!page.next) break
      cursor = page.next
    }
    return { booked, skipped }
  },
)
