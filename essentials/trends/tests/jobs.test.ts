import type { HttpClient, HttpRequest } from '@openbase/app-sdk/server'
import { describe, expect, it } from 'vitest'
import { MAX_POLLS, pollJobs, readPage } from '../server/jobs'
import { APIFY_ORIGIN as APIFY, type Ctx, type Job, type Run } from '../server/util'
import { monthOf } from '../shared/trends'

type Row = Record<string, unknown> & { id: string }
type Where = Record<string, unknown>

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([field, cond]) => {
    if (cond && typeof cond === 'object' && 'in' in cond) return (cond as { in: unknown[] }).in.includes(row[field])
    return row[field] === cond
  })
}

function store(seed: Record<string, Row[]>, answers: Record<string, unknown>) {
  const tables = new Map(Object.entries(seed).map(([k, rows]) => [k, new Map(rows.map((r) => [r.id, r]))]))
  const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!
  const update = (name: string, id: string, patch: Record<string, unknown>) => {
    const row = { ...table(name).get(id)!, ...patch } as Row
    table(name).set(id, row)
    return row
  }
  const collection = (name: string) => ({
    list: async (q: { where?: Where; limit?: number } = {}) => [...table(name).values()].filter((r) => matches(r, q.where)).slice(0, q.limit ?? 50),
    update: async (id: string, patch: Record<string, unknown>) => update(name, id, patch),
  })
  const atomic = async (input: { operations: Array<{ collection: string; id: string; patch: Record<string, unknown> }> }) => {
    for (const op of input.operations) update(op.collection, op.id, op.patch)
    return { results: [] }
  }
  const asked: string[] = []
  const http = {
    fetch: async (req: HttpRequest) => {
      const at = `${req.method} ${req.url}`
      asked.push(at)
      const key = Object.keys(answers).find((k) => at.startsWith(k))
      if (!key) throw new Error(`no answer for ${at}`)
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(answers[key]) }
    },
  } as unknown as HttpClient
  const ctx = { db: { collection, atomic }, http } as unknown as Ctx
  return { ctx, asked, row: (name: string, id: string) => table(name).get(id)! }
}

const access = { key: 'test-apify-token', monthlyUsd: 500, dailyUnits: null }
const run = { id: 'r1' } as Run
const hourAgo = new Date(Date.now() - 3_600_000).toISOString()
const later = new Date(Date.now() + 600_000).toISOString()
const job = (id: string, platform: string, extra: Record<string, unknown>): Row => ({ id, run: 'r1', key: `r1:${platform}:hashtags`, platform, kind: 'hashtags', actor: 'a', state: 'running', providerRunId: id, ...extra })
const charge = (platform: string): Row => ({ id: `c-${platform}`, key: `apify:r1:${platform}:hashtags`, provider: 'apify', period: monthOf(new Date()), amount: 0.5, state: 'reserved', version: 1 })
const apifyRun = (id: string, status: string, usage?: number) => ({ data: { id, status, defaultDatasetId: `ds-${id}`, ...(usage === undefined ? {} : { usageTotalUsd: usage }) } })

describe('fixes to the run', () => {
  it('[S26] reads an Apify run that finished while its timer was lost, and aborts only one still going past its time', async () => {
    const { ctx, asked, row } = store(
      {
        jobs: [
          job('late-ig', 'instagram', { polls: MAX_POLLS, deadline: hourAgo }),
          job('late-tt', 'tiktok', { polls: 3, deadline: hourAgo }),
          job('slow-yt', 'youtube', { polls: MAX_POLLS, deadline: later }),
          job('fresh-x', 'x', { polls: 2, deadline: later }),
        ],
        charges: [charge('instagram'), charge('tiktok'), charge('youtube'), charge('x')],
        budgets: [{ id: 'b', provider: 'apify', period: monthOf(new Date()), used: 2, version: 1 }],
      },
      {
        [`GET ${APIFY}/v2/actor-runs/late-ig`]: apifyRun('late-ig', 'SUCCEEDED', 0.12),
        [`GET ${APIFY}/v2/actor-runs/late-tt`]: apifyRun('late-tt', 'RUNNING'),
        [`POST ${APIFY}/v2/actor-runs/late-tt/abort`]: apifyRun('late-tt', 'ABORTED', 0.2),
        [`GET ${APIFY}/v2/actor-runs/slow-yt`]: apifyRun('slow-yt', 'RUNNING'),
        [`POST ${APIFY}/v2/actor-runs/slow-yt/abort`]: apifyRun('slow-yt', 'ABORTING'),
        [`GET ${APIFY}/v2/actor-runs/fresh-x`]: apifyRun('fresh-x', 'RUNNING'),
      },
    )
    expect(await pollJobs(ctx, run, access, ['hashtags'])).toBe(2)
    expect(['late-ig', 'late-tt', 'slow-yt', 'fresh-x'].map((id) => [id, row('jobs', id).state, row('jobs', id).polls, row('jobs', id).costUsd ?? null])).toEqual([
      ['late-ig', 'finished', MAX_POLLS + 1, 0.12],
      ['late-tt', 'failed', 4, 0.2],
      ['slow-yt', 'aborting', MAX_POLLS + 1, null],
      ['fresh-x', 'running', 3, null],
    ])
    expect(asked.filter((a) => a.startsWith('POST'))).toEqual([`POST ${APIFY}/v2/actor-runs/late-tt/abort`, `POST ${APIFY}/v2/actor-runs/slow-yt/abort`])
    expect(['instagram', 'tiktok', 'youtube', 'x'].map((p) => [row('charges', `c-${p}`).state, row('charges', `c-${p}`).actual ?? null])).toEqual([
      ['settled', 0.12],
      ['settled', 0.2],
      ['reserved', null],
      ['reserved', null],
    ])
    expect(row('budgets', 'b').used).toBeCloseTo(2 - 0.5 + 0.12 - 0.5 + 0.2)
  })
})

describe('Apify', () => {
  it('[S6] reads the items of a finished actor run page by page until a page is short', async () => {
    const items = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ shortCode: `R${from + i}` }))
    const finished = job('paged', 'instagram', { state: 'finished', datasetId: 'ds-paged', offset: 0, pageSize: 2, skipped: 0, actor: 'apify~instagram-hashtag-scraper' })
    const { ctx, asked, row } = store({ jobs: [finished] }, {
      [`GET ${APIFY}/v2/datasets/ds-paged/items?format=json&skipHidden=true&offset=0&limit=2`]: items(0, 2),
      [`GET ${APIFY}/v2/datasets/ds-paged/items?format=json&skipHidden=true&offset=2&limit=2`]: items(2, 1),
    })
    const read: unknown[] = []
    const onItems = async (page: unknown[]) => void read.push(...page)
    expect(await readPage(ctx, row('jobs', 'paged') as Job, access.key, onItems)).toBe(false)
    expect(row('jobs', 'paged')).toMatchObject({ offset: 2, state: 'finished' })
    expect(await readPage(ctx, row('jobs', 'paged') as Job, access.key, onItems)).toBe(true)
    expect(row('jobs', 'paged')).toMatchObject({ offset: 3, state: 'read' })
    expect(read).toEqual(items(0, 3))
    expect(asked).toHaveLength(2)
  })
})
