import { expect, it } from 'vitest'
import { appendField, changeField, FIELD_TYPES, mergeTags, newField, placeField, removeField, sortIds, tidySections } from '../../src/fields'
import { parseContents, type ItemSection } from '../../src/item'

it('adds a field to the last section without a name, keeping what it does not edit with the field or section it came from', () => {
  const stored = parseContents({ title: 'Card', kind: 'note', username: '', password: '', url: '', notes: '', sections: [
    { title: 'Card', collapsed: true, fields: [{ label: 'PIN', value: '1234', concealed: true, kind: 'pin' }, { label: 'Bank', value: 'Example', concealed: false }] },
  ] })
  let s: ItemSection[] = stored.sections
  s = changeField(s, 0, 0, { label: ' Card PIN ' })
  s = appendField(s, newField('text'))
  s = changeField(s, 1, 0, { label: 'Host', value: 'db.example' })
  s = appendField(s, newField('text'))
  s = appendField(s, newField('password', 'Password'))
  expect(s.map((x) => x.fields.length)).toEqual([2, 3])
  expect(tidySections(s)).toEqual([
    { title: 'Card', collapsed: true, fields: [{ label: 'Card PIN', value: '1234', concealed: true, kind: 'pin' }, { label: 'Bank', value: 'Example', concealed: false }] },
    { title: '', fields: [{ label: 'Host', value: 'db.example', concealed: false }, { label: 'Password', value: '', concealed: true, kind: 'password' }] },
  ])
  expect(stored.sections[0]!.fields[0]).toEqual({ label: 'PIN', value: '1234', concealed: true, kind: 'pin' })
  expect(tidySections(removeField(s, 0, 1))[0]!.fields.map((f) => f.label)).toEqual(['Card PIN'])
  expect(tidySections([{ title: 'Empty', fields: [] }])).toEqual([])
  expect(appendField([], newField('url', 'Website'))).toEqual([{ title: '', fields: [{ label: 'Website', value: '', concealed: false, kind: 'url' }] }])
})

it('keeps a field that has a value but no label', () => {
  const s: ItemSection[] = [{ title: '', fields: [{ label: '', value: 'x', concealed: false }, { label: 'b', value: '', concealed: false }] }]
  expect(tidySections(s)).toEqual(s)
})

it('adds a field of every type, with its kind, and hides passwords, one-time passwords and security answers', () => {
  const s = FIELD_TYPES.reduce((all, kind) => appendField(all, { ...newField(kind, kind), value: `${kind}-value` }), [] as ItemSection[])
  expect(tidySections(s)[0]!.fields.map((f) => [f.kind, f.concealed])).toEqual([
    ['password', true], ['url', false], ['email', false], ['phone', false], ['date', false], ['otp', true],
    ['securityAnswer', true], ['address', false], ['signIn', false],
  ])
  expect(newField('text')).toEqual({ label: '', value: '', concealed: false })
})

it('places a dragged field where it was dropped and leaves drops outside the list alone', () => {
  const s: ItemSection[] = [{ title: 'A', fields: ['a', 'b', 'c'].map((label) => ({ label, value: label, concealed: false })) }]
  expect(placeField(s, 0, 0, 2)[0]!.fields.map((f) => f.label)).toEqual(['b', 'c', 'a'])
  expect(placeField(s, 0, 2, 0)[0]!.fields.map((f) => f.label)).toEqual(['c', 'a', 'b'])
  expect(placeField(s, 0, 0, 5)).toEqual(s)
})

it('adds tags once, whatever their case, and skips blank ones', () => {
  expect(mergeTags(['Work'], [' work ', 'home', '', 'Home', 'cloud'])).toEqual(['Work', 'home', 'cloud'])
})

it('gives each dragged entry an id that follows it to its new place, even when two look the same', () => {
  const ids = sortIds(['a', 'b', 'a'], (x) => x)
  expect(new Set(ids).size).toBe(3)
  expect(sortIds(['b', 'a', 'a'], (x) => x)).toEqual([ids[1], ids[0], ids[2]])
})
