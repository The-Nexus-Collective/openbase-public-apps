import { expect, it } from 'vitest'
import { EMPTY, MAX_ITEM_TEXT, parseContents, readContents, withArchived, withoutPasskey } from '../../src/item'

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

const passkey = { v: 1, rpId: 'github.com', credentialId: 'q83vEjRWeJCrze8SNFZ4kA', userHandle: 'dXNlci1oYW5kbGUtYWxpY2U', userName: 'alice', userDisplayName: 'Alice', algorithm: -7, privateKey: 'ZmFrZS1rZXktbWF0ZXJpYWwtbm90LWEtcmVhbC1rZXk', created: 1764000000000 }

it('reads a login with a passkey, unknown keys inside it included', () => {
  expect(parseContents({ ...old, passkey }).passkey).toEqual(passkey)
  expect(parseContents({ ...old, passkey: { ...passkey, backupState: true } }).passkey).toEqual({ ...passkey, backupState: true })
  expect('passkey' in parseContents(old)).toBe(false)
})

it.each([
  null,
  'passkey',
  { ...passkey, rpId: '' },
  { ...passkey, credentialId: '' },
  { ...passkey, userHandle: 'a+b/' },
  { ...passkey, privateKey: 'not base64url!' },
  { ...passkey, privateKey: undefined },
  { ...passkey, userName: 1 },
  { ...passkey, userDisplayName: undefined },
  { ...passkey, algorithm: 'ES256' },
  { ...passkey, created: -1 },
  { ...passkey, created: 1.5 },
  { ...passkey, v: 0 },
])('refuses a malformed passkey %#', (value) => {
  expect(() => parseContents({ ...old, passkey: value })).toThrow(/unsupported format/)
})

it('refuses a passkey outside a login', () => {
  expect(() => parseContents({ ...old, kind: 'note', passkey })).toThrow(/unsupported format/)
})

it('keeps the passkey through an edit that does not know it, and removes only the passkey when asked', () => {
  const stored = parseContents(JSON.parse(JSON.stringify({ ...old, passkey })))
  const edited = { ...stored, title: 'GitHub (work)', password: 'new password' }
  expect(parseContents(JSON.parse(JSON.stringify(edited))).passkey).toEqual(passkey)
  const removed = withoutPasskey(edited)
  expect('passkey' in removed).toBe(false)
  expect(removed).toEqual({ ...EMPTY, ...old, title: 'GitHub (work)', password: 'new password' })
})

it('fits the largest passkey many times over in one item', () => {
  const largest = { ...passkey, rpId: 'a'.repeat(253), credentialId: 'A'.repeat(22), userHandle: 'A'.repeat(86), userName: 'a'.repeat(64), userDisplayName: 'a'.repeat(64), privateKey: 'A'.repeat(184), created: Number.MAX_SAFE_INTEGER }
  const bytes = new TextEncoder().encode(JSON.stringify({ passkey: largest })).length
  expect(bytes).toBeLessThan(900)
  expect(bytes * 7).toBeLessThan(MAX_ITEM_TEXT)
  expect(parseContents({ ...old, passkey: largest }).passkey).toEqual(largest)
})

it('reads an archived item, keeps the flag through an edit that does not know it, and drops anything but true', () => {
  const archived = parseContents({ ...old, archived: true, later: 1 })
  expect(archived.archived).toBe(true)
  expect(parseContents(JSON.parse(JSON.stringify({ ...archived, title: 'Renamed' })))).toMatchObject({ title: 'Renamed', archived: true, later: 1 })
  for (const flag of [false, 'yes', 1, null]) expect('archived' in parseContents({ ...old, archived: flag })).toBe(false)
})

it('archives and restores without touching the rest of the item', () => {
  const item = parseContents({ ...old, tags: ['work'] })
  const archived = withArchived(item, true)
  expect(archived).toEqual({ ...item, archived: true })
  expect(withArchived(archived, false)).toEqual(item)
  expect('archived' in withArchived(archived, false)).toBe(false)
})
