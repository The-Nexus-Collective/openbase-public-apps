// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { commentMentions } from '../src/pages/comment-mentions'

const pages = [
  { id: 'p1', title: 'Gate [Rota]' },
  { id: 'p2', title: '' },
]

describe('@ in a comment', () => {
  it('offers the dates of the editor\'s @ menu and links to pages, written as text that stays true', () => {
    const items = commentMentions('', pages, 'en', '2026-11-26')
    expect(items.slice(0, 2)).toEqual([
      { id: 'date:Today', label: 'Today', description: 'November 26, 2026', icon: 'calendar', insert: 'November 26, 2026 ' },
      { id: 'date:Tomorrow', label: 'Tomorrow', description: 'November 27, 2026', icon: 'calendar', insert: 'November 27, 2026 ' },
    ])
    expect(items.filter((i) => i.id.startsWith('page:'))).toEqual([
      { id: 'page:p1', label: 'Gate Rota', description: 'Pages', icon: 'document', insert: '[Gate Rota](/pages/p1) ' },
      { id: 'page:p2', label: 'Untitled', description: 'Pages', icon: 'document', insert: '[Untitled](/pages/p2) ' },
    ])
  })

  it('turns a typed date into a choice that keeps what was typed in its label, in the person\'s language', () => {
    const typed = commentMentions('3.12', [], 'de', '2026-11-26').find((i) => i.id === 'date:2026-12-03')
    expect(typed).toMatchObject({ label: '3. Dezember 2026 · 3.12', insert: '3. Dezember 2026 ' })
    expect(commentMentions('27.11', [], 'en', '2026-11-26').filter((i) => i.id === 'date:2026-11-27')).toHaveLength(1)
  })
})
