import { defineAction } from '@openbase/app-sdk/server'
import { f, type OrderBy, type Where } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  DEAL_STATES,
  FORMS_OF_ADDRESS,
  LIVE_ORGANIZATION_STATES,
  LIVE_PERSON_STATES,
  ORGANIZATION_STATES,
  PERSON_STATES,
} from '../shared/constants'
import { isActiveOn } from '../shared/dates'
import { cleanText, normalizeLanguage } from '../shared/normalize'
import { listPipelinesCore } from './deals'
import { conflict, invalid, isConflictError, notFound, requireEditor, requireReaderOrMember, todayDate, type Collections, type Ctx, type Rec } from './model'

// Read models for the OpenCRM pages: one call per list view with its total and,
// for deals, the per-stage counts and sums per currency (never converted).

const PAGE_MAX = 200
const BOARD_CARDS = 100
const DIRECTIONS = ['asc', 'desc'] as const

type ListInput = {
  query?: string | null
  state?: string | null
  owner?: string | null
  custom?: Record<string, unknown> | null
  sort?: string | null
  direction?: 'asc' | 'desc' | null
  offset?: number | null
  limit?: number | null
}

type Sum = { currency: string; amount: number }

const commonInput = {
  query: f.string({ maxLength: 200, label: 'Search' }),
  state: f.string({ maxLength: 40, label: 'State' }),
  owner: f.person({ label: 'Owner' }),
  custom: f.json<Record<string, string>>({ label: 'Custom field filters', description: 'Values of custom choice or yes-no fields by key, e.g. {"segment":"retail","vip":"true"}.' }),
  sort: f.string({ maxLength: 60, label: 'Sort field' }),
  direction: f.enum(DIRECTIONS, { label: 'Sort direction' }),
  offset: f.number({ integer: true, min: 0, label: 'Offset' }),
  limit: f.number({ integer: true, min: 1, max: PAGE_MAX, label: 'Limit' }),
}

function customFilters(raw: Record<string, unknown> | null | undefined): Array<[string, string]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  return Object.entries(raw)
    .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '' && /^[A-Za-z][A-Za-z0-9_]*$/.test(e[0]))
    .slice(0, 10)
}

function matchesCustom(row: Record<string, unknown>, filters: Array<[string, string]>): boolean {
  return filters.every(([key, want]) => {
    const v = row[`$${key}`]
    if (want === 'true' || want === 'false') return (v === true) === (want === 'true')
    return Array.isArray(v) ? v.includes(want) : v === want
  })
}

function compareValues(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0
  if (a == null) return 1
  if (b == null) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

/**
 * A page of a collection with its total. Plain filters go to the database; custom field
 * filters are not database fields, so with them the matching rows are read and paged here.
 */
async function pageOf<K extends 'organizations' | 'people' | 'deals'>(
  ctx: Ctx,
  name: K,
  where: Where,
  input: ListInput,
  sortable: readonly string[],
  fallbackSort: string,
): Promise<{ rows: Rec<K>[]; total: number }> {
  const sort = input.sort && sortable.includes(input.sort) ? input.sort : fallbackSort
  const direction = input.direction ?? (sort === 'updatedAt' || sort === 'createdAt' ? 'desc' : 'asc')
  const orderBy: OrderBy[] = sort === fallbackSort ? [{ field: sort, direction }] : [{ field: sort, direction }, { field: fallbackSort, direction: 'asc' }]
  const offset = input.offset ?? 0
  const limit = Math.min(input.limit ?? 50, PAGE_MAX)
  const custom = customFilters(input.custom)
  const coll = ctx.db.collection(name)
  if (!custom.length) {
    const [rows, total] = await Promise.all([coll.list({ where, orderBy, limit, offset }), coll.count(where)])
    return { rows: rows as Rec<K>[], total }
  }
  const all: Rec<K>[] = []
  for (let o = 0; ; o += 500) {
    const batch = (await coll.list({ where, orderBy, limit: 500, offset: o })) as Rec<K>[]
    all.push(...batch.filter((r) => matchesCustom(r as unknown as Record<string, unknown>, custom)))
    if (batch.length < 500) break
  }
  return { rows: all.slice(offset, offset + limit), total: all.length }
}

async function byIds<K extends keyof Collections & string>(ctx: Ctx, name: K, ids: readonly (string | null | undefined)[]): Promise<Map<string, Rec<K>>> {
  const unique = [...new Set(ids.filter((v): v is string => typeof v === 'string' && v.length > 0))]
  const out = new Map<string, Rec<K>>()
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50)
    const rows = (await ctx.db.collection(name).list({ where: { id: { in: chunk } }, limit: 50 })) as Rec<K>[]
    for (const r of rows) out.set(r.id, r)
  }
  return out
}

