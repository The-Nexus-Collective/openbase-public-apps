import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import type { ScriptedAiAnswer } from '@openbase/app-sdk'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export type Decision =
  | { action: 'insert'; targetPageSlug: string | null; newPageTitle?: string; sectionHeading: string; markdown: string; aliases?: string[] }
  | { action: 'rewrite_section'; targetPageSlug: string; sectionHeading: string; sectionRewrite: string }
  | { action: 'skip_redundant'; targetPageSlug: string; sectionHeading: string; redundantReason: string }
  | { action: 'merge_pages'; targetPageSlug: string; mergeFromSlugs: string[]; mergedBody: string }

export const ingestAnswer = (content: string, decisions: Decision[]): ScriptedAiAnswer => ({ match: `Contribution content:\n${content}`, json: { decisions } })
export const identityAnswer = (title: string, text: string): ScriptedAiAnswer => ({ match: `Title: ${title}\n\nBody:`, text })
export const consolidateAnswer = (title: string, text: string): ScriptedAiAnswer => ({ match: `Page title: ${title}\n`, text })
export const correction = (title: string, text: string) => `Correction to ${title}\n${text}`

export async function script(answers: ScriptedAiAnswer[]): Promise<void> {
  await client.ai.script(answers)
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
