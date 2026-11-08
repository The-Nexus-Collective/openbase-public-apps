import { createTestClient, type TestAgent, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona, agent?: TestAgent) => createTestClient(app, { as: persona, ...(agent ? { agent } : {}) })

export type Cell = { a1: string; text: string; formula: string | null }
export type Read = { name: string; version: number | null; writable: boolean; sheets: { name: string }[]; sheet: string | null; markdown: string; cells?: Cell[][] }
export type Saved = { status: 'saved'; file: string; version: number | null; name?: string }
export type Listed = { spreadsheets: { id: string; name: string; version: number }[] }

let n = 0
/** A spreadsheet with a name no other test uses. */
export async function newSpreadsheet(rows: string, by = client, extra: Record<string, unknown> = {}): Promise<Saved & { name: string }> {
  return by.action<Saved & { name: string }>('createSpreadsheet', { title: `Sheet ${Date.now()}-${++n}`, rows, ...extra })
}

export const texts = (r: Read) => (r.cells ?? []).map((row) => row.map((c) => c.text))
