import { useState } from 'react'
import { zipSync } from 'fflate'
import { useAction, useClient } from '@openbase/app-sdk/react'
import { readLocalFile } from '@openbase/app-sdk/ui'
import app from '../openbase.app'

export type ImportProgress = { id: string | null; phase: 'uploading' | 'planning' | 'creating' | 'filling' | 'done' | 'failed' | 'discarded'; total: number; made: number; filled: number; error: string | null; resumable: boolean; skipped?: string[] }
type ImportState = ImportProgress & { id: string }

const ARCHIVE_BYTES = 25 * 1024 * 1024
const STEPS_MAX = 400
const ACCEPTED = ['.zip', '.md', '.txt', '.html', '.htm', '.docx', '.csv', '.tsv', '.xlsx', '.ods', '.enex', '.epub', '.opml']

export function asArchive(name: string, bytes: Uint8Array): Uint8Array {
  return /\.zip$/i.test(name) ? bytes : zipSync({ [name.replace(/[\\/]/g, '_')]: bytes })
}

export function useNotionImport() {
  const client = useClient(app)
  const startImport = useAction<ImportState>(app, 'startImport')
  const runImport = useAction<ImportState>(app, 'runImport')
  const resumeImport = useAction<ImportState>(app, 'resumeImport')
  const discardImport = useAction<ImportState>(app, 'discardImport')
  const [progress, setProgress] = useState<ImportProgress | null>(null)

  const start = async (parent: string): Promise<ImportProgress | null> => {
    const local = await readLocalFile({ accept: ACCEPTED, maxBytes: ARCHIVE_BYTES })
    if (!local) return null
    setProgress({ id: null, phase: 'uploading', total: 0, made: 0, filled: 0, error: null, resumable: false })
    return steps(async () => {
      const packed = asArchive(local.name, local.bytes)
      const copy = new Uint8Array(packed.byteLength)
      copy.set(packed)
      const archive = await client.files.upload(new Blob([copy.buffer], { type: 'application/zip' }), { collection: 'imports', field: 'archive', name: /\.zip$/i.test(local.name) ? local.name : `${local.name}.zip` })
      return startImport.run({ parent, archive: archive.id })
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
