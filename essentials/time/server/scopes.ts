import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { legalEntities } from '../shared/hr'
import { invalid, reader, requireTimeAdmin, type Ctx } from './model'

const STAMPED = ['entries', 'days', 'weeks', 'months'] as const
const PAGE = 500
const MAX_PAGES = 40

export const saveHrScope = defineAction(
  app,
  {
    title: 'Make someone HR for legal entities',
    description:
      'HR Time admins name someone HR for some legal entities only (§17): they read and correct the time, workdays, weeks, months and accounts of the people of those legal entities, as HR Time admins do for everyone. An empty list ends it.',
    effect: 'write',
    input: { person: f.person({ required: true, label: 'Person' }), legalEntities: f.json({ required: true, label: 'Legal entities', description: 'legal-entity@1 refs.' }) },
    output: { legalEntities: f.number({ required: true }) },
  },
  async (input, ctx) => {
    await requireTimeAdmin(ctx)
    const wanted = Array.isArray(input.legalEntities) ? (input.legalEntities as unknown[]).filter((x): x is string => typeof x === 'string') : null
    if (!wanted) throw invalid('Name the legal entities', ['legalEntities: a list of legal-entity@1 refs'])
    const known = new Set((await legalEntities(reader(ctx))).map((e) => e.ref))
    const unknown = wanted.filter((w) => !known.has(w))
    if (unknown.length) throw invalid('Not legal entities HR Core shares with you', unknown.map((u) => `legalEntities: ${u}`))
    const rows = ctx.db.collection('hrScopes')
    const [had] = await rows.list({ where: { person: input.person }, limit: 1 })
    // An ended scope stays as a row without legal entities, so its history shows who was HR where.
    if (had) await rows.update(had.id, { legalEntities: wanted }, { expectedVersion: had.version })
    else if (wanted.length) await rows.insert({ person: input.person, legalEntities: wanted })
    return { legalEntities: wanted.length }
  },
)

/** Stamps who is HR for each record's legal entity again, after a scope changed (§17). Account bookings are a journal and keep their stamp. */
async function restamp(ctx: Ctx): Promise<void> {
  const scopes = await ctx.db.collection('hrScopes').list({ limit: 500 })
  const teamOf = (le: string | null | undefined) => (le ? scopes.filter((s) => Array.isArray(s.legalEntities) && (s.legalEntities as string[]).includes(le)).map((s) => s.person).sort() : [])
  for (const name of STAMPED) {
    const rows = ctx.db.collection(name)
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = (await rows.list({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: PAGE, offset: page * PAGE })) as unknown as { id: string; version: number; legalEntity?: string | null; hrTeam?: string[] | null }[]
      for (const r of batch) {
        const team = teamOf(r.legalEntity)
        if (JSON.stringify([...(r.hrTeam ?? [])].sort()) !== JSON.stringify(team)) await (rows as unknown as { update(id: string, patch: unknown, o: unknown): Promise<unknown> }).update(r.id, { hrTeam: team }, { expectedVersion: r.version })
      }
      if (batch.length < PAGE) break
    }
  }
}

export const scopeCreated = defineTrigger(app, { on: { collection: 'hrScopes', event: 'created' }, as: 'app', description: 'Lets someone made HR for legal entities read their records (§17).' }, async (_e, ctx) => restamp(ctx))
export const scopeUpdated = defineTrigger(app, { on: { collection: 'hrScopes', event: 'updated' }, as: 'app', description: 'Applies a changed HR scope to the records (§17).' }, async (_e, ctx) => restamp(ctx))
