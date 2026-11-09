import { createTestClient, type TestAgent, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona, agent?: TestAgent) => createTestClient(app, { as: persona, ...(agent ? { agent } : {}) })

export type Page = { number: number; width: number; height: number; rotation: number }
export type Field = { name: string; type: string; value: unknown; options?: string[]; readOnly: boolean }
export type Read = {
  name: string
  version: number | null
  writable: boolean | null
  pages: Page[]
  title: string | null
  fields: Field[]
  text: { status: string; text?: string }
}
export type Saved = { status: 'saved'; file: string; version: number | null; name?: string }
export type Listed = { pdfs: { id: string; name: string; folder: string | null; place: string | null; size: number; version: number; createdBy: string }[] }

let n = 0
/** A PDF with `pages` pages and a name no other test uses. */
export async function newPdf(pages = 1, by = client, title = `PDF ${Date.now()}-${++n}`): Promise<Saved & { name: string }> {
  const content = Array.from({ length: pages }, (_, i) => `Seite ${i + 1}`).join('\n\n---\n\n')
  return by.action<Saved & { name: string }>('createPdf', { title, content })
}
