import { expect, it } from 'vitest'
import { addField, addSection, changeField, moveField, moveSection, removeField, removeSection, renameSection, tidySections } from '../../src/fields'
import { parseContents, type ItemSection } from '../../src/item'

it('adds, moves, renames, hides and removes fields and sections, keeping what it does not edit with the field or section it came from', () => {
  const stored = parseContents({ title: 'Card', kind: 'note', username: '', password: '', url: '', notes: '', sections: [
    { title: 'Card', collapsed: true, fields: [{ label: 'PIN', value: '1234', concealed: true, kind: 'pin' }, { label: 'Bank', value: 'Example', concealed: false }] },
  ] })
  let s: ItemSection[] = stored.sections
  s = moveField(s, 0, 0, 1)
  s = changeField(s, 0, 1, { label: ' Card PIN ' })
  s = changeField(s, 0, 0, { concealed: true })
  s = addField(s, 0, false)
  s = changeField(s, 0, 2, { label: 'Expiry', value: '12/29' })
  s = addField(s, 0, false)
  s = changeField(s, 0, 3, { label: ' ' })
  s = addSection(s, false)
  s = renameSection(s, 1, ' Server ')
  s = changeField(s, 1, 0, { label: 'Host', value: 'db.example' })
  s = moveSection(s, 1, -1)
  s = addSection(s, true)
  expect(tidySections(s)).toEqual([
    { title: 'Server', fields: [{ label: 'Host', value: 'db.example', concealed: false }] },
    { title: 'Card', collapsed: true, fields: [
      { label: 'Bank', value: 'Example', concealed: true },
      { label: 'Card PIN', value: '1234', concealed: true, kind: 'pin' },
      { label: 'Expiry', value: '12/29', concealed: false },
    ] },
  ])
  expect(stored.sections[0]!.fields[0]).toEqual({ label: 'PIN', value: '1234', concealed: true, kind: 'pin' })
  expect(tidySections(removeField(removeSection(s, 0), 0, 0)).map((x) => x.fields.length)).toEqual([2])
  expect(tidySections([{ title: 'Empty', fields: [] }, ...removeSection(s, 0).slice(1)])).toEqual([])
})

it('keeps a field that has a value but no label, and leaves moves past either end alone', () => {
  const s: ItemSection[] = [{ title: '', fields: [{ label: '', value: 'x', concealed: false }, { label: 'b', value: '', concealed: false }] }]
  expect(tidySections(s)).toEqual(s)
  expect(moveField(s, 0, 0, -1)).toEqual(s)
  expect(moveSection(s, 0, 1)).toBe(s)
})
