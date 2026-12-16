import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { legalEntities } from '../shared/hr'
import { addDays, checkSetting, createValues, rulesState, SETTING_BASES, type RoomCheck, type SettingBasis, type Value } from '../rules/core'
import { timePackFor } from '../rules/registry'
import type { TimePack } from '../rules/time'
import { LIMITS } from '../shared/settings'
import { invalid, reader, requireSetup } from './model'
import { zonesOf } from './zones'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function why(c: Exclude<RoomCheck, { ok: true }>): string {
  const limit = c.limit === undefined ? '' : ` ${c.limit}`
  const source = c.source ? ` (${c.source})` : ''
  switch (c.reason) {
    case 'no-room':
      return `${c.key}: the law fixes it${source}`
    case 'below':
      return `${c.key}: at least${limit}${source}`
    case 'above':
      return `${c.key}: at most${limit}${source}, or name the agreement that allows more`
    case 'window':
      return `${c.key}: a window of${limit} hours inside the one the law allows${source}`
    default:
      return `${c.key}: not a value the law allows${source}`
  }
}

/** Checks the values a legal entity sets against its country pack: only keys the pack offers, each inside its room on the day it applies. */
export function valueIssues(pack: TimePack, values: Record<string, unknown>, on: string, basis: SettingBasis): string[] {
  const issues: string[] = []
  const table = createValues(pack.values)
  for (const [key, value] of Object.entries(values)) {
    const settable = pack.settable.find((s) => s.key === key)
    if (!settable) {
      issues.push(`${key}: not a value ${pack.country ? `the ${pack.country} rules` : 'a legal entity without country rules'} let a company set`)
      continue
    }
    const shape =
      settable.kind === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : settable.kind === 'boolean' ? typeof value === 'boolean'
      : settable.kind === 'time' ? typeof value === 'string' && TIME.test(value)
      : typeof value === 'object' && value !== null && TIME.test(String((value as { from?: unknown }).from)) && TIME.test(String((value as { to?: unknown }).to))
    if (!shape) {
      issues.push(`${key}: a ${settable.kind === 'time' ? 'time HH:MM' : settable.kind === 'window' ? 'window { from, to } in HH:MM' : settable.kind}`)
      continue
    }
    const check = checkSetting({ rooms: pack.rooms, values: table, key, value: value as Value, on, basis })
    if (!check.ok) issues.push(why(check))
  }
  return issues
}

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
    title: 'Save HR Time settings',
    description:
      'Saves a legal entity’s HR Time settings from a day on: month close day (T3), edit window, workday split (T4), live presence (T18, works agreement only), and `values` its country rules let a company set (e.g. automatic breaks in Germany, settlement period or night window in Poland), each checked against the law that day. A value beyond the company’s room needs its agreement (`basis`, `reference`). The same day again replaces that row. HR Time admins only.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref.' }),
      validFrom: f.date({ required: true, label: 'Valid from' }),
      closeDay: f.number({ integer: true, label: 'Month closes on day' }),
      editDays: f.number({ integer: true, label: 'Days people change their entries' }),
      splitHours: f.number({ integer: true, label: 'Break that starts a new workday' }),
      livePresence: f.boolean({ label: 'Managers see who is clocked in' }),
      liveAnnouncedOn: f.date({ label: 'Live presence announced on' }),
      weekly: f.boolean({ label: 'Count overtime per week' }),
      approvalExpiryDays: f.number({ min: 0, max: 365, integer: true, label: 'Approvals expire after days' }),
      countDeficits: f.boolean({ label: 'Count hours below target' }),
      coveredHours: f.number({ min: 0, max: 100, label: 'Hours a month covered by the salary' }),
      lowerCap: f.number({ min: -500, max: 0, label: 'Lowest balance' }),
      upperCap: f.number({ min: 0, max: 2000, label: 'Highest balance' }),
      timeOffFactor: f.number({ min: 0.5, max: 3, label: 'Hours off per overtime hour' }),
      values: f.json({ label: 'Values within the law', description: 'Values the country pack lets a legal entity set, by key, e.g. { "pl.time.periodMonths": 3 }.' }),
      basis: f.enum(SETTING_BASES, { label: 'Basis', description: 'company, or the agreement that lets a value go beyond the company’s room.' }),
      reference: f.string({ maxLength: 300, label: 'Agreement', description: 'Name and date of the agreement; required with any basis but company.' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireSetup(ctx)
    const issues = [outside('closeDay', input.closeDay), outside('editDays', input.editDays), outside('splitHours', input.splitHours)].filter((i): i is string => i !== null)
    if (!DAY.test(input.validFrom)) issues.push('validFrom: a day as YYYY-MM-DD')
    const entity = (await legalEntities(reader(ctx))).find((e) => e.ref === input.legalEntity)
    if (!entity) issues.push('legalEntity: not a legal entity HR Core shares with you')
    const values = input.values && typeof input.values === 'object' && !Array.isArray(input.values) ? (input.values as Record<string, unknown>) : {}
    const basis = input.basis ?? 'company'
    const reference = input.reference?.trim() || null
    if (basis !== 'company' && !reference) issues.push('reference: name and date of the agreement')
    if (entity) issues.push(...valueIssues(timePackFor(entity.country), values, input.validFrom, basis))
    // Where the law asks for monitoring to be announced ahead (Poland: two weeks, PL40), live presence starts no earlier.
    if (entity && input.livePresence) {
      const pack = timePackFor(entity.country)
      const key = `${(pack.country ?? '').toLowerCase()}.time.monitoringNoticeDays`
      const row = pack.values.find((v) => v.key === key && v.validFrom <= input.validFrom && (v.validUntil === null || input.validFrom <= v.validUntil))
      if (row && typeof row.value === 'number') {
        if (!input.liveAnnouncedOn) issues.push(`liveAnnouncedOn: the day people were told; live presence starts ${row.value} days after it at the earliest (${row.source})`)
        else if (addDays(input.liveAnnouncedOn, row.value) > input.validFrom) issues.push(`validFrom: at least ${row.value} days after the announcement (${row.source})`)
      }
    }
    if (issues.length || !entity) throw invalid('The settings are incomplete or below the law', issues)
    const data = {
      legalEntity: entity.ref,
      name: entity.name.slice(0, 200),
      validFrom: input.validFrom,
      closeDay: input.closeDay ?? null,
      editDays: input.editDays ?? null,
      splitHours: input.splitHours ?? null,
      livePresence: input.livePresence ?? false,
      liveAnnouncedOn: input.liveAnnouncedOn ?? null,
      weekly: input.weekly ?? null,
      approvalExpiryDays: input.approvalExpiryDays ?? null,
      countDeficits: input.countDeficits ?? null,
      coveredHours: input.coveredHours ?? null,
      lowerCap: input.lowerCap ?? null,
      upperCap: input.upperCap ?? null,
      timeOffFactor: input.timeOffFactor ?? null,
      values,
      basis,
      reference,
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
    description: 'The legal entities HR Core shares with the caller, each with its name, country, the time zone its days count in, whether country rules apply (active, no rules, no country) with the day they were last checked against their sources (`asOf`) and the values those rules let a company set.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const [entities, zones] = await Promise.all([legalEntities(reader(ctx)), zonesOf(ctx)])
    return {
      items: entities.map((e) => {
        const pack = timePackFor(e.country)
        return { ...e, timeZone: zones.ofLegalEntity(e.ref), rules: rulesState(pack, e.country), asOf: pack.asOf, settable: pack.settable }
      }),
    }
  },
)
