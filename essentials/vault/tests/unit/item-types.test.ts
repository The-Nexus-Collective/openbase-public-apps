import { expect, it } from 'vitest'
import { CATEGORIES } from '../../src/import/onepux'
import { textFor } from '../../src/i18n'
import { EMPTY, parseContents } from '../../src/item'
import { tidySections } from '../../src/fields'
import { ITEM_TYPES, categories, categoryOf, creatable, passwordOnly, template, typeIcon, typeName } from '../../src/item-types'

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const

it.each(LANGUAGES)('every 1Password category has a type with an icon and a name in %s', (language) => {
  const t = textFor(language)
  for (const name of Object.values(CATEGORIES)) {
    const type = ITEM_TYPES.find((x) => x.name === name)
    expect([name, type?.icon, typeName(name, t)]).toEqual([name, expect.stringMatching(/\S/), expect.stringMatching(/\S/)])
  }
  expect(ITEM_TYPES).toHaveLength(Object.keys(CATEGORIES).length)
})

it('an untyped login or note belongs to Login or Secure Note, and an unknown type keeps its name with a generic icon', () => {
  const t = textFor('de')
  expect(categoryOf({ type: '', kind: 'login' })).toBe('Login')
  expect(categoryOf({ type: '', kind: 'note' })).toBe('Secure Note')
  expect(typeName('Wireless Router', t)).toBe('WLAN')
  expect(typeIcon('Credit Card')).not.toBe(typeIcon('Boarding Pass'))
  expect(typeName('Boarding Pass', t)).toBe('Boarding Pass')
  expect(typeIcon('Boarding Pass')).toBe('square')
})

it('categories list only the types present, with counts, in table order and unknown types last', () => {
  const items = [
    { type: 'Wireless Router', kind: 'note' as const },
    { type: 'Boarding Pass', kind: 'note' as const },
    { type: '', kind: 'login' as const },
    { type: 'Login', kind: 'login' as const },
    { type: '', kind: 'note' as const },
  ]
  expect(categories(items)).toEqual([
    { name: 'Login', count: 2 },
    { name: 'Secure Note', count: 1 },
    { name: 'Wireless Router', count: 1 },
    { name: 'Boarding Pass', count: 1 },
  ])
})

it('new item offers Login, Secure Note and Password', () => {
  expect(creatable().map((type) => type.name)).toEqual(['Login', 'Secure Note', 'Password'])
})

it('a new Password is a login typed Password with only a password, and a new Login or Secure Note stays untyped', () => {
  expect(template('Password')).toEqual({ ...EMPTY, kind: 'login', type: 'Password' })
  expect(passwordOnly(template('Password'))).toBe(true)
  expect(passwordOnly({ ...template('Password'), username: 'admin' })).toBe(false)
  expect(template('Login')).toEqual(EMPTY)
  expect(template('Secure Note')).toEqual({ ...EMPTY, kind: 'note' })
})

it('a field keeps its kind and id when the item is read and saved', () => {
  const field = { label: 'Number', value: '4242', concealed: true, kind: 'cardNumber', id: 'ccnum' }
  const content = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [field] }] })
  const saved = tidySections(content.sections.map((s) => ({ ...s, fields: s.fields.map((f) => ({ ...f, value: '4242424242424242' })) })))
  expect(saved[0]!.fields[0]).toEqual({ ...field, value: '4242424242424242' })
})
