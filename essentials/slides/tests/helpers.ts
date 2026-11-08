import { createTestClient, type TestAgent, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona, agent?: TestAgent) => createTestClient(app, { as: persona, ...(agent ? { agent } : {}) })

export type Slide = { number: number; title: string | null; texts: { shape: string; text: string }[]; notes: string }
export type Read = { name: string; version: number | null; writable: boolean; total: number; slides: Slide[]; markdown: string }
export type Saved = { status: 'saved'; file: string; version: number | null; name?: string }
export type Listed = { presentations: { id: string; name: string; version: number }[] }

let n = 0
/** A presentation with a name no other test uses. */
export async function newPresentation(outline: string, by = client, title = `Deck ${Date.now()}-${++n}`): Promise<Saved & { name: string }> {
  return by.action<Saved & { name: string }>('createPresentation', { title, outline })
}

export const textOf = (s: Slide | undefined) => (s?.texts ?? []).map((t) => t.text)
