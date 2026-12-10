import { useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { readLocalFile } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { PART_LIMITS, zipParts } from '../shared/zip-parts'
import { useCall } from './call'

export type ImportProgress = { id: string | null; phase: 'uploading' | 'planning' | 'creating' | 'filling' | 'done' | 'failed' | 'discarded'; total: number; made: number; filled: number; error: string | null; resumable: boolean; skipped?: string[] }
type ImportState = ImportProgress & { id: string }

const LOCAL_BYTES = 512 * 1024 * 1024
const STEPS_MAX = 400
const ACCEPTED = ['.zip', '.md', '.txt', '.html', '.htm', '.docx', '.csv', '.tsv', '.xlsx', '.ods', '.enex', '.epub', '.opml']

export async function asArchive(name: string, bytes: Uint8Array): Promise<Uint8Array> {
  if (/\.zip$/i.test(name)) return bytes
  const { zipSync } = await import('fflate')
  return zipSync({ [name.replace(/[\\/]/g, '_')]: bytes })
}

export function useNotionImport() {
  const client = useClient(app)
  const startImport = useCall<ImportState>('startImport')
  const runImport = useCall<ImportState>('runImport')
  const resumeImport = useCall<ImportState>('resumeImport')
  const discardImport = useCall<ImportState>('discardImport')
  const [progress, setProgress] = useState<ImportProgress | null>(null)

  const start = async (parent: string): Promise<ImportProgress | null> => {
    const local = await readLocalFile({ accept: ACCEPTED, maxBytes: LOCAL_BYTES })
    if (!local) return null
    setProgress({ id: null, phase: 'uploading', total: 0, made: 0, filled: 0, error: null, resumable: false })
    return steps(async () => {
      const packed = await asArchive(local.name, local.bytes)
      const split = packed.byteLength > PART_LIMITS.partBytes ? zipParts(packed, PART_LIMITS) : null
      const [first, ...rest] = split?.parts.length ? split.parts : [packed]
      const name = /\.zip$/i.test(local.name) ? local.name : `${local.name}.zip`
      const upload = (bytes: Uint8Array, collection: 'imports' | 'importItems', n: number) => {
        const copy = new Uint8Array(bytes.byteLength)
        copy.set(bytes)
        return client.files.upload(new Blob([copy.buffer], { type: 'application/zip' }), { collection, field: 'archive', name: n ? name.replace(/\.zip$/i, `.part${n + 1}.zip`) : name })
      }
      const archive = await upload(first!, 'imports', 0)
      const parts = []
      for (const [i, bytes] of rest.entries()) parts.push((await upload(bytes, 'importItems', i + 1)).id)
      return startImport.run({ parent, archive: archive.id, ...(split ? { parts, left: split.left } : {}) })
    })
  }

  const steps = async (first: () => Promise<ImportState>): Promise<ImportProgress> => {
    try {
      let state = await first()
      setProgress(state)
      for (let step = 0; step < STEPS_MAX && (state.phase === 'planning' || state.phase === 'creating' || state.phase === 'filling'); step++) {
        state = await runImport.run({ import: state.id })
        setProgress(state)
      }
      return state
    } catch (err) {
      const failed: ImportProgress = { id: progress?.id ?? null, phase: 'failed', total: 0, made: 0, filled: 0, error: err instanceof Error ? err.message : String(err), resumable: false }
      setProgress(failed)
      return failed
    }
  }

  const resume = (id: string) => steps(() => resumeImport.run({ import: id }))
  const discard = async (id: string) => {
    const state = await discardImport.run({ import: id })
    setProgress(null)
    return state
  }

  return { start, resume, discard, progress, clear: () => setProgress(null) }
}
