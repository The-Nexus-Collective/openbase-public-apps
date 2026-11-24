// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { findQuote, flatten, rangeOf, selectionAnchor } from '../src/canvas/anchors'

function block(html: string) {
  const root = document.createElement('div')
  root.innerHTML = `<div data-node-type="blockContainer" data-id="b1"><div class="bn-block"><div class="bn-block-content">${html}</div></div></div>`
  document.body.append(root)
  return root
}

describe('words a thread is about', () => {
  it('reads a block as its words, with spaces as the server counts them', () => {
    const root = block('<p>  The <strong>quick</strong>\n fox  </p>')
    expect(flatten(root.querySelector('.bn-block-content')!).text).toBe('The quick fox')
  })

  it('finds the words nearest where they started, across marks', () => {
    expect(findQuote('a b a b', 'a b', 4)).toBe(4)
    expect(findQuote('a b a b', 'a b', null)).toBe(0)
    expect(findQuote('a b', 'c', 0)).toBe(-1)
    const root = block('<p>The <em>quick</em> fox and the quick dog</p>')
    const range = rangeOf(root.querySelector('[data-id="b1"]')!, 'quick dog', 22)!
    expect(range.toString()).toBe('quick dog')
    expect(rangeOf(root.querySelector('[data-id="b1"]')!, 'slow cat', 0)).toBeNull()
  })

  it('takes the selected words and where they start in their block', () => {
    const root = block('<p>The quick fox and the quick dog</p>')
    const text = root.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 22)
    range.setEnd(text, 27)
    const sel = document.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    expect(selectionAnchor(root)).toEqual({ block: 'b1', quote: 'quick', at: 22 })
  })
})
