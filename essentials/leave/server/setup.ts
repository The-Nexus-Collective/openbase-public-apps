import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { formats } from './hr'
import { requireHr } from './model'

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'HR for leave marks the setup of HR Leave done (done: true), so the setup checklist on Settings no longer shows for anyone, or shows it again (false).',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = { doneAt: input.done ? new Date().toISOString() : null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)

/**
 * Whether HR Core has a person with an employment that the calling HR person reads: the first setup step, and what
 * HR's pages wait for (the first tester did not know HR Core needs people first). Not installed, no people and no
 * read right all answer false; one read, never a count.
 */
export const peopleReady = defineAction(
  app,
  {
    description: 'Whether HR Core has at least one person with an employment that the calling HR person may read (`people`). False while HR Core is not installed or has no people yet. HR for leave.',
    effect: 'read',
    input: {},
    output: { people: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const page = await formats(ctx).list('employment@1', { limit: 1 }).catch(() => null)
    return { people: Boolean(page?.items.length) }
  },
)
