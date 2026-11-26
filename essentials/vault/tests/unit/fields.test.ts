import { expect, it } from 'vitest'
import { addField, addSection, changeField, FIELD_TYPES, mergeTags, moveField, moveSection, newField, placeField, placeSection, removeField, removeSection, renameSection, sortIds, tidySections } from '../../src/fields'
import { parseContents, type ItemSection } from '../../src/item'

it('adds, moves, renames, hides and removes fields and sections, keeping what it does not edit with the field or section it came from', () => {
  const stored = parseContents({ title: 'Card', kind: 'note', username: '', password: '', url: '', notes: '', sections: [
    { title: 'Card', collapsed: true, fields: [{ label: 'PIN', value: '1234', concealed: true, kind: 'pin' }, { label: 'Bank', value: 'Example', concealed: false }] },
  ] })
  let s: ItemSection[] = stored.sections
  s = moveField(s, 0, 0, 1)
  s = changeField(s, 0, 1, { label: ' Card PIN ' })
  s = changeField(s, 0, 0, { concealed: true })
  s = addField(s, 0, newField('text'))
  s = changeField(s, 0, 2, { label: 'Expiry', value: '12/29' })
  s = addField(s, 0, newField('text'))
  s = changeField(s, 0, 3, { label: ' ' })
  s = addSection(s, newField('text'))
  s = renameSection(s, 1, ' Server ')
  s = changeField(s, 1, 0, { label: 'Host', value: 'db.example' })
  s = moveSection(s, 1, -1)
  s = addSection(s, newField('hidden'))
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

it('adds a field of every type outside a template, with its kind, and hides passwords and one-time passwords', () => {
  const s = FIELD_TYPES.reduce((all, kind) => addField(all, 0, { ...newField(kind, kind), value: `${kind}-value` }), [{ title: '', fields: [] }] as ItemSection[])
  expect(tidySections(s)[0]!.fields.map((f) => [f.kind, f.concealed])).toEqual([
    ['password', true], ['url', false], ['email', false], ['phone', false], ['date', false], ['otp', true],
  ])
  expect(newField('hidden')).toEqual({ label: '', value: '', concealed: true })
})

it('places a dragged field or section where it was dropped and leaves drops outside the list alone', () => {
  const s: ItemSection[] = [
    { title: 'A', fields: ['a', 'b', 'c'].map((label) => ({ label, value: label, concealed: false })) },
    { title: 'B', fields: [] },
  ]
  expect(placeField(s, 0, 0, 2)[0]!.fields.map((f) => f.label)).toEqual(['b', 'c', 'a'])
  expect(placeField(s, 0, 2, 0)[0]!.fields.map((f) => f.label)).toEqual(['c', 'a', 'b'])
  expect(placeField(s, 0, 0, 5)).toEqual(s)
  expect(placeSection(s, 1, 0).map((x) => x.title)).toEqual(['B', 'A'])
  expect(placeSection(s, 0, 0)).toBe(s)
})

it('adds tags once, whatever their case, and skips blank ones', () => {
  expect(mergeTags(['Work'], [' work ', 'home', '', 'Home', 'cloud'])).toEqual(['Work', 'home', 'cloud'])
})

it('gives each dragged entry an id that follows it to its new place, even when two look the same', () => {
  const ids = sortIds(['a', 'b', 'a'], (x) => x)
  expect(new Set(ids).size).toBe(3)
  expect(sortIds(['b', 'a', 'a'], (x) => x)).toEqual([ids[1], ids[0], ids[2]])
})
