import { describe, expect, it } from 'vitest'
import { scenarioFacts } from '../rules/core'
import { PACKS } from '../rules/registry'
import { expired, keptRows } from '../shared/retention'
import type { Ctx } from '../server/model'
import { forgetPerson, purgeOnce } from '../server/retention'

type Row = Record<string, unknown> & { id: string; version: number; createdAt: string }

/**
 * Payroll data's collections in memory, with the platform's two steps of deleting: `delete` hides a record and can be
 * undone, `purge` erases it for good (refused while a figure still names its close). HR Core as a contract reader.
 */
function fakeCtx(hrCore: Record<string, Record<string, unknown>>, seed: Record<string, Partial<Row>[]>) {
  const store = new Map<string, Map<string, Row & { deleted?: boolean }>>()
  const purged: string[] = []
  let n = 0
  const table = (name: string) => store.get(name) ?? store.set(name, new Map()).get(name)!
  const matches = (r: Record<string, unknown>, where: Record<string, unknown> = {}) => Object.entries(where).every(([k, v]) => (r[k] ?? null) === v)
  const live = (name: string, where?: Record<string, unknown>) => [...table(name).values()].filter((r) => !r.deleted && matches(r, where))
  const collection = (name: string) => ({
    list: async (q: { where?: Record<string, unknown>; limit?: number } = {}) => live(name, q.where).slice(0, q.limit ?? 100),
    window: async (q: { where?: Record<string, unknown>; limit: number; after?: string }) => {
      const all = live(name, q.where)
      const start = q.after ? all.findIndex((r) => r.id === q.after) + 1 : 0
      const items = all.slice(start, start + q.limit)
      return { items, after: items.at(-1)?.id ?? null, hasAfter: start + q.limit < all.length }
    },
    insert: async (data: Record<string, unknown>) => {
      const row = { createdAt: '2026-01-01T00:00:00Z', ...data, id: `${name}-${++n}`, version: 1 }
      table(name).set(row.id, row)
      return row
    },
    update: async (id: string, patch: Record<string, unknown>) => {
      const row = table(name).get(id)!
      Object.assign(row, patch, { version: row.version + 1 })
      return row
    },
    delete: async (id: string) => {
      const row = table(name).get(id)
      if (!row || row.deleted) return false
      row.deleted = true
      return true
    },
    restore: async (id: string) => {
      table(name).get(id)!.deleted = false
    },
    purge: async (id: string) => {
      if (!table(name).get(id)?.deleted) throw new Error('not deleted')
      if (name === 'closes' && live('figures', { close: id }).length) throw new Error('restricted')
      table(name).delete(id)
      purged.push(id)
      return 1
    },
  })
  for (const [name, rows] of Object.entries(seed)) for (const r of rows) table(name).set(r.id!, { version: 1, createdAt: '2016-01-01T00:00:00Z', ...r } as Row)
  const items: (Record<string, unknown> & { ref: string })[] = Object.entries(hrCore).map(([ref, item]) => ({ ...item, ref }))
  const formats = {
    get: async (ref: string) => items.find((i) => i.ref === ref) ?? null,
    list: async (format: string, q: { where?: Record<string, unknown> } = {}) => ({ items: items.filter((i) => i.format === format && matches(i, q.where)), next: null }),
    call: async () => ({ status: 'error' }),
  }
  const ctx = { db: { collection }, formats } as unknown as Ctx
  const ids = (name: string) => [...table(name).keys()].sort()
  return { ctx, ids, purged, row: (name: string, id: string) => table(name).get(id) }
}

const HR_CORE = {
  'le:de': { format: 'legal-entity@1', name: 'Acme GmbH', country: 'DE', timeZone: 'Europe/Berlin' },
  'le:pl': { format: 'legal-entity@1', name: 'Acme sp. z o.o.', country: 'PL', timeZone: 'Europe/Warsaw' },
  'job:old': { format: 'employment@1', employee: 'emp:old', legalEntity: 'le:de', startDate: '2010-01-01', exitDate: '2015-06-30' },
  'job:now': { format: 'employment@1', employee: 'emp:now', legalEntity: 'le:de', startDate: '2020-01-01' },
  'job:held': { format: 'employment@1', employee: 'emp:held', legalEntity: 'le:de', startDate: '2010-01-01', exitDate: '2015-06-30' },
}

