import { afterEach } from 'vitest'
import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export async function home(by = client): Promise<string> {
  const { company, own } = await by.action<{ own: string; company: string | null }>('enter', {})
  return company ?? own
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
  let before = Number.POSITIVE_INFINITY
  for (;;) {
    const res = await client.triggers.settle()
    if (res.settled) return
    if (res.open >= before) throw new Error(`${res.open} trigger run(s) still open`)
    before = res.open
  }
}

afterEach(settle)

export async function pageBySlug(slug: string) {
  const [page] = await client.collection('pages').list({ where: { slug }, limit: 1 })
  if (!page) throw new Error(`no page ${slug}`)
  return page
}

export async function revisionsOf(pageId: string) {
  return client.collection('revisions').list({ where: { page: pageId }, orderBy: { field: 'number', direction: 'asc' } })
}
