import { useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { readLocalFile } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { PART_LIMITS, zipParts } from '../shared/zip-parts'
import { useCall } from './call'

export type ImportProgress = { id: string | null; place?: string | null; phase: 'uploading' | 'planning' | 'creating' | 'filling' | 'done' | 'failed' | 'discarded'; total: number; made: number; filled: number; error: string | null; resumable: boolean; skipped?: string[]; uploaded?: number; parts?: number }
type ImportState = ImportProgress & { id: string }

const LOCAL_BYTES = 1024 * 1024 * 1024
const POLL_MS = 3_000
const RETRY_WAITS_MS = [2_000, 5_000, 15_000, 30_000]
const ACCEPTED = ['.zip', '.md', '.txt', '.html', '.htm', '.docx', '.csv', '.tsv', '.xlsx', '.ods', '.enex', '.epub', '.opml']

export async function asArchive(name: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (/\.zip$/i.test(name)) return bytes
  const { zipSync } = await import('fflate')
  return zipSync({ [name.replace(/[\\/]/g, '_')]: bytes })
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

export async function withRetries<T>(call: () => Promise<T>, waits = RETRY_WAITS_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await call()
    } catch {
      await pause(wait)
    }
  }
  return call()
}

export function useNotionImport() {
  const client = useClient(app)
  const startImport = useCall<ImportState>('startImport')
  const resumeImport = useCall<ImportState>('resumeImport')
  const discardImport = useCall<ImportState>('discardImport')
  const [progress, setProgress] = useState<ImportProgress | null>(null)

  const importStatus = async (id: string): Promise<ImportState> => {
    const r = await client.collection('imports').get(id)
    if (!r) throw new Error('The import is gone')
    return { id, place: r.parent ?? null, phase: r.phase, total: r.total ?? 0, made: r.made ?? 0, filled: r.filled ?? 0, error: r.error ?? null, resumable: r.phase === 'failed' && !!r.failedIn, skipped: r.skipped ?? [] }
  }

  const start = async (into: { parent: string } | { asSpace: true }): Promise<ImportProgress | null> => {
    const local = await readLocalFile({ accept: ACCEPTED, maxBytes: LOCAL_BYTES })
    if (!local) return null
    setProgress({ id: null, phase: 'uploading', total: 0, made: 0, filled: 0, error: null, resumable: false })
    return steps(async () => {
      const packed = await asArchive(local.name, local.bytes)
      const split = packed.byteLength > PART_LIMITS.partBytes ? zipParts(packed, PART_LIMITS) : null
      const [first, ...rest] = split?.parts.length ? split.parts : [packed]
      const uploading = (uploaded: number) => setProgress({ id: null, phase: 'uploading', total: 0, made: 0, filled: 0, error: null, resumable: false, uploaded, parts: rest.length + 1 })
      const name = /\.zip$/i.test(local.name) ? local.name : `${local.name}.zip`
      const upload = (bytes: Uint8Array, collection: 'imports' | 'importItems', n: number) => {
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)
        return client.files.upload(new Blob([copy.buffer], { type: 'application/zip' }), { collection, field: 'archive', name: n ? name.replace(/\.zip$/i, `.part${n + 1}.zip`) : name })
      }
      uploading(0)
      const archive = await upload(first!, 'imports', 0)
      const parts = []
      for (const [i, bytes] of rest.entries()) {
        uploading(i + 1)
        parts.push((await upload(bytes, 'importItems', i + 1)).id)
      }
      return startImport.run({ ...into, archive: archive.id, ...(split ? { parts, left: split.left } : {}) })
    })
  }

  const startConfluence = (account: string, space: string) => {
    setProgress({ id: null, phase: 'planning', total: 0, made: 0, filled: 0, error: null, resumable: false })
    return steps(() => startImport.run({ asSpace: true, confluence: { account, space } }))
  }

  const steps = async (first: () => Promise<ImportState>): Promise<ImportProgress> => {
    let last: ImportState | null = null
    try {
      let state = await first()
      last = state
      setProgress(state)
      while (state.phase === 'planning' || state.phase === 'creating' || state.phase === 'filling') {
        await pause(POLL_MS)
        const id = state.id
        state = await withRetries(() => importStatus(id))
        last = state
        setProgress(state)
      }
      return state
    } catch (err) {
      const failed: ImportProgress = { ...(last ?? { id: null, total: 0, made: 0, filled: 0, skipped: [] }), phase: 'failed', error: err instanceof Error ? err.message : String(err), resumable: last !== null }
      setProgress(failed)
      return failed
    }
  }

  const resume = (id: string) =>
    steps(async () => {
      const state = await importStatus(id)
      return state.phase === 'failed' && state.resumable ? resumeImport.run({ import: id }) : state
    })
  const discard = async (id: string) => {
    const state = await discardImport.run({ import: id })
    setProgress(null)
    return state
  }

  return { start, startConfluence, resume, discard, progress, clear: () => setProgress(null) }
}
