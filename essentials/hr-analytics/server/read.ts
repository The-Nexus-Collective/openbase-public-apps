import type { ActionContext } from '@openbase/app-sdk/server'
import type app from '../openbase.app'
import { sharesOf, type Dataset, type Employment, type OrgEntry, type PayEntry, type Person, type Unit, type WorkEntry } from '../shared/analytics'
import type { Birthday } from '../shared/birthdays'
import type { FigureRecord } from '../shared/gender'
import type { OpenbaseContracts } from '../openbase.contracts'

export type Ctx = ActionContext<(typeof app)['collections']>

type Item<K extends keyof OpenbaseContracts> = OpenbaseContracts[K]['record'] & { masked?: string[]; removed?: true }
type Page<K extends keyof OpenbaseContracts> = { items: Item<K>[]; cursor: string; more: boolean }
// The contracts are HR Core's, not built into the SDK, so the feed is typed from openbase.contracts.d.ts.
type Feed = <K extends keyof OpenbaseContracts>(format: K, options?: { cursor?: string; limit?: number }) => Promise<Page<K>>

/** Guards one call against a feed that never ends: 500 pages of 200 are 100 000 records. */
const MAX_PAGES = 500

/**
 * Every record of a contract the person may read at its holder, as it is
 * now. The change feed from the start reads everything without the depth
 * limit of `list`; records removed since drop out.
 */
async function readAll<K extends keyof OpenbaseContracts>(ctx: Ctx, format: K): Promise<Item<K>[]> {
  const feed = ctx.formats.changes as unknown as Feed
  const out = new Map<string, Item<K>>()
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await feed(format, { ...(cursor ? { cursor } : {}), limit: 200 })
    for (const item of page.items) {
      if (item.removed) out.delete(item.ref)
      else out.set(item.ref, item)
    }
    cursor = page.cursor
    if (!page.more) break
  }
  return [...out.values()]
}

const nameOf = (p: Item<'employee@1'>) => p.displayName?.trim() || `${p.firstName} ${p.lastName}`.trim()

/** What HR Core lets this person read, shaped for the sums. */
export async function readDataset(ctx: Ctx): Promise<Dataset> {
  const [people, employments, org, work, pay, teams, locations, entities] = await Promise.all([
    readAll(ctx, 'employee@1'),
    readAll(ctx, 'employment@1'),
    readAll(ctx, 'org-assignment@1'),
    readAll(ctx, 'working-time@1'),
    // Only the person themself, HR with the pay right and the managers their legal entity allows read base pay; anyone else gets no records, and so no pay figures.
    readAll(ctx, 'compensation@1'),
    readAll(ctx, 'team@1'),
    readAll(ctx, 'location@1'),
    readAll(ctx, 'legal-entity@1'),
  ])
  return {
    people: people.map((p): Person => ({ ref: p.ref, name: nameOf(p), account: p.account ?? null })),
    employments: employments.map(
      (e): Employment => ({
        ref: e.ref,
        employee: e.employee,
        legalEntity: e.legalEntity,
        relationship: e.relationship,
        startDate: e.startDate,
        seniorityDate: e.seniorityDate,
        exitDate: e.exitDate,
        exitType: e.exitType,
        exitTypeHidden: Boolean(e.masked?.includes('exitType')),
        team: e.team,
        manager: e.manager,
        location: e.location,
        jobTitle: e.jobTitle,
        costCenter: e.costCenter,
        workMode: e.workMode,
      }),
    ),
    org: org.map(
      (o): OrgEntry => ({
        employment: o.employment,
        validFrom: o.validFrom,
        validTo: o.validTo,
        team: o.team,
        manager: o.manager,
        location: o.location,
        jobTitle: o.jobTitle,
        costCenter: o.costCenter,
        workMode: o.workMode,
        costShares: sharesOf(o.costShares),
      }),
    ),
    work: work.map((w): WorkEntry => ({ employment: w.employment, validFrom: w.validFrom, validTo: w.validTo, fte: w.fte, weeklyHours: w.weeklyHours })),
    pay: pay.filter((p) => p.amount && !p.masked?.includes('amount')).map((p): PayEntry => ({ employment: p.employment, validFrom: p.validFrom, validTo: p.validTo, amount: { amount: p.amount.amount, currency: p.amount.currency }, interval: p.interval, paymentsPerYear: p.paymentsPerYear, reason: p.reason })),
    teams: teams.map((t): Unit => ({ ref: t.ref, name: t.name, parent: t.parent })),
    locations: locations.map((l): Unit => ({ ref: l.ref, name: l.name })),
    legalEntities: entities.map((l): Unit => ({ ref: l.ref, name: l.name })),
  }
}

/** The birthdays HR Core shares: day and month of the people who agreed, every one the reader may read there. */
export async function readBirthdays(ctx: Ctx): Promise<Birthday[]> {
  return (await readAll(ctx, 'birthday@1')).map((b) => ({ person: b.person, monthDay: b.monthDay }))
}

/** HR Core's counts by gender the reader may read, with the names of the teams, locations and legal entities they are about. */
export async function readGenderFigures(ctx: Ctx): Promise<{ records: FigureRecord[]; names: Map<string, string> }> {
  const [figures, teams, locations, entities] = await Promise.all([readAll(ctx, 'gender-figures@1'), readAll(ctx, 'team@1'), readAll(ctx, 'location@1'), readAll(ctx, 'legal-entity@1')])
  const names = new Map<string, string>([...teams, ...locations, ...entities].map((u) => [u.ref, u.name]))
  const records = figures.map((r): FigureRecord => ({
    measure: r.measure,
    dimension: r.dimension,
    group: r.group,
    team: r.team,
    location: r.location,
    legalEntity: r.legalEntity,
    relationship: r.relationship,
    day: r.day,
    minimum: r.minimum,
    headcount: r.headcount,
    female: r.female,
    male: r.male,
    diverse: r.diverse,
    notStated: r.notStated,
    currency: r.currency,
    paidFemale: r.paidFemale,
    paidMale: r.paidMale,
    meanFemale: r.meanFemale,
    medianFemale: r.medianFemale,
    meanMale: r.meanMale,
    medianMale: r.medianMale,
    meanGap: r.meanGap,
    medianGap: r.medianGap,
  }))
  return { records, names }
}