/** A month's payroll records of one employment: HR's answers (health data), HR's notes, the figures and their close. */
const month = (employment: string, m: string, close: string) => ({
  answers: [{ id: `ans-${employment}-${m}`, legalEntity: 'le:de', employment, absence: `abs-${m}`, category: 'sick', month: m, values: { accident: 'none' } }],
  reviews: [{ id: `rev-${employment}-${m}`, legalEntity: 'le:de', employment, month: m, note: 'Bonus later' }],
  figures: [{ id: `fig-${employment}-${m}`, legalEntity: 'le:de', employment, close, month: m, forMonth: m, kind: 'regular' }],
})

describe('the nightly retention reaches every collection of an employment (section 13)', () => {
  it('[S105] answers and reviews are kept like the month’s figures: gone after the payroll account’s period, kept before it', () => {
    const facts = (country: 'DE' | 'PL', exit: string | null) => scenarioFacts({ id: 'x', obligations: [], title: '', fn: '', facts: { exit }, input: {}, expect: null }, country)
    const rows = keptRows({
      records: [],
      proposals: [],
      payslips: [],
      figures: [],
      answers: [
        { id: 'answer-2018', month: '2018-03', createdAt: '2018-04-02T09:00:00Z' },
        { id: 'answer-2026', month: '2026-03', createdAt: '2026-04-02T09:00:00Z' },
        // Written before answers kept their month: counted from the month it was given in.
        { id: 'answer-unknown', createdAt: '2018-04-02T09:00:00Z' },
      ],
      reviews: [
        { id: 'review-2018', month: '2018-03' },
        { id: 'review-2026', month: '2026-03' },
      ],
    })
    // Germany: the Lohnkonto's six years after the year (§ 41 EStG), five years before an audit covered it.
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', null), today: '2025-01-02', held: false, rows })).toEqual(['answer-2018', 'answer-unknown', 'review-2018'])
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', null), today: '2024-12-31', held: false, rows })).toEqual([])
    expect(expired({ pack: PACKS.DE!, facts: facts('DE', null), today: '2025-01-02', held: true, rows })).toEqual([])
    // Poland: employee documentation, ten years after the exit year.
    expect(expired({ pack: PACKS.PL!, facts: facts('PL', '2018-06-30'), today: '2029-01-02', held: false, rows: rows.filter((r) => r.id.endsWith('2018')) })).toEqual(['answer-2018', 'review-2018'])
    expect(expired({ pack: PACKS.PL!, facts: facts('PL', '2018-06-30'), today: '2028-12-31', held: false, rows })).toEqual([])
  })

  it('[S106] the night deletes for good what is past: answers, reviews, figures, the close none of whose figures is left and the hold that ended; the rest stays', async () => {
    const old = month('job:old', '2015-03', 'close-2015')
    const now = month('job:now', '2026-11', 'close-now')
    const held = month('job:held', '2015-03', 'close-held')
    const f = fakeCtx(HR_CORE, {
      answers: [...old.answers, ...now.answers, ...held.answers],
      reviews: [...old.reviews, ...now.reviews, ...held.reviews],
      figures: [...old.figures, ...now.figures, ...held.figures],
      records: [{ id: 'bank-old', employment: 'job:old', area: 'bank', validFrom: '2014-01-01' }],
      payslips: [{ id: 'slip-old', employment: 'job:old', month: '2015-03' }],
      closes: [
        { id: 'close-2015', legalEntity: 'le:de', country: 'DE', month: '2015-03' },
        { id: 'close-held', legalEntity: 'le:de', country: 'DE', month: '2015-04' },
        { id: 'close-now', legalEntity: 'le:de', country: 'DE', month: '2026-11' },
      ],
      holds: [
        { id: 'hold-ended', employment: 'job:old', note: 'Audit 2015', until: '2016-01-31' },
        { id: 'hold-running', employment: 'job:held', note: 'Court case', until: null },
      ],
    })
    await purgeOnce(f.ctx)
    // Erased, not hidden: nothing of them can be restored.
    expect(f.purged).toEqual(expect.arrayContaining(['ans-job:old-2015-03', 'rev-job:old-2015-03', 'fig-job:old-2015-03', 'bank-old', 'slip-old', 'close-2015', 'hold-ended']))
    expect(f.ids('answers')).toEqual(['ans-job:held-2015-03', 'ans-job:now-2026-11'])
    expect(f.ids('reviews')).toEqual(['rev-job:held-2015-03', 'rev-job:now-2026-11'])
    expect(f.ids('figures')).toEqual(['fig-job:held-2015-03', 'fig-job:now-2026-11'])
    expect(f.ids('closes')).toEqual(['close-held', 'close-now'])
    expect(f.ids('holds')).toEqual(['hold-running'])
    // What the night kept of the ended employment under the hold, for when HR Core no longer answers.
    expect(f.ids('leavers').map((id) => f.row('leavers', id)?.employment)).toEqual(['job:held'])
  })

  it('[S107] an employment HR Core erased keeps its retention: read from what a night kept, never again whose it was; never-applied proposals go with the person', async () => {
    const hrCore: Record<string, Record<string, unknown>> = {
      ...HR_CORE,
      'job:pl2': { format: 'employment@1', employee: 'emp:pl2', legalEntity: 'le:pl', startDate: '2020-01-01', exitDate: '2025-03-31' },
    }
    const answer = (employment: string, m: string) => ({ id: `ans-${employment}`, legalEntity: 'le:pl', employment, absence: `abs-${employment}`, category: 'sick', month: m, values: { rate: '80' } })
    const f = fakeCtx(hrCore, {
      // HR Core erased job:pl (exit 2015) and job:gone; an earlier night kept what job:pl's retention needs.
      answers: [answer('job:pl', '2015-02'), answer('job:gone', '2015-02'), answer('job:pl2', '2025-02')],
      leavers: [{ id: 'kept-pl', employment: 'job:pl', employee: null, legalEntity: 'le:pl', startDate: '2010-01-01', exitDate: '2015-03-31', erasedOn: '2025-12-31' }],
      proposals: [
        { id: 'prop-open', employment: 'job:pl2', employee: 'emp:pl2', area: 'bank', validFrom: '2025-02-01', state: 'open' },
        { id: 'prop-applied', employment: 'job:pl2', employee: 'emp:pl2', area: 'tax', validFrom: '2025-01-01', state: 'applied' },
      ],
    })
    await purgeOnce(f.ctx)
    // Ten years after 2015 have passed: the answer goes, and what was kept for it with it. Without anything kept the
    // night cannot tell the period, so it keeps the row.
    expect(f.ids('answers')).toEqual(['ans-job:gone', 'ans-job:pl2'])
    expect(f.purged).toEqual(expect.arrayContaining(['ans-job:pl', 'kept-pl']))
    // The night keeps what retention needs of an ended employment while HR Core still has it.
    expect(f.ids('leavers').map((id) => f.row('leavers', id))).toEqual([expect.objectContaining({ employment: 'job:pl2', employee: 'emp:pl2', legalEntity: 'le:pl', exitDate: '2025-03-31' })])

    delete hrCore['job:pl2']
    await forgetPerson(f.ctx, 'emp:pl2')
    // The open proposal is no payroll record; the applied one is, and stays its period like the answer.
    expect(f.ids('proposals')).toEqual(['prop-applied'])
    expect(f.ids('answers')).toEqual(['ans-job:gone', 'ans-job:pl2'])
    const [kept] = f.ids('leavers').map((id) => f.row('leavers', id))
    expect(kept).toMatchObject({ employment: 'job:pl2', employee: null, legalEntity: 'le:pl', exitDate: '2025-03-31' })
    expect(kept?.erasedOn).toBeTruthy()
    // After `reduced` HR Core lists the employment again with its person: the kept row still names no one.
    hrCore['job:pl2'] = { format: 'employment@1', employee: 'emp:pl2', legalEntity: 'le:pl', startDate: '2020-01-01', exitDate: '2025-03-31' }
    await purgeOnce(f.ctx)
    expect(f.ids('leavers').map((id) => f.row('leavers', id)?.employee)).toEqual([null])
  })
})
