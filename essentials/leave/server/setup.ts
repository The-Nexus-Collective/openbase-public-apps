import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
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
