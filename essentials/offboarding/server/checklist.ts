import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { formats, quietly } from './hr'
import { requireHr } from './model'

export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'HR (offboarding) marks the setup of HR Offboarding done (done: true), so the setup checklist on Settings no longer shows, or shows it again (false).',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)

/**
 * Whether HR Core has a person with an employment that the calling HR person reads: the first setup step, and what
 * HR's run list waits for (HR Offboarding starts an offboarding for each exit HR Core records; the first tester of HR Leave did not know HR Core needs people first). Not
 * installed, no people and no read right all answer false; one read, never a count.
 */
export const peopleReady = defineAction(
  app,
  {
    title: 'People in HR Core',
    description: 'Whether HR Core has at least one person with an employment that the calling HR person may read (`people`). False while HR Core is not installed or has no people yet. HR (offboarding) only.',
    effect: 'read',
    input: {},
    output: { people: f.boolean({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const page = await quietly(() => formats(ctx).list('employment@1', { limit: 1 }), { items: [], next: null })
    return { people: page.items.length > 0 }
  },
)
