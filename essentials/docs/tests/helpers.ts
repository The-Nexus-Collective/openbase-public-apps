import { createTestClient, type TestAgent, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona, agent?: TestAgent) => createTestClient(app, { as: persona, ...(agent ? { agent } : {}) })

export type Paragraph = { index: number; text: string; style: string | null; heading: number | null; list: string | null }
export type Read = { name: string; version: number | null; writable: boolean; total: number; paragraphs: Paragraph[] }
export type Saved = { status: 'saved'; file: string; version: number | null; name?: string }
export type Listed = { documents: { id: string; name: string; version: number }[] }

let n = 0
/** A document with a name no other test uses. */
export async function newDocument(content: string, by = client, title = `Doc ${Date.now()}-${++n}`): Promise<Saved & { name: string }> {
  return by.action<Saved & { name: string }>('createDocument', { title, content })
}

export const texts = (r: Read) => r.paragraphs.map((p) => p.text)
