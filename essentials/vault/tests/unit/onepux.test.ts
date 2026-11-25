import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { base64urlnopad } from '@scure/base'
import { strToU8, zipSync } from 'fflate'
import { parseOnePux } from '../../src/import/onepux'
import { EMPTY, parseContents } from '../../src/item'

type Raw = Record<string, unknown>
const item = (categoryUuid: string, overview: Raw, details: Raw = {}, extra: Raw = {}) => ({ uuid: `uuid-${Math.random()}`, favIndex: 0, state: 'active', categoryUuid, overview, details, ...extra })
const field = (title: string, value: Raw) => ({ title, id: title, value })
const pux = (accounts: Array<{ name: string; vaults: Array<{ name: string; type: string; items: Raw[] }> }>) => zipSync({
  'export.attributes': strToU8(JSON.stringify({ version: 3 })),
  'export.data': strToU8(JSON.stringify({ accounts: accounts.map((a) => ({ attrs: { accountName: a.name }, vaults: a.vaults.map((v) => ({ attrs: { name: v.name, type: v.type }, items: v.items })) })) })),
})
const one = (items: Raw[], type = 'P') => parseOnePux(pux([{ name: 'Me', vaults: [{ name: 'Private', type, items }] }]), { includeArchived: false })

it('maps a login with every field 1Password keeps', () => {
  const login = item('001', { title: 'Mail', url: 'https://mail', urls: [{ label: '', url: 'https://mail' }, { label: 'Admin', url: 'https://admin' }], tags: ['work'] }, {
    loginFields: [{ designation: 'username', value: 'me@x' }, { designation: 'password', value: 'pw', fieldType: 'P' }, { name: 'pin', value: '1234', fieldType: 'P' }],
    notesPlain: 'note',
    sections: [{ title: 'Security', fields: [field('one-time password', { totp: 'otpauth://totp/x?secret=GEZDGNBV' }), field('recovery', { concealed: 'r-code' }), field('hint', { string: 'blue' }), field('empty', { string: '' })] }],
  }, { favIndex: 1 })
  const { vaults: [vault] } = one([login])
  expect(vault!.items[0]!.content).toEqual({
    ...EMPTY, title: 'Mail', kind: 'login', username: 'me@x', password: 'pw', url: 'https://mail', notes: 'note', favorite: true, type: 'Login',
    urls: [{ label: 'Admin', url: 'https://admin' }], totp: 'otpauth://totp/x?secret=GEZDGNBV', tags: ['work'],
    sections: [{ title: 'Login fields', fields: [{ label: 'pin', value: '1234', concealed: true }] }, { title: 'Security', fields: [{ label: 'recovery', value: 'r-code', concealed: true }, { label: 'hint', value: 'blue', concealed: false }] }],
  })
  expect(vault!.items[0]!.source).toBe(login.uuid)
})

it('maps a standalone password to a login', () => {
  expect(one([item('005', { title: 'Wifi' }, { password: 'secret' })]).vaults[0]!.items[0]!.content).toMatchObject({ kind: 'login', password: 'secret', type: 'Password' })
})

it('keeps a credit card as a typed note with concealed number and readable expiry', () => {
  const card = item('002', { title: 'Visa' }, { sections: [{ title: '', fields: [field('number', { creditCardNumber: '4111111111111111' }), field('verification number', { concealed: '123' }), field('expiry date', { monthYear: 202712 }), field('type', { creditCardType: 'visa' })] }] })
  expect(one([card]).vaults[0]!.items[0]!.content).toMatchObject({
    kind: 'note', type: 'Credit Card',
    sections: [{ title: 'Details', fields: [{ label: 'number', value: '4111111111111111', concealed: true }, { label: 'verification number', value: '123', concealed: true }, { label: 'expiry date', value: '12/2027', concealed: false }, { label: 'type', value: 'visa', concealed: false }] }],
  })
})

