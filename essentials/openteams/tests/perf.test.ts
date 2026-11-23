import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { Posted, Sidebar } from '../shared/teams'

/**
 * Reference values for the paths a person waits on. Budgets are generous so
 * a slow machine passes; the measured p95 values are logged to compare runs.
 * On the essentials harness (local Postgres, no network) they were about
 * post 13 ms, sidebar 5 ms, a window of 100 messages 5 ms, search 19 ms.
 * On the platform the test files run side by side, so the slowest of ten
 * calls there reached 1.7 s for a post and the sidebar.
 */
const BUDGET_MS = { post: 3000, sidebar: 3000, window: 2000, search: 3000 }
const FILL = 100
const TIMED = 20

const admin = () => createTestClient(app, { as: 'admin' })
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const COLLEAGUE = TEST_PEOPLE.colleague.id

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now()
  const value = await fn()
  return [value, performance.now() - start]
}

describe.skipIf(ENV.OPENBASE_TEST_RUNNER === 'platform')('teams performance', () => {
  it('[P1] posting, the sidebar, a window of the newest messages and search stay within their budgets', { timeout: 300_000 }, async () => {
    const a = admin()
    const c = await a.action<{ id: string }>('createChannel', { name: `perf-${Math.random().toString(36).slice(2, 8)}`, public: true, members: [COLLEAGUE] })
    const word = `leuchtturm${Math.random().toString(36).slice(2, 8)}`
    for (let i = 0; i < FILL; i += 10) {
      await Promise.all(Array.from({ length: 10 }, (_, k) => a.action<Posted>('post', { channel: c.id, text: `Nachricht ${i + k} ${k === 0 ? word : ''}` })))
    }
    const posts: number[] = []
    for (let i = 0; i < TIMED; i++) {
      const [, ms] = await timed(() => a.action<Posted>('post', { channel: c.id, text: `Nachricht ${FILL + i} https://example.com/${i}` }))
      posts.push(ms)
    }
    const sidebars: number[] = []
    for (let i = 0; i < 10; i++) sidebars.push((await timed(() => a.action<Sidebar>('sidebar', {})))[1])
    const windows: number[] = []
    for (let i = 0; i < 10; i++) {
      const [items, ms] = await timed(() => a.collection('messages').list({ where: { channel: c.id, parent: null }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 }))
      expect(items.length).toBe(100)
      windows.push(ms)
    }
    await a.triggers.settle()
    const searches: number[] = []
    for (let i = 0; i < 5; i++) searches.push((await timed(() => a.collection('messages').search({ query: word, limit: 20 })))[1])
    const measured = { post: p95(posts), sidebar: p95(sidebars), window: p95(windows), search: p95(searches) }
    const report = JSON.stringify(Object.fromEntries(Object.entries(measured).map(([k, v]) => [k, Math.round(v)])))
    console.info('teams p95 ms', report)
    for (const key of Object.keys(BUDGET_MS) as (keyof typeof BUDGET_MS)[]) expect(measured[key], key).toBeLessThan(BUDGET_MS[key])
  })
})
