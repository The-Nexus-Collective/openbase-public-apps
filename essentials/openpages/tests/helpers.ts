import { afterEach, beforeAll } from 'vitest'
import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

const homes = new WeakMap<object, Promise<string>>()

export function home(by = client): Promise<string> {
  let place = homes.get(by)
  if (!place) {
    place = by.action<{ own: string; company: string | null }>('enter', {}).then(({ company, own }) => company ?? own)
    homes.set(by, place)
  }
  return place
}

export async function newPage(title: string, body?: string, opts: { by?: ReturnType<typeof as>; parent?: string } = {}) {
  const by = opts.by ?? client
  const made = await by.action<{ id: string }>('createPage', { parent: opts.parent ?? (await home(by)), title })
  if (body) await by.action('editPage', { id: made.id, body })
  const page = await by.collection('pages').get(made.id)
  if (!page) throw new Error(`no page ${title}`)
  return page
}

/** Runs every trigger set off so far. */
export async function settle(): Promise<void> {
  await client.triggers.settle()
}

/** Settles triggers until the import is no longer under way: each of its steps queues the next. */
export async function settleImport(by: typeof client, id: string): Promise<void> {
  for (let round = 0; round < 12; round++) {
    await settle()
    const phase = (await by.collection('imports').get(id))?.phase
    if (phase !== 'planning' && phase !== 'creating' && phase !== 'filling') return
  }
}

afterEach(settle)

/** Records one test sets up for itself, made before it runs with their triggers settled. */
export function prepared<T extends object>(make: () => Promise<T>): T {
  const at = {} as T
  beforeAll(async () => {
    Object.assign(at, await make())
    await settle()
  })
  return at
}

export async function pageBySlug(slug: string) {
  const [page] = await client.collection('pages').list({ where: { slug }, limit: 1 })
  if (!page) throw new Error(`no page ${slug}`)
  return page
}

export async function revisionsOf(pageId: string) {
  return client.collection('revisions').list({ where: { page: pageId }, orderBy: { field: 'number', direction: 'asc' } })
}
