import { createRoot } from 'react-dom/client'
import { Editor } from '../src/canvas/editor'

const bytes = new Uint8Array(await (await fetch('/sample.' + (new URLSearchParams(location.search).get('ext') ?? 'docx'))).arrayBuffer())
const w = window as unknown as { saves: number; changes: number }
w.saves = 0
w.changes = 0
const document = {
  key: 'k1', name: 'Beispiel.' + (new URLSearchParams(location.search).get('ext') ?? 'docx'), contentType: '', bytes, writable: true, author: 'Kari',
  changed: () => void w.changes++,
  save: async () => { w.saves++; return true },
  provide: () => {}, ownSave: () => {}, assist: (a: unknown) => { (w as unknown as { assist: unknown }).assist = a; return () => {} },
}
createRoot(window.document.getElementById('root')!).render(
  <Editor document={document as never} context={{ theme: 'light', locale: 'de', tokens: {}, assistant: 'Donna' }} props={undefined} emit={() => {}} files={[]} readFile={async () => new Blob()} saveFile={async () => ({}) as never} />,
)