it('writes card field kinds and ids from 1Password’s field ids, and leaves other types’ fields plain', () => {
  const real = (id: string, title: string, value: Raw) => ({ title, id, value })
  const card = item('002', { title: 'Company Visa' }, { sections: [
    { title: '', name: '', fields: [real('cardholder', 'cardholder name', { string: 'A. Person' }), real('type', 'type', { creditCardType: 'visa' }), real('ccnum', 'number', { creditCardNumber: '4242424242424242' }), real('cvv', 'verification number', { concealed: '123' }), real('expiry', 'expiry date', { monthYear: 202808 }), real('validFrom', 'valid from', { monthYear: 202308 })] },
    { title: 'Additional Details', name: 'details', fields: [real('pin', 'PIN', { concealed: '0000' }), real('custom1', 'nickname', { string: 'blue' })] },
  ] })
  const wifi = item('109', { title: 'Office' }, { sections: [{ title: '', fields: [real('ccnum', 'number', { string: '1' })] }] })
  const [a, b] = one([card, wifi]).vaults[0]!.items
  expect(a!.content.sections).toEqual([
    { title: 'Details', fields: [
      { label: 'cardholder name', value: 'A. Person', concealed: false, id: 'cardholder' },
      { label: 'type', value: 'visa', concealed: false, kind: 'menu', id: 'type' },
      { label: 'number', value: '4242424242424242', concealed: true, kind: 'cardNumber', id: 'ccnum' },
      { label: 'verification number', value: '123', concealed: true, kind: 'cvv', id: 'cvv' },
      { label: 'expiry date', value: '08/2028', concealed: false, kind: 'expiry', id: 'expiry' },
      { label: 'valid from', value: '08/2023', concealed: false, kind: 'expiry', id: 'validFrom' },
    ] },
    { title: 'Additional Details', fields: [{ label: 'PIN', value: '0000', concealed: true, kind: 'pin', id: 'pin' }, { label: 'nickname', value: 'blue', concealed: false }] },
  ])
  expect(b!.content.sections[0]!.fields[0]).toEqual({ label: 'number', value: '1', concealed: false })
})

it('keeps identity dates, addresses, emails and SSH keys', () => {
  const identity = item('004', { title: 'Me' }, { sections: [{ title: 'Identity', fields: [field('birth date', { date: 946684800 }), field('address', { address: { street: '1 Main', city: 'Town', zip: '00-001', country: 'pl', state: '' } }), field('email', { email: { email_address: 'me@x', provider: null } })] }] })
  const ssh = item('114', { title: 'Server key' }, { sections: [{ title: '', fields: [field('private key', { sshKey: { privateKey: '-----BEGIN KEY-----', metadata: { publicKey: 'ssh-ed25519 AAA', fingerprint: 'SHA256:x' } } })] }] })
  const [a, b] = one([identity, ssh]).vaults[0]!.items
  expect(a!.content.sections[0]!.fields).toEqual([
    { label: 'birth date', value: '2000-01-01', concealed: false },
    { label: 'address', value: '1 Main, Town, 00-001, pl', concealed: false },
    { label: 'email', value: 'me@x', concealed: false },
  ])
  expect(b!.content).toMatchObject({ type: 'SSH Key', sections: [{ fields: [{ label: 'private key', value: '-----BEGIN KEY-----', concealed: true }, { label: 'public key', value: 'ssh-ed25519 AAA', concealed: false }] }] })
})

it('skips archived items unless asked, documents always, and reports why', () => {
  const archived = item('003', { title: 'Old' }, { notesPlain: 'x' }, { state: 'archived' })
  const doc = item('006', { title: 'Passport scan' }, { documentAttributes: { fileName: 'scan.pdf' } })
  const withFile = item('003', { title: 'Has file' }, { notesPlain: 'y', sections: [{ title: '', fields: [field('copy', { file: { fileName: 'a.pdf' } }), field('passkey', { passkey: { rpId: 'x' } })] }] })
  const parsed = one([archived, doc, withFile])
  expect(parsed.vaults[0]!.items.map((i) => i.content.title)).toEqual(['Has file'])
  expect(parsed.vaults[0]!.skipped).toEqual([
    { title: 'Old', reason: 'archived' },
    { title: 'Passport scan', reason: 'document' },
    { title: 'Has file', reason: 'attachment "copy" not imported' },
    { title: 'Has file', reason: 'passkey "passkey" not imported' },
  ])
  const all = parseOnePux(pux([{ name: 'Me', vaults: [{ name: 'Private', type: 'P', items: [archived] }] }]), { includeArchived: true })
  expect(all.vaults[0]!.items).toHaveLength(1)
})

it('reports items too large to store', () => {
  const parsed = one([item('003', { title: 'Huge' }, { notesPlain: 'x'.repeat(8000) })])
  expect(parsed.vaults[0]!.items).toHaveLength(0)
  expect(parsed.vaults[0]!.skipped).toEqual([{ title: 'Huge', reason: 'too large (over 7 KiB)' }])
})

