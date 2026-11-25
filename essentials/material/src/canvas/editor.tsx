import { useEffect, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import type { SaveAs } from '../save'
import { stringsFor } from '../strings'
import { base64, openIn, savesInPlace, speak, startCraft } from './craft'

let started = false

/**
 * MaterialCraft with its own interface, on the file the shell opened, or on nothing for a new one.
 * A save of the open file's type is a new version through the shell, which keeps the lock, rights
 * and versions and warns before leaving with unsaved changes; any other file the app saves (its
 * project, an export, everything without an open file) goes to the page as `saveAs`, which stores
 * it in the drive.
 */
export function Editor({ document: doc, context, emit }: CanvasComponentProps<unknown, SaveAs>) {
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
    speak(window.navigator, context?.locale)
    startCraft(el, window.document.baseURI, {
      ready: () => setReady(true),
      save: async (detail) => {
        const open = current.current
        if (open && savesInPlace(open.name, detail)) return open.save(new Uint8Array(detail.bytes))
        emit({ type: 'saveAs', name: detail.name, data: base64(detail.bytes) })
        return true
      },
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
