import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { checkSetting, countryCode, createValues, isDay, round, SETTING_BASES, yearOf, type Value } from '../rules/core'
import { CATEGORIES } from '../rules/leave'
import { leavePackFor, PACKS } from '../rules/registry'
import { ANNUAL, APPROVAL_MODES, BUILTIN_TYPES, COLOURS, COUNTS, DRAW_ORDERS, inCountry, isCompanyKey, PARTS, ROUNDINGS, type DrawOrder } from '../shared/catalog'
import { queueSync, typesOf } from './absences'
import { accountLines, stateOf } from './account'
import { accountOf, countryOf, factsOf, formats, getEmployment } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, type Ctx } from './model'
import { planKeyOf, plansOf } from './plan'
import { dayOf, entityDay } from './zones'

/** Figures about a person Leave reads: how many children (§ 45 SGB V; children themselves stay in Payroll data). */
const FIGURES = ['children']

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export const saveType = defineAction(
  app,
  {
    title: 'Save absence type',
    description:
      'Creates a company absence type (key starting with c-) or changes one, or sets the company’s choices about a built-in or statutory type: on or off, shown to colleagues by name (never sickness), half days, its colour in calendars, and for built-in types whether approval is asked. A company type is archived instead of deleted (off and out of the list, its bookings kept). Once an absence of a company type exists, its payroll category and what it takes are locked. HR for leave.',
    effect: 'write',
    input: {
      key: f.string({ required: true, maxLength: 60, label: 'Key' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      category: f.enum(CATEGORIES, { label: 'Payroll category' }),
      counts: f.enum(COUNTS, { label: 'Takes' }),
      limitDays: f.number({ min: 0, max: 366, label: 'Days a year' }),
      approval: f.enum(APPROVAL_MODES, { label: 'Approval' }),
      away: f.boolean({ label: 'Away' }),
      shown: f.boolean({ label: 'Shown to colleagues' }),
      halfDays: f.boolean({ label: 'Half days' }),
      active: f.boolean({ label: 'On' }),
      color: f.enum(COLOURS, { label: 'Colour' }),
      archived: f.boolean({ label: 'Archived', description: 'Company types only.' }),
      legalEntities: f.json({ label: 'Legal entities', description: 'The legal-entity@1 refs where people may ask for the type; an empty list: every legal entity.' }),
    },
    output: { id: f.string({ required: true }), key: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const key = input.key.trim()
    const company = isCompanyKey(key)
    const known = BUILTIN_TYPES.some((t) => t.key === key) || ['DE', 'PL'].some((c) => leavePackFor(c).types.some((t) => t.key === key))
    if (!company && !known) throw invalid('Unknown type', ['key: a company type starts with c-, lower-case letters, digits and dashes'])
    if (!company && input.archived !== undefined) throw invalid('Only company types are archived; switch the others off', ['archived'])
    const types = ctx.db.collection('types')
    const [row] = await types.list({ where: { key }, limit: 1 })
    const name = input.name?.trim() || row?.name || ''
    const counts = input.counts ?? row?.counts ?? 'none'
    const limitDays = counts === 'own' ? (input.limitDays ?? row?.limitDays ?? null) : null
    if (company && !name) throw invalid('A company type needs a name', ['name: required'])
    if (company && counts === 'own' && !limitDays) throw invalid('A type with its own limit needs its days a year', ['limitDays: required'])
    // L19: payroll reads the category; once a booking exists, the category and what the type takes stay.
    if (company && row && ((input.category && input.category !== row.category) || (input.counts && input.counts !== row.counts))) {
      const used = (await ctx.db.collection('absences').count({ type: key })) > 0
      if (used) throw conflict('This type is in use: its payroll category and what it takes are locked', ['category, counts: archive it and create a new type'])
    }
    const color = input.color !== undefined ? { color: input.color } : {}
    if (input.legalEntities !== undefined && input.legalEntities !== null && (!Array.isArray(input.legalEntities) || input.legalEntities.length > 50 || input.legalEntities.some((e) => typeof e !== 'string' || e.length > 300))) {
      throw invalid('Legal entities are a list of legal-entity@1 refs', ['legalEntities: at most 50'])
    }
    const where = input.legalEntities !== undefined ? { legalEntities: Array.isArray(input.legalEntities) && input.legalEntities.length ? (input.legalEntities as string[]) : null } : {}
    const data = company
      ? {
          key,
          name,
          category: input.category ?? row?.category ?? 'other',
          counts,
          limitDays,
          approval: input.approval ?? row?.approval ?? 'request',
          away: input.away ?? row?.away ?? true,
          shown: input.shown ?? row?.shown ?? false,
          halfDays: input.halfDays ?? row?.halfDays ?? true,
          active: input.active ?? row?.active ?? true,
          archived: input.archived ?? row?.archived ?? false,
          ...color,
          ...where,
        }
      : { key, active: input.active ?? row?.active ?? null, shown: input.shown ?? row?.shown ?? null, halfDays: input.halfDays ?? row?.halfDays ?? null, approval: input.approval ?? row?.approval ?? null, ...color, ...where }
    const saved = row ? await types.update(row.id, data) : await types.insert(data)
    return { id: saved.id, key }
  },
)

const POLICY_FIELDS = {
  type: f.string({ maxLength: 60, label: 'Type', description: 'vacation (default), or a company type with its own yearly limit.' }),
  legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref, or * for all. Left out for a policy of one employment.' }),
  employment: f.string({ maxLength: 300, label: 'Employment', description: 'One person’s employment@1 ref: the policy overrides the legal entity’s for them.' }),
  fromYear: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'From year' }),
  name: f.string({ maxLength: 100, label: 'Name' }),
  description: f.text({ maxLength: 1000, label: 'Description', description: 'A note for HR.' }),
  changeNote: f.text({ maxLength: 500, label: 'Change note', description: 'Why a policy that exists is changed; required then, kept in its history.' }),
  extraDays: f.number({ min: 0, max: 100, label: 'Extra days' }),
  defaultDays: f.number({ min: 0, max: 366, label: 'Days when the contract names none' }),
  negativeDays: f.number({ min: 0, max: 100, label: 'Below zero' }),
  rounding: f.enum(ROUNDINGS, { label: 'Rounding' }),
  contractualExpires: f.string({ maxLength: 5, label: 'Contractual days expire' }),
  carryCap: f.number({ min: 0, max: 366, label: 'Contractual days carried over at most' }),
  drawOrder: f.enum(DRAW_ORDERS, { label: 'Leave taken counts first against', description: 'statutory (default): the statutory days first; contractual: the contract says the contractual and company days go first.' }),
  limitDays: f.number({ min: 0, max: 366, label: 'Days a year', description: 'For a company type with its own limit.' }),
}

type Opt<T> = T | null | undefined
type PolicyInput = { changeNote?: Opt<string>; type?: Opt<string>; legalEntity?: Opt<string>; employment?: Opt<string>; fromYear: number; name?: Opt<string>; description?: Opt<string>; extraDays?: Opt<number>; defaultDays?: Opt<number>; negativeDays?: Opt<number>; rounding?: Opt<(typeof ROUNDINGS)[number]>; contractualExpires?: Opt<string>; carryCap?: Opt<number>; drawOrder?: Opt<DrawOrder>; limitDays?: Opt<number> }

/** Where a policy applies: one employment (over its legal entity's), a legal entity, or every one (*). */
async function scopeOf(ctx: Ctx, input: Pick<PolicyInput, 'legalEntity' | 'employment'>): Promise<{ legalEntity: string; employment: string | null; person: string | null }> {
  if (input.employment) {
    const e = await getEmployment(ctx, input.employment)
    if (!e) throw notFound('Employment')
    return { legalEntity: e.legalEntity, employment: e.ref, person: await accountOf(ctx, e) }
  }
  if (!input.legalEntity) throw invalid('Name a legal entity, * for all, or one employment', ['legalEntity or employment'])
  return { legalEntity: input.legalEntity, employment: null, person: null }
}

/** Checks a policy and gives its record: a vacation policy, or the yearly days of a company type with its own limit. */
async function policyData(ctx: Ctx, input: PolicyInput) {
  const type = input.type?.trim() || 'vacation'
  if (type !== 'vacation') {
    const own = (await listAll(ctx, 'types', { key: type }))[0]
    if (!isCompanyKey(type) || !own || own.counts !== 'own') throw invalid('A policy is for vacation or a company type with its own yearly limit', ['type'])
    if (input.limitDays === undefined || input.limitDays === null) throw invalid('Name the days a year', ['limitDays'])
  }
  if (input.contractualExpires && !MONTH_DAY.test(input.contractualExpires)) throw invalid('Not a day of the year', ['contractualExpires: MM-DD, e.g. 03-31'])
  const scope = await scopeOf(ctx, input)
  const vacation = type === 'vacation'
  return {
    type,
    ...scope,
    fromYear: input.fromYear,
    name: input.name?.trim() || null,
    description: input.description?.trim() || null,
    // A policy for one employment sets only what it names; the rest comes from its legal entity's.
    extraDays: vacation ? (input.extraDays ?? (scope.employment ? null : 0)) : null,
    defaultDays: vacation ? (input.defaultDays ?? null) : null,
    negativeDays: vacation ? (input.negativeDays ?? (scope.employment ? null : 0)) : null,
    rounding: vacation ? (input.rounding ?? (scope.employment ? null : 'up-half')) : null,
    contractualExpires: vacation ? input.contractualExpires || null : null,
    carryCap: vacation ? (input.carryCap ?? null) : null,
    drawOrder: vacation ? (input.drawOrder ?? null) : null,
    limitDays: vacation ? null : (input.limitDays ?? null),
    archived: false,
  }
}

/** Today where a policy applies: the person's day for one person's policy, else the legal entity's (the company's for `*`). */
async function policyDay(ctx: Ctx, scope: { legalEntity: string; employment?: string | null }): Promise<string> {
  const employment = scope.employment ? await getEmployment(ctx, scope.employment) : null
  return employment ? dayOf(ctx, employment) : entityDay(ctx, scope.legalEntity)
}

/** A policy applies from the next leave year on once its scope has one: a year already counted stays as it was. */
async function checkFromYear(ctx: Ctx, data: { type: string; legalEntity: string; employment: string | null; fromYear: number }, id: string | null): Promise<void> {
  const next = yearOf(await policyDay(ctx, data)) + 1
  if (data.fromYear >= next) return
  const same = (await listAll(ctx, 'policies', { type: data.type, legalEntity: data.legalEntity })).filter((p) => (p.employment ?? null) === data.employment && p.id !== id)
  if (same.length) throw conflict('A policy changes from the next leave year on', [`fromYear: ${next} or later`])
}

async function recalculateScope(ctx: Ctx, data: { legalEntity: string; employment: string | null }): Promise<void> {
  if (data.employment) await queueSync(ctx, data.employment)
}

export const savePolicy = defineAction(
  app,
  {
    title: 'Save leave policy',
    description:
      'Creates or changes a leave policy from a leave year on, named and with a note for HR, for a legal entity (or * for all) or for one person’s employment, where it overrides what it names of the legal entity’s. A vacation policy: extra days on top of the contract, the yearly days when the working time names none, how far below zero a request may go, how contractual days round, when carried-over contractual days expire (MM-DD of the next year) and how many may be carried over at most. A policy of a company type with its own limit: its days a year. A change applies from the next leave year once the scope has a policy. HR for leave.',
    effect: 'write',
    input: { ...POLICY_FIELDS, policy: f.string({ maxLength: 60, label: 'Policy', description: 'The policy to change; left out: a new one, or the one of the same type, scope and year.' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const policies = ctx.db.collection('policies')
    const data = await policyData(ctx, input)
    const existing = input.policy
      ? await policies.get(input.policy)
      : (await listAll(ctx, 'policies', { type: data.type, legalEntity: data.legalEntity, fromYear: data.fromYear })).find((p) => (p.employment ?? null) === data.employment)
    if (input.policy && !existing) throw notFound('Policy')
    if (existing && !input.changeNote?.trim()) throw invalid('Say why the policy changes', ['changeNote: required when a policy is changed'])
    await checkFromYear(ctx, data, existing?.id ?? null)
    const saved = existing
      ? await policies.update(existing.id, { ...data, archived: existing.archived ?? false, changeNote: input.changeNote!.trim() })
      : await policies.insert({ ...data, changeNote: null })
    await recalculateScope(ctx, data)
    return { id: saved.id }
  },
)

export const copyPolicy = defineAction(
  app,
  {
    title: 'Copy leave policy',
    description: 'Copies a policy to another legal entity, employment or first year, with a new name: everything else as in the original. HR for leave.',
    effect: 'write',
    input: {
      policy: f.string({ required: true, maxLength: 60, label: 'Policy' }),
      legalEntity: POLICY_FIELDS.legalEntity,
      employment: POLICY_FIELDS.employment,
      fromYear: f.number({ integer: true, min: 2000, max: 2200, label: 'From year' }),
      name: POLICY_FIELDS.name,
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const policies = ctx.db.collection('policies')
    const from = await policies.get(input.policy)
    if (!from) throw notFound('Policy')
    const scope = input.employment || input.legalEntity ? await scopeOf(ctx, input) : { legalEntity: from.legalEntity, employment: from.employment ?? null, person: from.person ?? null }
    const data = {
      type: from.type,
      ...scope,
      fromYear: input.fromYear ?? from.fromYear,
      name: input.name?.trim() || from.name || null,
      description: from.description ?? null,
      extraDays: from.extraDays ?? null,
      defaultDays: from.defaultDays ?? null,
      negativeDays: from.negativeDays ?? null,
      rounding: from.rounding ?? null,
      contractualExpires: from.contractualExpires ?? null,
      carryCap: from.carryCap ?? null,
      drawOrder: from.drawOrder ?? null,
      limitDays: from.limitDays ?? null,
      archived: false,
    }
    const clash = (await listAll(ctx, 'policies', { type: data.type, legalEntity: data.legalEntity, fromYear: data.fromYear })).some((p) => (p.employment ?? null) === data.employment)
    if (clash) throw conflict('This scope already has a policy from that year', ['fromYear, legalEntity or employment: another one'])
    await checkFromYear(ctx, data, null)
    const saved = await policies.insert(data)
    await recalculateScope(ctx, data)
    return { id: saved.id }
  },
)

export const archivePolicy = defineAction(
  app,
  {
    title: 'Archive leave policy',
    description: 'Archives a policy, or brings it back: archived, it no longer applies and the next older one of its scope does; the years it applied to stay as they were booked. HR for leave.',
    effect: 'write',
    input: { policy: f.string({ required: true, maxLength: 60, label: 'Policy' }), archived: f.boolean({ required: true, label: 'Archived' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const policies = ctx.db.collection('policies')
    const p = await policies.get(input.policy)
    if (!p) throw notFound('Policy')
    const saved = await policies.update(p.id, { archived: input.archived })
    await recalculateScope(ctx, { legalEntity: p.legalEntity, employment: p.employment ?? null })
    return { id: saved.id }
  },
)

export const deletePolicy = defineAction(
  app,
  {
    title: 'Delete leave policy',
    description: 'Deletes a policy that has not applied yet (its first year is still ahead). One that applied is archived instead, so the years it counted keep their reason. HR for leave.',
    effect: 'write',
    input: { policy: f.string({ required: true, maxLength: 60, label: 'Policy' }) },
    output: { deleted: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const policies = ctx.db.collection('policies')
    const p = await policies.get(input.policy)
    if (!p) throw notFound('Policy')
    if (p.fromYear <= yearOf(await policyDay(ctx, p))) throw conflict('This policy has applied: archive it instead', ['archivePolicy'])
    await policies.delete(p.id)
    return { deleted: true }
  },
)

export const saveSetting = defineAction(
  app,
  {
    title: 'Save company setting',
    description:
      'Sets a company setting of a legal entity from a day on. A setting that moves a legal value (the notice date, the certificate day, a settlement period) must stay inside the room the country pack allows; one that goes further must rest on a collective agreement, works agreement or work regulations, named in `reference`. HR for leave.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      key: f.string({ required: true, maxLength: 120, label: 'Setting' }),
      value: f.json({ required: true, label: 'Value' }),
      validFrom: f.date({ required: true, label: 'From' }),
      basis: f.enum(SETTING_BASES, { label: 'Basis' }),
      reference: f.string({ maxLength: 300, label: 'Agreement' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!isDay(input.validFrom)) throw invalid('Not a day', ['validFrom: YYYY-MM-DD'])
    const basis = input.basis ?? 'company'
    if (basis !== 'company' && !input.reference?.trim()) throw invalid('Name the agreement the setting rests on', ['reference: its name and date'])
    const country = await countryOf(ctx, input.legalEntity)
    const pack = leavePackFor(country)
    const legal = !!pack.country && input.key.startsWith(`${pack.country.toLowerCase()}.`)
    const checked = checkSetting({ rooms: pack.rooms, values: createValues(pack.values), key: input.key, value: input.value as Value, on: input.validFrom, basis, legal })
    if (!checked.ok) {
      const bound = checked.limit === undefined ? '' : ` (${checked.reason === 'below' ? 'at least' : 'at most'} ${checked.limit})`
      throw invalid('The law does not allow this setting', [`${input.key}: ${checked.reason}${bound}${checked.source ? `, ${checked.source}` : ''}`])
    }
    const settings = ctx.db.collection('settings')
    const data = { legalEntity: input.legalEntity, key: input.key, value: input.value, validFrom: input.validFrom, basis, reference: input.reference?.trim() || null }
    const [row] = await settings.list({ where: { legalEntity: input.legalEntity, key: input.key, validFrom: input.validFrom }, limit: 1 })
    const saved = row ? await settings.update(row.id, data) : await settings.insert(data)
    return { id: saved.id }
  },
)

export const saveFact = defineAction(
  app,
  {
    title: 'Save fact for the rules',
    description:
      'Records a dated fact about one employment that the country pack reads and HR Core does not keep yet: a flag the pack declares (e.g. first-employment, reduced-daily-norm), or a figure of the previous employer from the work certificate (e.g. on-demand days used). No reason is kept. HR for leave.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
      kind: f.enum(['flag', 'previous', 'figure'] as const, { required: true, label: 'Kind' }),
      key: f.string({ required: true, maxLength: 80, label: 'Fact' }),
      value: f.number({ label: 'Figure' }),
      from: f.date({ label: 'From' }),
      to: f.date({ label: 'Until' }),
    },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    const person = await accountOf(ctx, employment)
    if (!person) throw conflict('This person has no Openbase account yet')
    if (input.kind === 'flag') {
      const pack = leavePackFor(await countryOf(ctx, employment.legalEntity))
      if (!pack.flags.includes(input.key)) throw invalid('The country rules read no such flag', [`key: one of ${pack.flags.join(', ') || 'none'}`])
    } else if (typeof input.value !== 'number') throw invalid('A figure needs its value', ['value: required'])
    else if (input.kind === 'figure' && !FIGURES.includes(input.key)) throw invalid('HR Leave reads no such figure', [`key: one of ${FIGURES.join(', ')}`])
    if (input.from && input.to && input.to < input.from) throw invalid('Ends before it starts', ['to: on or after from'])
    const saved = await ctx.db.collection('facts').insert({ person, employment: employment.ref, kind: input.kind, key: input.key, value: input.value ?? null, from: input.from ?? null, to: input.to ?? null })
    await queueSync(ctx, employment.ref)
    return { id: saved.id }
  },
)

export const adjustAccount = defineAction(
  app,
  {
    title: 'Adjust leave account',
    description:
      'Books an adjustment on a leave account with a reason, in the account’s unit, in one leave year and part: days or hours added (positive) or taken (negative) with `amount`, or the part set to what is left with `setTo` (the difference is booked), from the day `on` (today when left out), e.g. the § 208 SGB IX days for a severe disability (L15) or a correction. HR takes one back with undoAdjustment. HR for leave.',
    effect: 'write',
    api: true,
    input: {
      employment: f.string({ required: true, maxLength: 300, label: 'Employment' }),
      year: f.number({ required: true, integer: true, min: 2000, max: 2200, label: 'Leave year' }),
      part: f.enum(PARTS, { required: true, label: 'Part' }),
      amount: f.number({ min: -366 * 24, max: 366 * 24, label: 'Amount', description: 'Added (positive) or taken (negative).' }),
      setTo: f.number({ min: -366 * 24, max: 366 * 24, label: 'Left after', description: 'What the part should have left; instead of amount.' }),
      on: f.date({ label: 'From', description: 'The day it counts from; today when left out.' }),
      label: f.string({ maxLength: 60, label: 'What', description: 'e.g. disability, correction, carry-over.' }),
      note: f.text({ required: true, maxLength: 500, label: 'Reason' }),
    },
    output: { id: f.string(), amount: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if ((input.amount === undefined || input.amount === null) === (input.setTo === undefined || input.setTo === null)) throw invalid('Give either an amount or what is left after', ['amount or setTo'])
    if (input.on && !isDay(input.on)) throw invalid('Not a day', ['on: YYYY-MM-DD'])
    const employment = await getEmployment(ctx, input.employment)
    if (!employment) throw notFound('Employment')
    const person = await accountOf(ctx, employment)
    if (!person) throw conflict('This person has no Openbase account yet')
    const state = await stateOf(ctx, employment)
    const left = accountLines(state).lines.find((l) => l.year === input.year && l.part === input.part)?.left ?? 0
    const amount = round(input.setTo !== undefined && input.setTo !== null ? input.setTo - left : input.amount!, 4)
    if (!amount) {
      if (input.setTo !== undefined && input.setTo !== null) return { id: null, amount: 0 }
      throw invalid('An adjustment changes the account', ['amount: not 0'])
    }
    const [made] = await ctx.db.collection('ledger').post([
      { person, employment: employment.ref, account: ANNUAL, year: input.year, part: input.part, kind: 'adjustment', amount, unit: state.unit.unit, label: input.label?.trim() || (input.setTo !== undefined && input.setTo !== null ? 'set' : 'adjustment'), note: input.note.trim(), rule: null, keys: null, absence: null, on: input.on ?? state.today },
    ])
    return { id: made!.id, amount }
  },
)

export const undoAdjustment = defineAction(
  app,
  {
    title: 'Take back adjustment',
    description: 'Takes back an adjustment HR booked: the journal keeps it and books its reversal with the reason. Grants, bookings and expiries the rules post are not taken back this way. HR for leave.',
    effect: 'write',
    api: true,
    input: { entry: f.string({ required: true, maxLength: 60, label: 'Entry' }), note: f.text({ required: true, maxLength: 500, label: 'Reason' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const ledger = ctx.db.collection('ledger')
    const entry = await ledger.get(input.entry)
    if (!entry) throw notFound('Entry')
    if (entry.kind !== 'adjustment' || (entry as { reverses?: string | null }).reverses) throw conflict('Only an adjustment HR booked is taken back')
    const taken = (await listAll(ctx, 'ledger', { employment: entry.employment })).some((e) => (e as { reverses?: string | null }).reverses === entry.id)
    if (taken) throw conflict('This adjustment is taken back already')
    const done = await ledger.reverse(entry.id, { note: input.note.trim() })
    return { id: (done as { id: string }).id }
  },
)

export const recalculate = defineAction(
  app,
  {
    title: 'Recalculate leave account',
    description: 'Brings one employment’s leave account in line with the rules now: the grants of each leave year and the bookings of its absences. HR for leave.',
    effect: 'write',
    input: { employment: f.string({ required: true, maxLength: 300, label: 'Employment' }) },
    output: { queued: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    await queueSync(ctx, input.employment)
    return { queued: true }
  },
)

export const allowApp = defineAction(
  app,
  {
    title: 'Allow app to ask who is absent',
    description: 'Lets another app of the workspace (HR Time, Approvals, shift planning) ask absence@1 as itself who is absent and for how many hours, never why; or takes that back. HR for leave.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const connections = ctx.db.collection('connections')
    const [row] = await connections.list({ limit: 1 })
    const apps = new Set(row?.apps ?? [])
    if (input.allowed) apps.add(input.app)
    else apps.delete(input.app)
    const list = [...apps].slice(0, 20)
    if (row) await connections.update(row.id, { apps: list })
    else await connections.insert({ apps: list })
    return { apps: list }
  },
)

export const absenceApps = defineAction(
  app,
  {
    description: 'The other apps of the workspace, whether each asks for absence@1 and whether HR allowed it to ask who is absent. HR for leave.',
    effect: 'read',
    input: {},
    output: { apps: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [row] = await ctx.db.collection('connections').list({ limit: 1 })
    const allowed = new Set(row?.apps ?? [])
    const apps = await ctx.apps.list()
    return { apps: apps.map((x) => ({ id: x.id, name: x.name, asks: x.asks.includes('absence@1'), allowed: allowed.has(x.id) })) }
  },
)

export const listTypes = defineAction(
  app,
  {
    description: 'Every absence type of a legal entity’s country, with the company’s choices: built-in, statutory (from the country pack) and the company’s own; key, payroll category, what it takes, approval, away, health, shown, half days, on or off. Also `rules`: each country with rules and the day they were last checked against their sources (`asOf`).',
    effect: 'read',
    api: true,
    input: { country: f.string({ maxLength: 10, label: 'Country' }) },
    output: { types: f.json({ required: true }), rules: f.json({ required: true }) },
  },
  async (input, ctx) => ({
    types: (await typesOf(ctx, input.country ?? null)).filter((t) => inCountry(t, input.country ?? null)),
    rules: Object.values(PACKS)
      .filter((p) => !input.country || p.country === countryCode(input.country))
      .map((p) => ({ country: p.country, asOf: p.asOf })),
  }),
)

export const setLeavePlan = defineAction(
  app,
  {
    title: 'Use a leave plan',
    description:
      'Switches the leave plan of a legal entity on or off from its today on. In Poland the law asks for one (art. 163 KP) unless the union agreed otherwise or there is none, so it is on until HR switches it off. Elsewhere it is the company’s own practice, off until HR switches it on: people then mark requests as part of the year’s plan, and HR sees the plan on the leave plan page. HR for leave.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      on: f.boolean({ required: true, label: 'Use a leave plan' }),
    },
    output: { plan: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const country = await countryOf(ctx, input.legalEntity)
    const data = { legalEntity: input.legalEntity, key: planKeyOf(country), value: input.on, validFrom: await entityDay(ctx, input.legalEntity), basis: 'company' as const, reference: null }
    const settings = ctx.db.collection('settings')
    const [row] = await settings.list({ where: { legalEntity: data.legalEntity, key: data.key, validFrom: data.validFrom }, limit: 1 })
    if (row) await settings.update(row.id, data)
    else await settings.insert(data)
    return { plan: input.on }
  },
)

export const legalEntities = defineAction(
  app,
  {
    description: 'The legal entities HR Core lets the caller read, with their name, country and whether each keeps a leave plan (`plan`), for HR’s forms (company leave, policies, the leave plan). HR for leave.',
    effect: 'read',
    api: true,
    input: {},
    output: { entities: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const page = await formats(ctx).list('legal-entity@1', { limit: 100 })
    const entities = page.items.map((e) => ({ ref: e.ref, name: typeof e.name === 'string' ? e.name : e.ref, country: typeof e.country === 'string' ? e.country : null }))
    const plans = await plansOf(ctx, entities)
    return { entities: entities.map((e) => ({ ...e, plan: plans.get(e.ref) ?? false })).sort((a, b) => a.name.localeCompare(b.name)) }
  },
)