it('names vaults by account when the export has several, and marks shared vaults', () => {
  const parsed = parseOnePux(pux([
    { name: 'Personal', vaults: [{ name: 'Private', type: 'P', items: [] }] },
    { name: 'Move Republic', vaults: [{ name: 'Engineering', type: 'U', items: [] }, { name: 'Shared', type: 'E', items: [] }] },
  ]), { includeArchived: false })
  expect(parsed.vaults.map((v) => [v.name, v.shared])).toEqual([['Personal · Private', false], ['Move Republic · Engineering', true], ['Move Republic · Shared', true]])
})

it('wipes the export bytes and refuses files that are not a 1PUX export', () => {
  const bytes = pux([{ name: 'Me', vaults: [] }])
  parseOnePux(bytes, { includeArchived: false })
  expect(bytes.every((b) => b === 0)).toBe(true)
  expect(() => parseOnePux(strToU8('not a zip'), { includeArchived: false })).toThrow(/1PUX/)
  expect(() => parseOnePux(zipSync({ 'other.txt': strToU8('x') }), { includeArchived: false })).toThrow(/1PUX/)
})

it('keeps a category named like an object property as a plain item type', () => {
  const { vaults: [vault] } = one([item('__proto__', { title: 'A' }), item('constructor', { title: 'B' })])
  expect(vault!.items.map((i) => i.content.type)).toEqual(['Item', 'Item'])
  expect(() => vault!.items.forEach((i) => parseContents(JSON.parse(JSON.stringify(i.content))))).not.toThrow()
})

it('marks one personal vault per account: the private (P) vault, else the first, never the everyone (E) vault', () => {
  const accounts = (types: string[]) => parseOnePux(pux([{ name: 'Me', vaults: types.map((type, i) => ({ name: `V${i}`, type, items: [] })) }]), { includeArchived: false }).vaults.map((v) => v.personal)
  expect(accounts(['U', 'P', 'E'])).toEqual([false, true, false])
  expect(accounts(['U', 'E'])).toEqual([true, false])
  expect(accounts(['E', 'U'])).toEqual([false, true])
  expect(accounts(['E'])).toEqual([false])
})

it('refuses an export whose data claims to unpack to more than 256 MB, before unpacking it', () => {
  const bytes = pux([{ name: 'Me', vaults: [] }])
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let patched = 0
  for (let at = 0; at + 46 <= bytes.length; at++) {
    if (view.getUint32(at, true) !== 0x02014b50) continue
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + view.getUint16(at + 28, true)))
    if (name === 'export.data') { view.setUint32(at + 24, 0x7fffffff, true); patched++ }
  }
  expect(patched).toBe(1)
  expect(() => parseOnePux(bytes, { includeArchived: false })).toThrow(/too large/)
  expect(bytes.every((b) => b === 0)).toBe(true)
})

