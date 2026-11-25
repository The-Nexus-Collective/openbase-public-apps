import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { cardBrand, displayed, localDate, luhn, stored, warning } from '../../src/field-kinds'
import { tidySections } from '../../src/fields'

type Vector = { kind: string; value: string; display: string; stored: string; warning: string | null; brand: string | null }
const vectors = (JSON.parse(readFileSync(fileURLToPath(new URL('../../desktop/vectors/fields.json', import.meta.url)), 'utf8')) as { format: string; cases: Vector[] })

it('reads the shared field vectors that Vault for Mac checks too', () => {
  expect(vectors.format).toBe('vault-field-vectors-v1')
})

it.each(vectors.cases)('a $kind field holding $value shows, stores, warns and names its brand as the shared vectors say', (v) => {
  expect([displayed(v.kind, v.value), stored(v.kind, v.value), warning(v.kind, v.value), v.kind === 'cardNumber' ? cardBrand(v.value) : null]).toEqual([v.display, v.stored, v.warning, v.brand])
})

it.each([
  ['4242424242424242', true], ['4242424242424241', false], ['378282246310005', true], ['378282246310006', false],
  ['79927398713', true], ['79927398710', false], ['0', true], ['18', true],
])('the Luhn check of %s is %s', (digits, valid) => {
  expect(luhn(digits)).toBe(valid)
})

it.each([
  ['4000056655665556', 'Visa'], ['5105105105105100', 'Mastercard'], ['2720999999999996', 'Mastercard'], ['2721000000000004', null],
  ['371449635398431', 'American Express'], ['6445644564456445', 'Discover'], ['6511000000000000', 'Discover'],
  ['3528000000000007', 'JCB'], ['3590000000000000', null], ['30569309025904', 'Diners Club'], ['6250941006528599', 'UnionPay'],
  ['5018000000000009', 'Maestro'], ['1234567812345670', null], ['', null], ['4242 abcd', null],
])('detects the brand of %s as %s', (number, brand) => {
  expect(cardBrand(number)).toBe(brand)
})

it('saves a Luhn-invalid card number anyway, without spaces, and an expiry as MM/YYYY', () => {
  const sections = tidySections([{ title: '', fields: [
    { label: 'Number', value: '4242 4242 4242 4241', concealed: true, kind: 'cardNumber', id: 'ccnum' },
    { label: 'Expiry date', value: '8/28', concealed: false, kind: 'expiry', id: 'expiry' },
    { label: 'Note', value: ' 8/28 ', concealed: false },
  ] }])
  expect(warning('cardNumber', '4242 4242 4242 4241')).toBe('cardCheck')
  expect(sections[0]!.fields.map((f) => f.value)).toEqual(['4242424242424241', '08/2028', ' 8/28 '])
})

it('shows a date in the reader’s language and keeps a date it cannot read as stored', () => {
  expect(['en', 'de', 'pl', 'nb'].map((locale) => localDate('2031-04-01', locale))).toEqual(['Apr 1, 2031', '01.04.2031', '1 kwi 2031', '1. apr. 2031'])
  expect(localDate('1999-12-31', 'en')).toBe('Dec 31, 1999')
  expect(localDate('01.04.2031', 'de')).toBe('01.04.2031')
})

it('saves an IBAN without spaces and a date as typed, warning on a wrong check digit', () => {
  const sections = tidySections([{ title: '', fields: [
    { label: 'IBAN', value: 'DE89 3704 0044 0532 0130 01', concealed: false, kind: 'iban', id: 'iban' },
    { label: 'Birth date', value: '2000-01-01', concealed: false, kind: 'date', id: 'birthdate' },
  ] }])
  expect(warning('iban', 'DE89 3704 0044 0532 0130 01')).toBe('iban')
  expect(sections[0]!.fields.map((f) => f.value)).toEqual(['DE89370400440532013001', '2000-01-01'])
})
