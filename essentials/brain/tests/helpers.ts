import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import type { ScriptedAiAnswer } from '@openbase/app-sdk'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** Opening lines of the system prompts, so a scripted answer reaches the call it is meant for. */
export const PROMPT = {
  ingest: 'You maintain a tenant-internal wiki',
  identity: 'You are writing the identity card',
  consolidate: 'You consolidate ONE wiki page',
  digest: 'You distill ONE source document',
} as const

export type Decision =
  | { action: 'insert'; targetPageSlug: string | null; newPageTitle?: string; sectionHeading: string; markdown: string; aliases?: string[] }
  | { action: 'rewrite_section'; targetPageSlug: string; sectionHeading: string; sectionRewrite: string }
  | { action: 'skip_redundant'; targetPageSlug: string; sectionHeading: string; redundantReason: string }
  | { action: 'merge_pages'; targetPageSlug: string; mergeFromSlugs: string[]; mergedBody: string }

export const ingestAnswer = (decisions: Decision[]): ScriptedAiAnswer => ({ match: PROMPT.ingest, json: { decisions } })
export const identityAnswer = (text: string): ScriptedAiAnswer => ({ match: PROMPT.identity, text })

/** Starts a test with only these answers waiting. */
export async function script(answers: ScriptedAiAnswer[]): Promise<void> {
  await client.ai.script(answers, { reset: true })
}

export type Contributed = { id: string; created: boolean }

export async function contribute(input: { kind?: string; ref?: string; title?: string; content: string; explicit?: boolean; private?: boolean }, by = client): Promise<Contributed> {
  return by.action<Contributed>('contribute', {
    source: { kind: input.kind ?? 'manual_summary', ...(input.ref ? { ref: input.ref } : {}) },
    ...(input.title ? { title: input.title } : {}),
    content: input.content,
    ...(input.explicit !== undefined ? { explicit: input.explicit } : {}),
    ...(input.private ? { private: true } : {}),
  })
}

/** Runs the ingest of everything handed in so far. */
export async function settle(): Promise<void> {
  const res = await client.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

export async function pageBySlug(slug: string) {
  const [page] = await client.collection('topics').list({ where: { slug }, limit: 1 })
  if (!page) throw new Error(`no page ${slug}`)
  return page
}

export async function revisionsOf(pageId: string) {
  return client.collection('history').list({ where: { topic: pageId }, orderBy: { field: 'number', direction: 'asc' } })
}

/** Long enough that the capture gate keeps it without `explicit`. */
export const fact = (text: string) => `${text} This was confirmed in the weekly operations round and applies until further notice.`