const vectorPath = fileURLToPath(new URL('../../desktop/vectors/onepux.json', import.meta.url))
type OnePuxVectors = { format: string; archive: string; cases: Array<{ includeArchived: boolean; vaults: unknown }> }
function sampleExport(): Uint8Array {
  const fixed = (n: number) => `0000000${n}`.slice(-8)
  let serial = 0
  const at = (categoryUuid: string, overview: Raw, details: Raw = {}, extra: Raw = {}) => ({ uuid: `uuid-${fixed(++serial)}`, favIndex: 0, state: 'active', categoryUuid, overview, details, ...extra })
  const items = [
    at('001', { title: 'Mail 📬', url: 'https://mail', urls: [{ label: '', url: 'https://mail' }, { label: 'Admin', url: 'https://admin' }, { label: 'x', url: '' }, 'junk'], tags: ['work', 3, 'żółw'] }, {
      loginFields: [{ designation: 'username', value: 'me@x' }, { designation: 'password', value: 'pä$$', fieldType: 'P' }, { name: 'pin', value: '1234', fieldType: 'P' }, { id: 'by-id', value: 'v', fieldType: 'T' }, { value: 'anon' }, { name: 'empty', value: '' }],
      notesPlain: 'line one\nline "two"',
      sections: [{ title: 'Security', fields: [field('one-time password', { totp: 'otpauth://totp/x?secret=GEZDGNBV' }), field('second otp', { totp: 'JBSWY3DPEHPK3PXP' }), field('empty otp', { totp: '' }), field('recovery', { concealed: 'r-code' }), field('n', { concealed: 7 }), field('blank', { string: '' })] }],
    }, { favIndex: 1 }),
    at('005', { title: 'Router' }, { password: 'secret' }, { favIndex: '2' }),
    at('002', { title: 'Visa' }, { sections: [{ title: '', fields: [field('number', { creditCardNumber: '4111111111111111' }), field('expiry', { monthYear: 202712 }), field('old expiry', { monthYear: 199901 }), field('type', { creditCardType: 'visa' }), field('phone', { phone: '+48 1' }), field('menu', { menu: 'a' }), field('ref', { reference: 'r' }), field('url', { url: 'https://bank' }), field('gender', { gender: 'x' })] }] }),
    at('002', { title: 'Company Visa' }, { sections: [{ title: '', fields: [{ title: 'cardholder name', id: 'cardholder', value: { string: 'A. Person' } }, { title: 'number', id: 'ccnum', value: { creditCardNumber: '4242424242424242' } }, { title: 'verification number', id: 'cvv', value: { concealed: '123' } }, { title: 'expiry date', id: 'expiry', value: { monthYear: 202808 } }] }, { title: 'Additional Details', fields: [{ title: 'PIN', id: 'pin', value: { concealed: '0000' } }] }] }),
    at('004', { title: '' }, { sections: [{ title: 'Identity', fields: [field('birth date', { date: 946684800 }), field('moon', { date: -14182940 }), field('far', { date: 253402300800 }), field('address', { address: { street: '1 Main', city: 'Town', zip: '00-001', country: 'pl', state: '' } }), field('no address', { address: {} }), field('email', { email: { email_address: 'me@x', provider: null } }), field('no email', { email: {} }), { title: '', id: '', value: { string: 'unnamed' } }, { id: 'only-id', value: { string: 'id label' } }, field('empty', {}), field('weird', { someNewKind: 1 })] }, { title: 'Nothing', fields: [] }] }),
    at('114', { title: 'Server key' }, { sections: [{ title: 'Key', fields: [field('private key', { sshKey: { privateKey: '-----BEGIN KEY-----', metadata: { publicKey: 'ssh-ed25519 AAA' } } }), field('public only', { sshKey: { metadata: { publicKey: 'ssh-rsa B' } } })] }] }),
    at('003', { title: 'Has file' }, { notesPlain: 'y', sections: [{ title: '', fields: [field('copy', { file: { fileName: 'a.pdf' } }), field('passkey', { passkey: { rpId: 'x' } })] }] }),
    at('003', { title: 'Old' }, { notesPlain: 'x' }, { state: 'archived' }),
    at('003', { title: 'Gone' }, {}, { state: 'deleted' }),
    at('006', { title: 'Passport scan' }, { documentAttributes: { fileName: 'scan.pdf' } }),
    at('003', { title: 'Huge' }, { notesPlain: 'ż'.repeat(3600) }),
    at('999', { title: 'Odd category', url: '', urls: [{ label: 'only', url: 'https://only' }] }, { notesPlain: 'n' }, { favIndex: 'nope' }),
    { categoryUuid: '003', overview: { title: 'No uuid' }, details: { notesPlain: 'z' } },
  ]
  return zipSync({
    'export.attributes': strToU8(JSON.stringify({ version: 3 })),
    'export.data': strToU8(JSON.stringify({ accounts: [
      { attrs: { accountName: 'Me' }, vaults: [{ attrs: { name: 'Work', type: 'U' }, items }, { attrs: { name: 'Private', type: 'P' }, items: [at('001', { title: 'Mine' }, { loginFields: [{ designation: 'password', value: 'p' }] })] }, { attrs: { name: '', type: 'E' }, items: [] }] },
      { attrs: {}, vaults: [{ attrs: { name: 'Team', type: 'E' }, items: [at('003', { title: 'Team note' }, { notesPlain: 't' })] }, { attrs: { name: 'Other' } }] },
    ] })),
  }, { mtime: new Date('2024-01-01T00:00:00Z') })
}

it('writes and reproduces the shared 1PUX vectors that Vault for Mac parses too', () => {
  const vectors = (archive: Uint8Array): OnePuxVectors => ({
    format: 'vault-onepux-vectors-v1',
    archive: base64urlnopad.encode(archive),
    cases: [false, true].map((includeArchived) => ({ includeArchived, vaults: JSON.parse(JSON.stringify(parseOnePux(archive.slice(), { includeArchived }).vaults)) })),
  })
  if (process.env.VAULT_WRITE_VECTORS === '1') writeFileSync(vectorPath, `${JSON.stringify(vectors(sampleExport()), null, 2)}\n`)
  const stored = JSON.parse(readFileSync(vectorPath, 'utf8')) as OnePuxVectors
  expect(stored).toEqual(vectors(base64urlnopad.decode(stored.archive)))
  expect(vectors(sampleExport()).cases).toEqual(stored.cases)
})
