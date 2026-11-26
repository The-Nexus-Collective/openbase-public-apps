import { createTestClient, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const client = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })

export type Listed = { files: { id: string; name: string; format: string; folder: string | null; size: number; version: number; createdBy: string; updatedAt: string }[] }

let n = 0
/** A file in the person's own files, with a name no other test uses: `Strand.png` becomes `Strand 1712345-1.png`. */
export async function newFile(name: string, by = client): Promise<{ id: string; name: string }> {
  const dot = name.lastIndexOf('.')
  const unique = `${name.slice(0, dot)} ${Date.now()}-${++n}${name.slice(dot)}`
  const saved = await by.files.save(new Blob([new Uint8Array([1, 2, 3, 4])]), { folder: null, name: unique })
  return { id: saved.id, name: saved.name }
}
