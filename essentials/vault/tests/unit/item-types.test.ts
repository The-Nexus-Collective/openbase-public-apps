import { expect, it } from 'vitest'
import { CATEGORIES } from '../../src/import/onepux'
import { textFor } from '../../src/i18n'
import { EMPTY, parseContents } from '../../src/item'
import { tidySections } from '../../src/fields'
import { ITEM_TYPES, categories, categoryOf, creatable, fieldKey, passwordOnly, primaryField, sectionKey, summary, template, typed, typeIcon, typeName } from '../../src/item-types'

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

it('new item offers Login, Secure Note, Password and Credit Card', () => {
  expect(creatable().map((type) => type.name)).toEqual(['Login', 'Secure Note', 'Password', 'Credit Card'])
})

it('a new Password is a login typed Password with only a password, and a new Login or Secure Note stays untyped', () => {
  const t = textFor('en')
  expect(template('Password', t)).toEqual({ ...EMPTY, kind: 'login', type: 'Password' })
  expect(passwordOnly(template('Password', t))).toBe(true)
  expect(passwordOnly({ ...template('Password', t), username: 'admin' })).toBe(false)
  expect(template('Login', t)).toEqual(EMPTY)
  expect(template('Secure Note', t)).toEqual({ ...EMPTY, kind: 'note' })
})

it('a field keeps its kind and id when the item is read and saved', () => {
  const field = { label: 'Number', value: '4242', concealed: true, kind: 'cardNumber', id: 'ccnum' }
  const content = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [field] }] })
  const saved = tidySections(content.sections.map((s) => ({ ...s, fields: s.fields.map((f) => ({ ...f, value: '4242424242424242' })) })))
  expect(saved[0]!.fields[0]).toEqual({ ...field, value: '4242424242424242' })
})

it('a new Credit Card has 1Password’s card fields in order, with number, verification number and PIN concealed', () => {
  const card = template('Credit Card', textFor('en'))
  expect({ kind: card.kind, type: card.type }).toEqual({ kind: 'note', type: 'Credit Card' })
  expect(card.sections.map((s) => [s.title, s.fields.map((f) => [f.id, f.label, f.kind ?? '', f.concealed])])).toEqual([
    ['', [['cardholder', 'Cardholder name', '', false], ['type', 'Type', 'menu', false], ['ccnum', 'Number', 'cardNumber', true], ['cvv', 'Verification number', 'cvv', true], ['expiry', 'Expiry date', 'expiry', false], ['validFrom', 'Valid from', 'expiry', false]]],
    ['Contact information', [['bank', 'Issuing bank', '', false], ['phoneLocal', 'Phone (local)', '', false], ['phoneTollFree', 'Phone (toll free)', '', false], ['phoneIntl', 'Phone (intl)', '', false], ['website', 'Website', '', false]]],
    ['Additional details', [['pin', 'PIN', 'pin', true], ['creditLimit', 'Credit limit', '', false], ['cashLimit', 'Cash withdrawal limit', '', false], ['interest', 'Interest rate', '', false], ['issuenumber', 'Issue number', '', false]]],
  ])
})

it('a new card stores labels in the creator’s language and every card field and section has a label in every language', () => {
  expect(template('Credit Card', textFor('de')).sections[0]!.fields[2]!.label).toBe('Nummer')
  const sections = ITEM_TYPES.flatMap((type) => type.sections ?? [])
  for (const language of LANGUAGES) {
    const t = textFor(language)
    for (const section of sections) {
      if (section.name) expect(t(sectionKey(section.name))).not.toBe(sectionKey(section.name))
      for (const field of section.fields) expect(t(fieldKey(field.id))).not.toBe(fieldKey(field.id))
    }
  }
})

const imported = (fields: Array<[string, string, boolean]>) => parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: 'Details', fields: fields.map(([label, value, concealed]) => ({ label, value, concealed })) }] })

it('an older imported card gets field kinds and ids from 1Password’s English labels when shown, and the stored item stays as it was', () => {
  const card = imported([['number', '4111111111111111', true], ['verification number', '123', true], ['expiry date', '12/2027', false], ['PIN', '0000', true], ['Number', 'second', false], ['nickname', 'blue', false]])
  const before = JSON.stringify(card)
  const shown = typed(card)
  expect(shown.sections[0]!.fields.map((f) => [f.label, f.kind, f.id])).toEqual([
    ['number', 'cardNumber', 'ccnum'], ['verification number', 'cvv', 'cvv'], ['expiry date', 'expiry', 'expiry'], ['PIN', 'pin', 'pin'], ['Number', undefined, undefined], ['nickname', undefined, undefined],
  ])
  expect(JSON.stringify(card)).toBe(before)
  expect(tidySections(shown.sections)[0]!.fields[0]).toEqual({ label: 'number', value: '4111111111111111', concealed: true, kind: 'cardNumber', id: 'ccnum' })
})

it('inference leaves other types and fields that already have an id alone', () => {
  const note = parseContents({ ...EMPTY, kind: 'note', type: 'Wireless Router', sections: [{ title: '', fields: [{ label: 'number', value: '1', concealed: false }] }] })
  expect(typed(note)).toBe(note)
  const card = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [{ label: 'number', value: '1', concealed: false, id: 'custom' }] }] })
  expect(typed(card).sections[0]!.fields[0]).toEqual({ label: 'number', value: '1', concealed: false, id: 'custom' })
})

it('a card is listed by brand and last four, and Quick Access copies its number', () => {
  expect(summary(imported([['number', '4242 4242 4242 4242', true]]))).toBe('Visa •••• 4242')
  expect(summary(imported([['type', 'mc', false], ['number', '9999999999999995', true]]))).toBe('mc •••• 9995')
  expect(summary(imported([['cardholder name', 'A. Person', false]]))).toBe('')
  expect(summary({ type: 'Wireless Router', sections: [] })).toBe('')
  expect(primaryField(imported([['cardholder name', 'A. Person', false], ['number', '5555555555554444', true]]))?.value).toBe('5555555555554444')
  expect(primaryField(imported([['number', '', true]]))).toBeUndefined()
})
