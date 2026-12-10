import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { conflict, insertGranted, invalid, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'
import { grantedApps } from './sync'
import { daysOf } from './zones'

const inEffect = (r: { validFrom?: string | null; validTo?: string | null }, day: string) => (!r.validFrom || r.validFrom <= day) && (!r.validTo || r.validTo >= day)
const overlap = (a: { validFrom?: string | null; validTo?: string | null }, b: { validFrom?: string | null; validTo?: string | null }) =>
  (a.validFrom ?? '0000') <= (b.validTo ?? '9999') && (b.validFrom ?? '0000') <= (a.validTo ?? '9999')

function checkDates(from: string | null | undefined, to: string | null | undefined): void {
  if (from && to && to < from) throw invalid('The end is before the start', ['validTo: on or after validFrom'])
}

/**
 * Keeps the works councils in step with HR Core's own records, once a day and
 * after every change: a member whose employment with the legal entity has
 * ended drops out, and each legal entity with works councils has
 * `worksCouncil` true exactly while one is in effect (legal-entity@1, read by
 * Offboarding). A legal entity without any keeps the value HR set.
 */
export async function refreshCouncils(ctx: Ctx): Promise<void> {
  const councils = await listAll(ctx, 'worksCouncils')
  if (!councils.length) return
  const [entities, employments] = await Promise.all([listAll(ctx, 'legalEntities'), listAll(ctx, 'employments')])
  const days = await daysOf(ctx)
  const employed = new Set(employments.filter((e) => e.state !== 'left' && e.account).map((e) => `${e.legalEntity}|${e.account}`))
  for (const c of councils) {
    const members = [...(c.members ?? [])]
    const kept = members.filter((m) => employed.has(`${c.legalEntity}|${m}`))
    if (kept.length !== members.length) await ctx.db.collection('worksCouncils').update(c.id, { members: kept })
  }
  for (const l of entities) {
    const mine = councils.filter((c) => c.legalEntity === l.id)
    if (!mine.length) continue
    const has = mine.some((c) => inEffect(c, days.ofLegalEntity(l.id)))
    if (Boolean(l.worksCouncil) !== has) await ctx.db.collection('legalEntities').update(l.id, { worksCouncil: has })
  }
}

export const representationData = defineAction(
  app,
  {
    title: 'Establishments and works councils',
    description: 'Every legal entity with its collective agreement binding, its establishments with their locations, and its works councils with their terms and members; the locations of each legal entity. Every member reads it.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const [entities, locations, groups, councils] = await Promise.all([listAll(ctx, 'legalEntities'), listAll(ctx, 'locations'), listAll(ctx, 'establishments'), listAll(ctx, 'worksCouncils')])
    const days = await daysOf(ctx)
    return {
      entities: entities
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((l) => ({
          id: l.id,
          name: l.name,
          country: l.country ?? null,
          collectiveBinding: l.collectiveBinding ?? 'none',
          collectiveAgreement: l.collectiveAgreement ?? null,
          worksCouncil: Boolean(l.worksCouncil),
          locations: locations.filter((x) => x.legalEntity === l.id).map((x) => ({ id: x.id, name: x.name, establishment: x.establishment ?? null })),
          establishments: groups.filter((g) => g.legalEntity === l.id).map((g) => ({ id: g.id, name: g.name, validFrom: g.validFrom ?? null, validTo: g.validTo ?? null })),
          councils: councils
            .filter((c) => c.legalEntity === l.id)
            .map((c) => ({ id: c.id, establishment: c.establishment ?? null, validFrom: c.validFrom, validTo: c.validTo ?? null, members: [...(c.members ?? [])], current: inEffect(c, days.ofLegalEntity(l.id)) })),
        })),
    }
  },
)

export const saveEstablishment = defineAction(
  app,
  {
    title: 'Save establishment',
    description:
      'Creates an establishment (Betrieb) of a legal entity, or changes one when `establishment` is given: name, dates and the locations of the legal entity it groups. A location belongs to one establishment at a time: one that belongs to another establishment in effect is refused; leaving one out takes it out. Returns the establishment.',
    effect: 'write',
    input: {
      establishment: f.ref('establishments', { label: 'Establishment', description: 'Leave out to create one.' }),
      legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }),
      name: f.string({ required: true, maxLength: 200, label: 'Name' }),
      validFrom: f.date({ label: 'From' }),
      validTo: f.date({ label: 'Until' }),
      locations: f.json<string[]>({ required: true, label: 'Locations', description: 'Ids of locations of the legal entity.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    if (!name) throw invalid('An establishment needs a name', ['name: required'])
    checkDates(input.validFrom, input.validTo)
    const current = input.establishment ? await ctx.db.collection('establishments').get(input.establishment) : null
    if (input.establishment && !current) throw notFound('Establishment')
    if (current && current.legalEntity !== input.legalEntity) throw invalid('An establishment stays with its legal entity', ['legalEntity'])
    if (!(await ctx.db.collection('legalEntities').get(input.legalEntity))) throw notFound('Legal entity')
    const wanted = Array.isArray(input.locations) ? [...new Set(input.locations.filter((l): l is string => typeof l === 'string'))] : []
    const [locations, groups] = await Promise.all([listAll(ctx, 'locations', { legalEntity: input.legalEntity }), listAll(ctx, 'establishments', { legalEntity: input.legalEntity })])
    if (wanted.some((id) => !locations.some((l) => l.id === id))) throw invalid('Only locations of this legal entity', ['locations'])
    if (groups.some((g) => g.id !== current?.id && g.name === name && overlap(g, input))) throw conflict('Another establishment of this legal entity has this name')
    const day = (await daysOf(ctx)).ofLegalEntity(input.legalEntity)
    const taken = locations.find((l) => wanted.includes(l.id) && l.establishment && l.establishment !== current?.id && groups.some((g) => g.id === l.establishment && inEffect(g, day)))
    if (taken) throw conflict(`${taken.name} belongs to another establishment; end that one first`)
    const values = { name, legalEntity: input.legalEntity, validFrom: input.validFrom ?? null, validTo: input.validTo ?? null }
    const saved = current ? await ctx.db.collection('establishments').update(current.id, values) : await insertGranted(ctx, 'establishments', values)
    const moves = locations.flatMap((l): { id: string; version: number; establishment: string | null }[] => {
      const inside = wanted.includes(l.id)
      if (inside && l.establishment !== saved.id) return [{ id: l.id, version: l.version, establishment: saved.id }]
      if (!inside && l.establishment === saved.id) return [{ id: l.id, version: l.version, establishment: null }]
      return []
    })
    if (moves.length) await ctx.db.atomic({ operations: moves.map((m) => ({ op: 'update' as const, collection: 'locations' as const, id: m.id, patch: { establishment: m.establishment }, expectedVersion: m.version })) })
    return saved
  },
)

export const deleteEstablishment = defineAction(
  app,
  {
    title: 'Delete establishment',
    description: 'Deletes an establishment no works council names; its locations count with the legal entity’s other locations again. To regroup over time, end it instead (validTo).',
    effect: 'write',
    input: { establishment: f.ref('establishments', { required: true, label: 'Establishment' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const g = await ctx.db.collection('establishments').get(input.establishment)
    if (!g) throw notFound('Establishment')
    if (await ctx.db.collection('worksCouncils').count({ establishment: g.id })) throw conflict(`A works council belongs to ${g.name}; delete or move it first`)
    await ctx.db.collection('establishments').delete(g.id)
    return { removed: g.id }
  },
)

export const saveWorksCouncil = defineAction(
  app,
  {
    title: 'Save works council',
    description:
      'Records a works council (in Poland a rada pracowników) of an establishment, or of the legal entity as one establishment when `establishment` is empty, for its term, or changes one when `worksCouncil` is given. Members are accounts of people employed by the legal entity; one whose employment ends drops out that day. Terms of the same establishment must not overlap. The legal entity’s `worksCouncil` follows the terms in effect.',
    effect: 'write',
    input: {
      worksCouncil: f.ref('worksCouncils', { label: 'Works council', description: 'Leave out to create one.' }),
      legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }),
      establishment: f.ref('establishments', { label: 'Establishment', description: 'Empty: the legal entity as one establishment.' }),
      validFrom: f.date({ required: true, label: 'Term from' }),
      validTo: f.date({ label: 'Term until' }),
      members: f.people({ label: 'Members' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    checkDates(input.validFrom, input.validTo)
    const current = input.worksCouncil ? await ctx.db.collection('worksCouncils').get(input.worksCouncil) : null
    if (input.worksCouncil && !current) throw notFound('Works council')
    if (!(await ctx.db.collection('legalEntities').get(input.legalEntity))) throw notFound('Legal entity')
    const establishment = input.establishment ?? null
    if (establishment) {
      const g = await ctx.db.collection('establishments').get(establishment)
      if (!g || g.legalEntity !== input.legalEntity) throw invalid('That is no establishment of this legal entity', ['establishment'])
    }
    const others = (await listAll(ctx, 'worksCouncils', { legalEntity: input.legalEntity })).filter((c) => c.id !== current?.id && (c.establishment ?? null) === establishment)
    if (others.some((c) => overlap(c, input))) throw conflict('Another works council of this establishment has an overlapping term')
    const members = [...new Set(input.members ?? [])]
    if (members.length > 100) throw invalid('At most 100 members', ['members'])
    const employed = new Set((await listAll(ctx, 'employments', { legalEntity: input.legalEntity })).filter((e) => e.state !== 'left' && e.account).map((e) => e.account as string))
    if (members.some((m) => !employed.has(m))) throw invalid('Members are people employed by this legal entity', ['members: accounts with an employment of the legal entity that has not ended'])
    const values = { legalEntity: input.legalEntity, establishment, validFrom: input.validFrom, validTo: input.validTo ?? null, members }
    const saved = current ? await ctx.db.collection('worksCouncils').update(current.id, values) : await ctx.db.collection('worksCouncils').insert({ ...values, readerApps: await grantedApps(ctx) })
    await refreshCouncils(ctx)
    return saved
  },
)

export const deleteWorksCouncil = defineAction(
  app,
  {
    title: 'Delete works council',
    description: 'Deletes a works council entered by mistake; one whose term ended stays as history. The legal entity’s `worksCouncil` follows the others; with none left it keeps its value.',
    effect: 'write',
    input: { worksCouncil: f.ref('worksCouncils', { required: true, label: 'Works council' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('worksCouncils').get(input.worksCouncil)
    if (!c) throw notFound('Works council')
    await ctx.db.collection('worksCouncils').delete(c.id)
    await refreshCouncils(ctx)
    return { removed: c.id }
  },
)

export type Representation = Rec<'worksCouncils'>
