import { f } from '@openbase/app-sdk'
import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import app, { type AccountChart, type Period } from '../openbase.app'
import { groupPaths, previewSavedChart, type AccountGroups, type ChartAccount, type ChartVersion } from '../shared/chart-preview'
import { label, source } from '../shared/strings'
import { access, clean, fail, guard, type Ctx } from './policy'

const book = f.string({ ...label('book'), required: true })
const version = f.number({ ...label('chartRevision'), required: true, min: 0, integer: true })

function validAccount(data: unknown): data is ChartAccount {
  if (!data || typeof data !== 'object') return false
  const row = data as Record<string, unknown>
  return typeof row.code === 'string' && typeof row.externalId === 'string' && typeof row.name === 'string' &&
    (row.group == null || typeof row.group === 'string') && (row.inactive == null || typeof row.inactive === 'boolean') &&
    typeof row.namePl === 'string' && Array.isArray(row.attributes) && row.attributes.every(v => typeof v === 'string')
}

const empty = (): ChartVersion => ({ id: '', revision: 0, accounts: [], groups: {}, journalPrefix: '' })

function validGroups(groups: unknown): groups is AccountGroups {
  return !!groups && typeof groups === 'object' && !Array.isArray(groups) &&
    Object.values(groups).every((g: unknown) => !!g && typeof g === 'object' &&
      'name' in g && typeof g.name === 'string' && 'parent' in g && typeof g.parent === 'string')
}

function read(ctx: Ctx, chart: AccountChart): ChartVersion | Promise<never> {
  const { id, revision, accounts } = chart
  if (!Array.isArray(accounts) || !accounts.every(validAccount)) return fail(ctx, 'invalidBaseline')
  const groups = chart.groups ?? {}
  if (!validGroups(groups) || !groupPaths(groups) || accounts.some(a => a.group && !Object.hasOwn(groups, a.group)))
    return fail(ctx, 'invalidBaseline')
  return { id, revision, accounts, groups, journalPrefix: chart.journalPrefix ?? '' }
}

async function latest(ctx: Ctx, book: string): Promise<ChartVersion> {
  const [chart] = await ctx.db.collection('accountCharts').list({
    where: { book }, orderBy: { field: 'revision', direction: 'desc' }, limit: 1,
  })
  return chart ? read(ctx, chart) : empty()
}

export async function activeChart(ctx: Ctx, period: Period): Promise<ChartVersion> {
  if (!period.accountChart) return empty()
  const chart = await ctx.db.collection('accountCharts').get(period.accountChart)
  if (!chart || chart.book !== period.book) return fail(ctx, 'denied', 403)
  return read(ctx, chart)
}

const companyChart = defineAction(app, {
  title: source('companyChart'), effect: 'read',
  description: 'Read the latest saved chart in one accessible company, including source IDs and exact text codes.',
  input: { book },
}, async ({ book }, ctx) => {
  await access(ctx, book)
  return latest(ctx, book)
})

type Settings = Pick<ChartVersion, 'accounts' | 'groups' | 'journalPrefix'>
type Change = (current: ChartVersion) => Partial<Settings> | null | Promise<never>

// The unique company/revision pair resolves concurrent edits. Re-evaluate only for an identical retry.
async function revise(ctx: Ctx, book: string, revision: number, change: Change) {
  await access(ctx, book, true)
  const current = await latest(ctx, book)
  const patch = await change(current)
  if (!patch) return { id: current.id, revision: current.revision, added: 0 }
  if (current.revision !== revision) return fail(ctx, 'chartUpdated', 409)
  const { accounts, groups, journalPrefix } = { ...current, ...patch }
  try {
    const next = await ctx.db.collection('accountCharts').insert({
      book, revision: revision + 1, accounts, groups, ...(journalPrefix ? { journalPrefix } : {}),
    })
    return { id: next.id, revision: next.revision, added: accounts.length - current.accounts.length }
  } catch (e) {
    if (!(e instanceof OpenBaseError) || e.status !== 409) throw e
    const saved = await latest(ctx, book)
    if (!await change(saved)) return { id: saved.id, revision: saved.revision, added: 0 }
    return fail(ctx, 'chartUpdated', 409)
  }
}

