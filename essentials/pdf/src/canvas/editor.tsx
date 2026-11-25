import { useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { stringsFor } from '../strings'
import { PdfAgent, REPLACES } from './agent/tools'
import { openIn, speak, startPdfCraft } from './pdfcraft'

let started = false

const UNSAVED =
  'It has unsaved changes in the editor that a change of yours would not include; ask them to save first (Save in the editor or Ctrl+S), then change it.'

/**
 * PdfCraft with its own interface, on the file the shell opened. PdfCraft's
 * Save stores a new version through the shell; the shell keeps the lock,
 * rights and versions and warns before leaving with unsaved changes. Donna
 * works on the same file with her own steps (agent/); each change of hers is
 * a new version, on which PdfCraft starts again.
 */
export function Editor({ document: doc, context }: CanvasComponentProps) {
  const t = stringsFor(context?.locale)
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef(doc)
  current.current = doc
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unsaved = useRef(false)
  const opened = useRef(false)
  // The next version is Donna's: PdfCraft starts again on it, so no tab of the old one is left to save over it.
  const ownVersion = useRef(false)

  useEffect(() => {
    const el = canvas.current
    if (!el || started) return
    started = true
    speak(window.navigator, context?.locale)
    startPdfCraft(el, window.document.baseURI, {
      ready: () => setReady(true),
      save: async ({ bytes }) => (current.current ? current.current.save(new Uint8Array(bytes)) : false),
      dirty: (dirty) => {
        unsaved.current = dirty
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
    if (!ready || !doc || !canvas.current) return
    if (opened.current && ownVersion.current) {
      window.location.reload()
      return
    }
    opened.current = true
    openIn(canvas.current, doc.name, doc.bytes)
    // A new key is another version or another mode of the file; the same key is the open document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key])

  const agent = useMemo(() => {
    if (!doc) return null
    return new PdfAgent({
      name: doc.name,
      bytes: doc.bytes,
      writable: doc.writable,
      blocked: () => (unsaved.current ? UNSAVED : null),
      replace: async (bytes) => {
        const target = current.current
        if (!target) return false
        ownVersion.current = true
        const stored = await target.replace(bytes)
        if (!stored) ownVersion.current = false
        return stored
      },
      preview: (bytes, page) => import('./agent/preview').then((m) => m.renderPage(bytes, page)),
    })
    // One agent per version of the file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    if (!doc || !agent) return
    return doc.assist({ tools: agent.tools(), state: () => agent.state(), replaces: REPLACES })
  }, [doc, agent])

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
