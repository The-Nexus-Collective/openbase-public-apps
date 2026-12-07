import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { FLAG_KINDS } from '../rules/registry'
import { DAY } from '../shared/time'
import { invalid, notFound, requireTimeAdmin } from './model'

export const setFlag = defineAction(
  app,
  {
    title: 'Set flag',
    description:
      'Sets a dated flag on a person for the country rules (T7): one of the kinds a pack reads, such as under-18, maternity-protection, senior-executive or exempt-from-hour-records, from a day and optionally until one, for one employment or all of the person’s. Never a reason: HR Time keeps no birth date, pregnancy or diagnosis. HR Time admins only; the person and HR read it, managers never.',
    effect: 'write',
    input: {
      person: f.person({ required: true, label: 'Person' }),
      employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref; all of the person’s when empty.' }),
      kind: f.string({ required: true, maxLength: 60, label: 'Kind' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ label: 'Until' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const issues: string[] = []
    if (!FLAG_KINDS.includes(input.kind)) issues.push(`kind: one of ${FLAG_KINDS.join(', ')}`)
    if (!DAY.test(input.from)) issues.push('from: a day')
    if (input.to && (!DAY.test(input.to) || input.to < input.from)) issues.push('to: a day not before from')
    if (issues.length) throw invalid('The flag is not complete', issues)
    const made = await ctx.db.collection('flags').insert({ person: input.person, employment: input.employment?.trim() || null, kind: input.kind, from: input.from, to: input.to ?? null })
    return { id: made.id }
  },
)

export const endFlag = defineAction(
  app,
  {
    title: 'End flag',
    description: 'Ends a flag on a day (its last day), e.g. when someone turns 18 or maternity protection ends. The days it covered are computed again. HR Time admins only.',
    effect: 'write',
    input: { id: f.string({ required: true, maxLength: 60, label: 'Flag' }), to: f.date({ required: true, label: 'Last day' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const flag = await ctx.db.collection('flags').get(input.id)
    if (!flag) throw notFound('Flag')
    if (!DAY.test(input.to) || input.to < flag.from) throw invalid('The last day is before the flag starts', ['to: not before from'])
    const done = await ctx.db.collection('flags').update(flag.id, { to: input.to }, { expectedVersion: flag.version })
    return { id: done.id }
  },
)
