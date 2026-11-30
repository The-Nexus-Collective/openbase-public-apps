import { describe, expect, it } from 'vitest'
import { SOURCE_MARKERS } from '../src/ui'

// The shell draws nothing for an icon name it does not know, and the SDK types icon names as
// plain strings, so neither the typecheck nor the platform notices one. This list is the one the
// SDK documents on `IconName` (@openbase/app-sdk/ui), plus arrow-up, arrow-down and sparkles, which
// the shell draws but that comment does not name yet; the SDK exports no list to test against.
const KNOWN = new Set(
  `add align-center align-left align-right archive arrow-left arrow-right at bed bell bold briefcase brush building bus
  calendar car chart check chevron-down chevron-left chevron-right chevron-up circle clock code copy crop cut document
  download drag edit emoji eraser external eye eye-off file filter folder folder-open gantt gift globe grid hand hash
  heading history home image inbox italic kanban layers layout link list list-ordered lock luggage mail map map-pin
  maximize message mic mic-off minimize minus monitor more move paperclip pen phone phone-off pin plane play
  presentation quote redo refresh reply restore rotate save search send settings share sheet ship sliders smile sort
  square star star-filled strikethrough tag text thread ticket train trash type underline undo unlock upload user users
  utensils video video-off x zoom-in zoom-out arrow-up arrow-down sparkles`.split(/\s+/),
)

const SOURCES = import.meta.glob<string>(['../src/**/*.{ts,tsx}', '../openbase.app.ts'], { query: '?raw', import: 'default', eager: true })

/** Icon names written as `icon="…"`, `icon={a ? '…' : '…'}`, `icon: '…'` (and the same for `marker`). */
function iconNames(source: string): string[] {
  const out: string[] = []
  for (const m of source.matchAll(/\b(?:icon|marker)=(?:"([^"]+)"|\{([^}]*)\})|\b(?:icon|marker):\s*'([^']+)'/g)) {
    if (m[1]) out.push(m[1])
    if (m[3]) out.push(m[3])
    if (m[2]) for (const q of m[2].matchAll(/'([^']+)'/g)) out.push(q[1]!)
  }
  return out
}

describe('icons', () => {
  it('uses only icon names the shell draws, in the pages, the navigation and the manifest', () => {
    const used = new Map<string, string>()
    for (const [file, source] of Object.entries(SOURCES)) {
      for (const name of iconNames(source)) used.set(name, file)
    }
    for (const name of Object.values(SOURCE_MARKERS)) used.set(name, 'src/ui.ts SOURCE_MARKERS')
    // Guards the scan itself: the app uses well over ten icons.
    expect(used.size).toBeGreaterThan(10)
    const unknown = [...used].filter(([name]) => !KNOWN.has(name)).map(([name, file]) => `${name} (${file})`)
    expect(unknown).toEqual([])
  })
})