const saveChart = defineAction(app, {
  title: source('saveChart'), effect: 'write',
  description: 'Add accounts from a checked CSV to a company chart. Use the reviewed revision. No existing code or source mapping can be replaced.',
  input: { book, revision: version, csv: f.text({ ...label('chartInput'), required: true }) },
}, async ({ book, revision, csv }, ctx) => revise(ctx, book, revision, current => {
  const result = previewSavedChart(book, csv, current.accounts)
  if ('error' in result) return fail(ctx, result.error)
  if ('error' in result.preview || result.preview.blocked) return fail(ctx, 'chartBlocked')
  return result.additions.length ? { accounts: [...current.accounts, ...result.additions] } : null
}))

const groupCode = f.string({ ...label('groupCode'), maxLength: 32 })
const setAccountGroup = defineAction(app, {
  title: source('setAccountGroup'), effect: 'write',
  description: 'Create a group or explicitly edit its name or parent in a new company chart version. Omit parent for a top-level group.',
  input: { book, revision: version, code: f.string({ ...label('groupCode'), required: true, maxLength: 32 }),
    name: f.string({ ...label('groupName'), required: true, maxLength: 100 }),
    parent: groupCode, create: f.boolean({ ...label('newGroup'), required: true }) },
}, async (input, ctx) => revise(ctx, input.book, input.revision, current => {
  const code = input.code.trim().normalize('NFC')
  const name = clean(input.name)
  const parent = input.parent ?? ''
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(code) || !name) return fail(ctx, 'badGroup')
  const previous = Object.hasOwn(current.groups, code) ? current.groups[code] : undefined
  if (previous?.name === name && previous.parent === parent) return null
  if (input.create === !!previous) return fail(ctx, 'badGroup')
  const groups = { ...current.groups, [code]: { name, parent } }
  if (!groupPaths(groups)) return fail(ctx, 'badGroup')
  return { groups }
}))

const changeAccount = defineAction(app, {
  title: source('changeAccount'), effect: 'write',
  description: 'Set the display name, Polish name, group and active status for a saved code. Omit the Polish name or group to clear it. Preserves its original source identity and all posted entries.',
  input: { book, revision: version, code: f.string({ ...label('chartCode'), required: true, maxLength: 80 }),
    name: f.text({ ...label('accountName'), required: true }), namePl: f.text(label('accountNamePl')),
    group: groupCode, active: f.boolean({ ...label('activeAccount'), required: true }) },
}, async (input, ctx) => revise(ctx, input.book, input.revision, current => {
  const account = current.accounts.find(a => a.code === input.code)
  const name = clean(input.name)
  const namePl = clean(input.namePl ?? '')
  const group = input.group ?? ''
  if (!account || !name || (group && !Object.hasOwn(current.groups, group))) return fail(ctx, 'invalidAccount')
  if (account.name === name && account.namePl === namePl && (account.group ?? '') === group &&
    !account.inactive === input.active) return null
  // The original CSV attributes stay intact for comparison with a repeated import.
  const changed = { ...account, name, namePl, group, inactive: !input.active }
  return { accounts: current.accounts.map(row => row === account ? changed : row) }
}))

const setJournalPrefix = defineAction(app, {
  title: source('setJournalPrefix'), effect: 'write',
  description: 'Set the monthly series prefix for manual opening and general entries in a new chart version. After adoption each numbered entry supports up to 19 lines. Prefix changes keep the same monthly sequence.',
  input: { book, revision: version, prefix: f.string({ ...label('journalPrefix'), required: true, maxLength: 16 }) },
}, async ({ book, revision, prefix }, ctx) => revise(ctx, book, revision, current => {
  const journalPrefix = prefix.trim().normalize('NFC')
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(journalPrefix)) return fail(ctx, 'badPrefix')
  return current.journalPrefix === journalPrefix ? null : { journalPrefix }
}))

const applyChart = defineAction(app, {
  title: source('applyChart'), effect: 'write',
  description: 'Use the selected company chart in an open month. Earlier months keep their own accounts.',
  input: { book, period: f.string({ ...label('period'), required: true }),
    chart: f.string({ ...label('companyChart'), required: true }), version },
}, async ({ book, period, chart, version }, ctx) => {
  const p = await guard(ctx, book, period)
  if (p.state !== 'open') return fail(ctx, 'locked', 409)
  if (p.accountChart === chart) return { replay: true }
  const current = await latest(ctx, book)
  if (!chart || current.id !== chart || p.version !== version) return fail(ctx, 'chartUpdated', 409)
  await ctx.db.collection('periods').transition(period, 'configure', {
    expectedVersion: p.version, data: { accountChart: chart },
  })
  return { replay: false }
})

export const chartActions = { companyChart, saveChart, applyChart, setAccountGroup, changeAccount, setJournalPrefix }
