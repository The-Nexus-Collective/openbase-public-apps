import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { quietly } from '../shared/hr'
import { forbidden, isTimeHr, reader, requireTimeAdmin, scopesOf } from './model'

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'HR marks the setup of HR Time done (done: true), so the setup checklist on Settings no longer shows, or shows it again (false).',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)

/**
 * Whether HR Core has an employment the calling HR person reads: the first setup step, and what HR's pages wait for
 * (the first tester of HR Leave did not know HR Core needs people first). Not installed, no people and no read right
 * all answer false; one read, never a count.
 */
export const peopleReady = defineAction(
  app,
  {
    title: 'Whether HR Core has people',
    description: 'Whether HR Core has at least one person with an employment that the calling HR person may read (`people`). False while HR Core is not installed or has no people yet. Time admins, Time setup, Time payroll and HR for some legal entities.',
    effect: 'read',
    input: {},
    output: { people: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    if (!(await isTimeHr(ctx)) && !(await scopesOf(ctx)).size) throw forbidden('Only HR asks whether HR Core has people')
    const page = await quietly(() => reader(ctx).list('employment@1', { limit: 1 }), { items: [] })
    return { people: page.items.some((i) => i.format === 'employment@1') }
  },
)
