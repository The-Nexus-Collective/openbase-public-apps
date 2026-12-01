import { createTestClient, TEST_APPS, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment: kinds and titles carry a run-unique suffix. */
export const admin = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
/** Another app of the workspace, calling as itself (approval@1 request and withdraw). */
export const caller = createTestClient(app, { app: 'caller' })
export const people = TEST_PEOPLE
export const CALLER = TEST_APPS.caller

let n = 0
const run = Date.now().toString(36)
export const unique = (word: string) => `${word}-${run}${++n}`

export async function settle(): Promise<void> {
  const res = await admin.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

export type Asked = { id: string; state: string; approvers: string[] }
export type Decided = { id: string; state: string; step: number; approvers: string[] }

export async function ask(input: Record<string, unknown>): Promise<Asked> {
  const made = await caller.action<Asked>('request', { subject: people.employee.id, requestedBy: people.employee.id, title: unique('Request'), ...input })
  await settle()
  return made
}

let allowed = false
/** Lets the test app ask, once per run. */
export async function allowCaller(): Promise<void> {
  if (allowed) return
  await admin.action('allowApp', { app: CALLER.id, allowed: true })
  allowed = true
}

/** A policy for the test app and a fresh kind; answers the kind. */
export async function policy(steps: unknown[], extra: Record<string, unknown> = {}): Promise<string> {
  const kind = unique('kind')
  await admin.action('savePolicy', { callerApp: CALLER.id, kind, name: unique('Policy'), steps, ...extra })
  return kind
}

export const person = (persona: TestPersona) => ({ type: 'person', person: people[persona].id })

export async function trailOf(id: string): Promise<{ id: string; what: string; step: number; by: string | null; people: string[]; forPerson: string | null }[]> {
  return (await admin.collection('trail').list({ where: { request: id }, orderBy: { field: 'stamp', direction: 'asc' }, limit: 200 })) as never
}

export async function told(persona: TestPersona, id: string): Promise<string[]> {
  const list = await as(persona).notifications.list({ limit: 100 })
  return list.items.filter((x) => x.record.id === id).map((x) => x.title)
}
