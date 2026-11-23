import { useEffect, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { stringsFor } from '../strings'
import { openIn, startPdfCraft } from './pdfcraft'

let started = false

/**
 * PdfCraft with its own interface, on the file the shell opened. PdfCraft's
 * Save stores a new version through the shell; the shell keeps the lock,
 * rights and versions and warns before leaving with unsaved changes.
 */
export function Editor({ document: doc, context }: CanvasComponentProps) {
  const t = stringsFor(context?.locale)
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef(doc)
  current.current = doc
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const el = canvas.current
    if (!el || started) return
    started = true
    startPdfCraft(el, window.document.baseURI, {
      ready: () => setReady(true),
      save: async ({ bytes }) => (current.current ? current.current.save(new Uint8Array(bytes)) : false),
      dirty: (dirty) => {
        if (dirty) current.current?.changed()
      },
      failed: setError,
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  const owns = useRef(false)
  useEffect(() => {
    if (doc && !owns.current) {
      owns.current = true
      doc.ownSave()
    }
  }, [doc])

  const key = doc?.key
  useEffect(() => {
    if (ready && doc && canvas.current) openIn(canvas.current, doc.name, doc.bytes)
    // A new key is another version or another mode of the file; the same key is the open document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key])

  return (
    <div style={{ position: 'relative', height: '100%' }}>
      <canvas ref={canvas} style={{ display: 'block', width: '100%', height: '100%', outline: 'none' }} />
      {(!ready || error) && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', color: 'var(--ob-muted-foreground)' }}>
          {error ? t.failed.replace('{error}', () => error) : t.loading}
        </div>
      )}
    </div>
  )
}
