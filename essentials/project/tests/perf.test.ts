import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { Board, Stage, Task, TaskDetail, TaskList } from '../shared/project'

const BUDGET_MS = { create: 3000, list: 3000, sorted: 3000, filtered: 3000, board: 3000, mine: 3000, move: 3000, detail: 3000, search: 3000 }
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const SCALE = Number(ENV.PROJECT_SCALE ?? 0)
const ELSEWHERE = Number(ENV.PROJECT_ELSEWHERE ?? 0)
const SMALL = 150
const WRITERS = 16

const employee = () => createTestClient(app, { as: 'employee' })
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

async function repeat(n: number, fn: (i: number) => Promise<unknown>): Promise<number[]> {
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push((await timed(() => fn(i)))[1])
  return out
}

async function fill(total: number, word: string) {
  const e = employee()
  const key = `P${Array.from({ length: 4 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]).join('')}`
  const space = (await e.action('createSpace', { name: `Perf ${key}`, key })) as { id: string }
  const stages = (await e.collection('stages').list({ where: { space: space.id }, orderBy: { field: 'position', direction: 'asc' } })) as unknown as Stage[]
  const creates: number[] = []
  let made = 0
  const writer = async () => {
    while (made < total) {
      const i = made++
      const [, ms] = await timed(() =>
        e.action('createTask', {
          space: space.id,
          title: `Task ${i} ${i % 50 === 0 ? word : ''}`,
          stage: stages[i % stages.length]!.id,
          priority: i % 5,
          ...(i % 3 === 0 ? { assignees: [COLLEAGUE] } : {}),
          ...(i % 4 === 0 ? { due: `2027-0${(i % 9) + 1}-15` } : {}),
        }),
      )
      creates.push(ms)
    }
  }
  await Promise.all(Array.from({ length: total > SMALL ? WRITERS : 1 }, writer))
  return { space, stages, creates }
}

async function measure(label: string, total: number) {
  const e = employee()
  const word = `lighthouse${Math.random().toString(36).slice(2, 8)}`
  const { space, stages, creates } = await fill(total, word)
  const page = (input: Record<string, unknown>) => e.action('listTasks', { space: space.id, limit: 50, ...input }) as Promise<TaskList>
  const first = await page({ group: 'active' })
  expect(first.total).toBe(Math.floor(total / stages.length) * 3 + Math.min(3, Math.max(0, (total % stages.length) - 1)))
  const target = first.tasks[0]!.task as Task
  const measured = {
    create: p95(creates),
    list: p95(await repeat(10, () => page({ group: 'active' }))),
    sorted: p95(await repeat(10, () => page({ group: 'all', orderBy: 'priority' }))),
    filtered: p95(await repeat(10, (i) => page({ group: 'active', assignee: COLLEAGUE, priority: i % 5, dueBy: '2027-06-30' }))),
    board: p95(await repeat(10, () => e.action('board', { space: space.id }) as Promise<Board>)),
    mine: p95(await repeat(10, () => createTestClient(app, { as: 'colleague' }).action('myTasks', {}))),
    move: p95(await repeat(10, (i) => e.action('moveTask', { id: target.id, stage: stages[1 + (i % 3)]!.id }))),
    detail: p95(await repeat(10, () => e.action('taskDetail', { id: target.id }) as Promise<TaskDetail>)),
    search: p95(await repeat(5, () => e.collection('tasks').search({ query: word, limit: 20 }))),
  }
  console.info(`project p95 ms (${label}, ${total} tasks)`, JSON.stringify(Object.fromEntries(Object.entries(measured).map(([k, v]) => [k, Math.round(v)]))))
  return measured
}

describe.skipIf(ENV.OPENBASE_TEST_RUNNER === 'platform')('project performance', () => {
  it('[P1] creating, listing, sorting, filtering, the board, my tasks, moving, a task and search stay within their budgets', { timeout: 300_000 }, async () => {
    const measured = await measure('small', SMALL)
    for (const k of Object.keys(BUDGET_MS) as (keyof typeof BUDGET_MS)[]) expect(measured[k], k).toBeLessThan(BUDGET_MS[k])
  })

  it.skipIf(!SCALE)('[P2] the same paths with a full space, optionally in a full workspace', { timeout: 7_200_000 }, async () => {
    for (let left = ELSEWHERE; left > 0; left -= SCALE) await fill(Math.min(SCALE, left), 'elsewhere')
    const measured = await measure(`scale, ${ELSEWHERE} tasks in other spaces`, SCALE)
    for (const k of Object.keys(BUDGET_MS) as (keyof typeof BUDGET_MS)[]) expect(measured[k], k).toBeLessThan(BUDGET_MS[k])
  })
})
