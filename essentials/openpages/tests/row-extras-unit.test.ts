import { describe, expect, it } from 'vitest'
import { stringsFor } from '../src/i18n'
import { columnWraps, descriptionDraft, propertyThreads, subItemLines, wrapToggle } from '../src/pages/row-extras'
import { displayChoice } from '../src/pages/view-display'

const t = stringsFor('en')

describe('row extras in OpenPages', () => {
  it('counts the open threads on each property', () => {
    const threads = propertyThreads([
      { thread: null, property: 'amount', resolved: false },
      { thread: 'x', property: 'amount' },
      { thread: null, property: 'amount', resolved: true },
      { thread: null, property: null },
    ])
    expect(threads).toEqual({ amount: 1 })
  })

  it('wraps a column on its own, over the view wrapping all', () => {
    expect(columnWraps({ wrap: true, wrapColumns: { a: false } }, 'a')).toBe(false)
    expect(columnWraps({ wrap: true }, 'b')).toBe(true)
    expect(wrapToggle({ wrapColumns: { a: true } }, 'b')).toEqual({ display: { wrapColumns: { a: true, b: true } } })
    expect(displayChoice('wrap', { display: { wrapColumns: { a: true } } })).toEqual({ display: { wrap: true, wrapColumns: {} } })
  })

  it('lists the first sub-items of a card and how many more', () => {
    const subs = ['A', 'B', 'C', 'D'].map((title) => ({ title, icon: null }))
    expect(subItemLines(t, subs, t.untitled)).toEqual(['↳ A', '↳ B', '↳ C', '+1 more'])
  })

  it('starts a Description property filled by AI', () => {
    expect(descriptionDraft(t, '')).toEqual({ name: 'Description', type: 'text', ai: { on: true, instruction: t.skillDescriptionInstruction, auto: true } })
    expect(descriptionDraft(t, 'About').name).toBe('About')
  })
})
