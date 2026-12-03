import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { legalEntities } from '../shared/hr'
import { LIMITS } from '../shared/settings'
import { invalid, reader, requireTimeAdmin } from './model'

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Checks a number against its limits; answers the issue or null. */
function outside(name: keyof typeof LIMITS, value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const { min, max } = LIMITS[name]
  return Number.isInteger(value) && value >= min && value <= max ? null : `${name}: a whole number from ${min} to ${max}`
}

export const saveSettings = defineAction(
  app,
  {
    title: 'Save Time settings',
    description:
      'Saves what a legal entity decided for Time from a day on: the day a month closes by itself (T3), how many days back people change their own entries, the break that starts a new workday (T4), and whether managers see who is clocked in (T18, only under a works agreement). Saving again for the same legal entity and day replaces that row. Time admins only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
      validFrom: f.date({ required: true, label: 'Valid from' }),
      closeDay: f.number({ integer: true, label: 'Month closes on day' }),
      editDays: f.number({ integer: true, label: 'Days people change their entries' }),
      splitHours: f.number({ integer: true, label: 'Break that starts a new workday' }),
      livePresence: f.boolean({ label: 'Managers see who is clocked in' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const issues = [outside('closeDay', input.closeDay), outside('editDays', input.editDays), outside('splitHours', input.splitHours)].filter((i): i is string => i !== null)
    if (!DAY.test(input.validFrom)) issues.push('validFrom: a day as YYYY-MM-DD')
    const entity = (await legalEntities(reader(ctx))).find((e) => e.ref === input.legalEntity)
    if (!entity) issues.push('legalEntity: not a legal entity HR Core shares with you')
    if (issues.length || !entity) throw invalid('The settings are incomplete', issues)
    const data = {
      legalEntity: entity.ref,
      name: entity.name.slice(0, 200),
      validFrom: input.validFrom,
      closeDay: input.closeDay ?? null,
      editDays: input.editDays ?? null,
      splitHours: input.splitHours ?? null,
      livePresence: input.livePresence ?? false,
      note: input.note?.trim() || null,
    }
    const rows = ctx.db.collection('settings')
    const [existing] = await rows.list({ where: { legalEntity: entity.ref, validFrom: input.validFrom }, limit: 1 })
    const saved = existing ? await rows.update(existing.id, data, { expectedVersion: existing.version }) : await rows.insert(data)
    return { id: saved.id }
  },
)

export const legalEntityList = defineAction(
  app,
  {
    description: 'The legal entities HR Core shares with the caller, each with its name and country, for Time’s settings.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => ({ items: await legalEntities(reader(ctx)) }),
)