function searchGroups(query: string | null | undefined, fields: readonly string[]): Where {
  const q = cleanText(query)
  if (!q) return {}
  if (fields.length === 1) return { [fields[0]!]: { contains: q } }
  return { or: fields.map((field) => ({ [field]: { contains: q } })) }
}

type Totals = Map<string, number>

function addSum(totals: Totals, currency: string | null | undefined, amount: number | null | undefined): void {
  if (!currency || typeof amount !== 'number') return
  totals.set(currency, (totals.get(currency) ?? 0) + amount)
}

const sortSums = (totals: Totals): Sum[] =>
  [...totals].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency))

export type OrganizationRow = Rec<'organizations'> & { parentName: string | null }

async function withParents(ctx: Ctx, rows: readonly Rec<'organizations'>[]): Promise<OrganizationRow[]> {
  const parents = await byIds(
    ctx,
    'organizations',
    rows.map((r) => r.parent),
  )
  return rows.map((r) => ({ ...r, parentName: r.parent ? (parents.get(r.parent)?.name ?? null) : null }))
}

export const listOrganizationsView = defineAction(
  app,
  {
    title: 'List organizations for a view',
    description: 'One page of organizations matching search and filters, with the total and each parent organization name; merged organizations are left out unless asked for by state.',
    effect: 'read',
    input: {
      ...commonInput,
      country: f.string({ maxLength: 10, label: 'Country' }),
      industry: f.string({ maxLength: 120, label: 'Industry' }),
      parent: f.ref('organizations', { label: 'Parent organization' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    const state = input.state && (ORGANIZATION_STATES as readonly string[]).includes(input.state) ? input.state : null
    const where: Where = {
      ...searchGroups(input.query, ['name', 'primaryDomain', 'phone', 'customerNumber']),
      state: state ?? { in: [...LIVE_ORGANIZATION_STATES] },
      ...(input.owner ? { owner: input.owner } : {}),
      ...(input.country ? { country: input.country } : {}),
      ...(input.industry ? { industry: input.industry } : {}),
      ...(input.parent ? { parent: input.parent } : {}),
    }
    const { rows, total } = await pageOf(ctx, 'organizations', where, input, ['name', 'customerNumber', 'country', 'industry', 'phone', 'createdAt', 'updatedAt'], 'name')
    return { rows: await withParents(ctx, rows), total }
  },
)

export type PersonRow = Rec<'people'> & { organizationName: string | null; jobTitle: string | null }

export const listPeopleView = defineAction(
  app,
  {
    title: 'List people for a view',
    description: 'One page of people matching search and filters, with the total, each with the name of their current organization and job title there; merged and erased people are left out unless asked for by state.',
    effect: 'read',
    input: {
      ...commonInput,
      organization: f.ref('organizations', { label: 'Organization' }),
      language: f.string({ maxLength: 35, label: 'Language' }),
      formOfAddress: f.enum(FORMS_OF_ADDRESS, { label: 'Form of address' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    const state = input.state && (PERSON_STATES as readonly string[]).includes(input.state) ? input.state : null
    const lang = input.language ? (normalizeLanguage(input.language) ?? cleanText(input.language)) : null
    const where: Where = {
      ...searchGroups(input.query, ['name', 'givenName', 'familyName', 'primaryEmail', 'primaryPhone', 'customerNumber']),
      state: state ?? { in: [...LIVE_PERSON_STATES] },
      ...(input.owner ? { owner: input.owner } : {}),
      ...(input.organization ? { organization: input.organization } : {}),
      ...(lang ? { language: lang } : {}),
      ...(input.formOfAddress ? { formOfAddress: input.formOfAddress } : {}),
    }
    const { rows, total } = await pageOf(
      ctx,
      'people',
      where,
      input,
      ['name', 'givenName', 'familyName', 'customerNumber', 'primaryEmail', 'language', 'createdAt', 'updatedAt'],
      'name',
    )
    return { rows: await withOrganizations(ctx, rows), total }
  },
)

async function withOrganizations(ctx: Ctx, rows: readonly Rec<'people'>[]): Promise<PersonRow[]> {
  const orgs = await byIds(ctx, 'organizations', rows.map((r) => r.organization))
  const today = todayDate()
  const titles = new Map<string, string>()
  const ids = rows.filter((r) => r.organization).map((r) => r.id)
  for (let i = 0; i < ids.length; i += 50) {
    const affs = await ctx.db.collection('affiliations').list({ where: { person: { in: ids.slice(i, i + 50) }, ended: { in: [false, null] } }, limit: 500 })
    for (const a of affs) {
      const person = rows.find((r) => r.id === a.person)
      if (!person || a.organization !== person.organization || !a.title || !isActiveOn(a, today)) continue
      if (a.primary || !titles.has(a.person)) titles.set(a.person, a.title)
    }
  }
  return rows.map((r) => ({ ...r, organizationName: r.organization ? (orgs.get(r.organization)?.name ?? null) : null, jobTitle: titles.get(r.id) ?? null }))
}

export type DealRow = Rec<'deals'> & { organizationName: string | null; personName: string | null }

async function withParties(ctx: Ctx, rows: readonly Rec<'deals'>[]): Promise<DealRow[]> {
  const [orgs, people] = await Promise.all([byIds(ctx, 'organizations', rows.map((r) => r.organization)), byIds(ctx, 'people', rows.map((r) => r.person))])
  return rows.map((r) => ({
    ...r,
    organizationName: r.organization ? (orgs.get(r.organization)?.name ?? null) : null,
    personName: r.person ? (people.get(r.person)?.name ?? null) : null,
  }))
}

function dealWhere(input: ListInput & { pipeline?: string | null; stage?: string | null; organization?: string | null; person?: string | null }): Where {
  const state = input.state && (DEAL_STATES as readonly string[]).includes(input.state) ? input.state : null
  return {
    ...searchGroups(input.query, ['title']),
    ...(state ? { state } : {}),
    ...(input.owner ? { owner: input.owner } : {}),
    ...(input.pipeline ? { pipeline: input.pipeline } : {}),
    ...(input.stage ? { stage: input.stage } : {}),
    ...(input.organization ? { organization: input.organization } : {}),
    ...(input.person ? { person: input.person } : {}),
  }
}

async function sumsOf(ctx: Ctx, where: Where, custom: Array<[string, string]>): Promise<Sum[]> {
  const sums: Totals = new Map()
  if (!custom.length) {
    const groups = await ctx.db.collection('deals').balance({ sum: ['amount'], groupBy: ['currency'], where })
    for (const g of groups) addSum(sums, g.group.currency as string | null, g.sums.amount)
    return sortSums(sums)
  }
  for (let o = 0; ; o += 500) {
    const batch = await ctx.db.collection('deals').list({ where, limit: 500, offset: o })
    for (const d of batch) if (matchesCustom(d as unknown as Record<string, unknown>, custom)) addSum(sums, d.currency, d.amount)
    if (batch.length < 500) break
  }
  return sortSums(sums)
}

export const listDealsView = defineAction(
  app,
  {
    title: 'List deals for a view',
    description: 'One page of deals matching search and filters, with the total and the sum of their amounts per currency (never converted), each with its organization and person names.',
    effect: 'read',
    input: {
      ...commonInput,
      pipeline: f.string({ maxLength: 60, label: 'Pipeline' }),
      stage: f.string({ maxLength: 60, label: 'Stage' }),
      organization: f.ref('organizations', { label: 'Organization' }),
      person: f.ref('people', { label: 'Person' }),
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    const where = dealWhere(input)
    const [{ rows, total }, sums] = await Promise.all([
      pageOf(ctx, 'deals', where, input, ['title', 'amount', 'closeDate', 'stage', 'createdAt', 'updatedAt'], 'title'),
      sumsOf(ctx, where, customFilters(input.custom)),
    ])
    return { rows: await withParties(ctx, rows), total, sums }
  },
)

type Column = { stage: string; count: number; sums: Sum[]; deals: Rec<'deals'>[] }
type BoardStage = { key: string }

const byCloseDate = (a: Rec<'deals'>, b: Rec<'deals'>) => compareValues(a.closeDate, b.closeDate) || compareValues(a.title, b.title)

async function boardInDatabase(ctx: Ctx, where: Where, stages: readonly BoardStage[]): Promise<{ list: Column[]; stray: number }> {
  const groups = await ctx.db.collection('deals').balance({ sum: ['amount'], groupBy: ['stage', 'currency'], where })
  const list = await Promise.all(
    stages.map(async (s) => {
      const mine = groups.filter((g) => g.group.stage === s.key)
      const sums: Totals = new Map()
      for (const g of mine) addSum(sums, g.group.currency as string | null, g.sums.amount)
      const deals = mine.length
        ? ((await ctx.db.collection('deals').list({
            where: { ...where, stage: s.key },
            orderBy: [{ field: 'closeDate', direction: 'asc' }, { field: 'title', direction: 'asc' }],
            limit: BOARD_CARDS,
          })) as Rec<'deals'>[]).sort(byCloseDate)
        : []
      return { stage: s.key, count: mine.reduce((n, g) => n + g.count, 0), sums: sortSums(sums), deals }
    }),
  )
  const known = new Set(stages.map((s) => s.key))
  const stray = groups.filter((g) => !known.has(String(g.group.stage))).reduce((n, g) => n + g.count, 0)
  return { list, stray }
}

async function boardInMemory(ctx: Ctx, where: Where, stages: readonly BoardStage[], custom: Array<[string, string]>): Promise<{ list: Column[]; stray: number }> {
  const all: Rec<'deals'>[] = []
  for (let o = 0; ; o += 500) {
    const batch = await ctx.db.collection('deals').list({ where, limit: 500, offset: o })
    all.push(...batch.filter((d) => matchesCustom(d as unknown as Record<string, unknown>, custom)))
    if (batch.length < 500) break
  }
  const list = stages.map((s) => {
    const deals = all.filter((d) => d.stage === s.key)
    const sums: Totals = new Map()
    for (const d of deals) addSum(sums, d.currency, d.amount)
    return { stage: s.key, count: deals.length, sums: sortSums(sums), deals: [...deals].sort(byCloseDate).slice(0, BOARD_CARDS) }
  })
  const known = new Set(stages.map((s) => s.key))
  return { list, stray: all.filter((d) => !known.has(d.stage)).length }
}

export const dealBoard = defineAction(
  app,
  {
    title: 'Deal board of a pipeline',
    description: 'The deals of one pipeline grouped by stage in stage order: per stage the count, the sum of amounts per currency (never converted) and up to 100 cards, soonest close date first.',
    effect: 'read',
    input: {
      pipeline: f.string({ maxLength: 60, label: 'Pipeline' }),
      query: f.string({ maxLength: 200, label: 'Search' }),
      owner: f.person({ label: 'Owner' }),
      custom: commonInput.custom,
    },
  },
  async (input, ctx) => {
    await requireReaderOrMember(ctx)
    const listed = await listPipelinesCore(ctx)
    const pipeline = listed.pipelines.find((p) => p.key === input.pipeline) ?? listed.pipelines.find((p) => p.isDefault) ?? listed.pipelines[0]
    if (!pipeline) throw notFound('Pipeline')
    const stages = listed.stages.filter((s) => s.pipeline === pipeline.key)
    const where = dealWhere({ ...input, pipeline: pipeline.key })
    const custom = customFilters(input.custom)
    const columns = custom.length ? await boardInMemory(ctx, where, stages, custom) : await boardInDatabase(ctx, where, stages)
    const stray = columns.stray
    const named = await withParties(ctx, columns.list.flatMap((c) => c.deals))
    const byId = new Map(named.map((d) => [d.id, d]))
    return {
      pipeline: pipeline.key,
      pipelines: listed.pipelines,
      stages,
      columns: columns.list.map((c) => ({ ...c, deals: c.deals.map((d) => byId.get(d.id)!) })),
      stray,
    }
  },
)

export const updateDeal = defineAction(
  app,
  {
    title: 'Rename deal',
    description: 'Changes a deal’s title. Stage, amount, currency, owner and close date change through moveDeal so the dated history stays complete.',
    effect: 'write',
    api: true,
    input: {
      deal: f.ref('deals', { required: true, label: 'Deal' }),
      title: f.string({ required: true, maxLength: 200, label: 'Title' }),
    },
  },
  async (input, ctx) => {
    await requireEditor(ctx)
    const title = cleanText(input.title)
    if (!title) throw invalid('Deal title is required', ['title: required'])
    const deal = await ctx.db.collection('deals').get(input.deal)
    if (!deal) throw notFound('Deal')
    if (deal.title === title) return deal
    try {
      return await ctx.db.collection('deals').update(deal.id, { title }, { expectedVersion: deal.version })
    } catch (err) {
      if (isConflictError(err)) throw conflict('The deal changed meanwhile; try again')
      throw err
    }
  },
)
