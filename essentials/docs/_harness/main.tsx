import { createRoot } from 'react-dom/client'
import { Editor } from '../src/canvas/editor'

const ext = new URLSearchParams(location.search).get('ext') ?? 'docx'
const bytes = new Uint8Array(await (await fetch('/sample.' + ext)).arrayBuffer())
const w = window as unknown as { saves: number; changes: number; assist: unknown; reopen: () => void }
w.saves = 0
w.changes = 0
let collab = new URLSearchParams(location.search).has('collab')
const listeners = new Set<(e: unknown) => void>()
const transport = {
  connect: () => setTimeout(() => listeners.forEach((l) => l({ type: 'open' })), 50),
  disconnect: () => {},
  send: (d: Uint8Array) => { (w as unknown as { sent: number }).sent = ((w as unknown as { sent?: number }).sent ?? 0) + d.length; return true },
  onEvent: (l: (e: unknown) => void) => { listeners.add(l); return () => listeners.delete(l) },
}
const make = () => ({
  ...(collab ? { collaboration: { clientId: 7, user: { name: 'Kari' }, transport, attach: () => {} } } : {}),
  key: 'k1', name: 'Beispiel.' + ext, contentType: '', bytes: bytes.slice(), writable: true, author: 'Kari',
  changed: () => void w.changes++,
  save: async () => { w.saves++; return true },
  provide: () => {}, ownSave: () => {}, assist: (a: unknown) => { w.assist = a; return () => {} },
})
const root = createRoot(window.document.getElementById('root')!)
const render = (document: ReturnType<typeof make>) => root.render(
  <Editor document={document as never} context={{ theme: 'light', locale: 'de', tokens: {}, assistant: 'Donna' }} props={undefined} emit={() => {}} files={[]} readFile={async () => new Blob()} saveFile={async () => ({}) as never} />,
)
render(make())
w.reopen = () => render(make())
;(w as unknown as { reopenCollab: () => void }).reopenCollab = () => { collab = true; render(make()) }
