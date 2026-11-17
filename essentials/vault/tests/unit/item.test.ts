import { expect, it } from 'vitest'
import { EMPTY, MAX_ITEM_TEXT, parseContents, readContents } from '../../src/item'

const old = { title: 'Email', kind: 'login', username: 'me', password: 'pw', url: 'https://mail', notes: '', favorite: true }

it('reads items saved before the extended format, with empty extras', () => {
  expect(parseContents(old)).toEqual({ ...EMPTY, ...old })
})

it('round-trips every extended field', () => {
  const item = {
    ...old,
    type: 'Credit Card',
    urls: [{ label: 'Admin', url: 'https://admin' }],
    totp: 'otpauth://totp/x?secret=GEZDGNBV',
    tags: ['work', 'finance'],
    sections: [{ title: 'Card', fields: [{ label: 'Number', value: '4111', concealed: false }, { label: 'CVV', value: '123', concealed: true }] }],
  }
  expect(parseContents(JSON.parse(JSON.stringify(item)))).toEqual(item)
})

it.each([
  null,
  { ...old, kind: 'card' },
  { ...old, password: 1 },
  { ...old, urls: 'https://x' },
  { ...old, urls: [{ label: 'x' }] },
  { ...old, tags: [1] },
  { ...old, sections: [{ title: 'x', fields: [{ label: 'a', value: 'b' }] }] },
  { ...old, totp: 5 },
])('refuses a malformed item %#', (value) => {
  expect(() => parseContents(value)).toThrow(/unsupported format/)
})

it('allows about 7 KiB of text, which fits the 10,000-character envelope', () => {
  expect(MAX_ITEM_TEXT).toBe(7168)
  const sealed = Math.ceil((MAX_ITEM_TEXT + 16) * 4 / 3) + '{"format":"xchacha20poly1305-v1","nonce":"","data":""}'.length + 32
  expect(sealed).toBeLessThanOrEqual(10000)
})

it('reads one item without letting a broken one throw, and wipes the plaintext', () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ ...EMPTY, title: 'Mail' }))
  expect(readContents(() => bytes)?.title).toBe('Mail')
  expect(bytes.every((b) => b === 0)).toBe(true)
  expect(readContents(() => { throw new Error('Unable to authenticate') })).toBeNull()
  expect(readContents(() => new TextEncoder().encode('{"title":1}'))).toBeNull()
  expect(readContents(() => new TextEncoder().encode('not json'))).toBeNull()
})
