import { test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { keepTitled } = plugin('./titled')

/** One panel, named by `words.title`, and the titles registered in the window. */
function setup() {
  const shown = []
  const connected = []
  const words = { title: 'Podgląd' }
  const signal = { Connect: (run) => connected.push(run) }
  const add = ({ title }) => {
    shown.push(title)
    return { Withdraw: () => shown.splice(shown.indexOf(title), 1) }
  }
  keepTitled({ GetService: () => ({ Changed: signal }) }, { changed: signal }, add, () => [{ title: words.title }])
  return { shown, words, changed: () => connected.forEach((run) => run()) }
}

test('a tab is renamed when the words of the new language come later than its signal', () => {
  const { shown, words, changed } = setup()
  changed()
  words.title = 'Vorschau'
  changed()
  expect(shown).toEqual(['Vorschau'])
})
