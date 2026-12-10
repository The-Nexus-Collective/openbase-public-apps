import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { requireAdmin } from './model'

/** An approval admin marks the setup done for everyone, so Settings no longer shows the checklist; or shows it again. */
export const finishSetup = defineAction(
  app,
  {
    title: 'Mark the setup done',
    description: 'An approval admin marks the setup of Approvals done (done: true), so the setup checklist on Settings no longer shows for anyone, or shows it again (false). Approval admins only.',
    effect: 'write',
    input: { done: f.boolean({ required: true, label: 'Done' }) },
    output: { done: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    const rows = ctx.db.collection('setup')
    const [row] = await rows.list({ limit: 1 })
    const values = input.done ? { doneAt: new Date().toISOString() } : { doneAt: null }
    const saved = row ? await rows.update(row.id, values) : await rows.insert(values)
    return { done: Boolean(saved.doneAt) }
  },
)
