import { textFor } from '../../src/strings'
import { vaultMessage } from '../../src/vault-message'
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
    sections: [{ title: 'Login fields', fields: [{ label: 'pin', value: '1234', concealed: true, kind: 'password' }] }, { title: 'Security', fields: [{ label: 'recovery', value: 'r-code', concealed: true, kind: 'password' }, { label: 'hint', value: 'blue', concealed: false }] }],
  })
  expect(vault!.items[0]!.source).toBe(login.uuid)
})

it('maps a standalone password to a login', () => {
  expect(one([item('005', { title: 'Wifi' }, { password: 'secret' })]).vaults[0]!.items[0]!.content).toMatchObject({ kind: 'login', password: 'secret', type: 'Password' })
})

it('keeps a credit card as a typed note with concealed number and readable expiry', () => {
  const card = item('002', { title: 'Visa' }, { sections: [{ title: '', fields: [field('number', { creditCardNumber: '4111111111111111' }), field('verification number', { concealed: '123' }), field('expiry date', { monthYear: 202712 }), field('type', { creditCardType: 'mc' })] }] })
  expect(one([card]).vaults[0]!.items[0]!.content).toMatchObject({
    kind: 'note', type: 'Credit Card',
    sections: [{ title: 'Details', fields: [{ label: 'number', value: '4111111111111111', concealed: true }, { label: 'verification number', value: '123', concealed: true }, { label: 'expiry date', value: '12/2027', concealed: false }, { label: 'type', value: 'Mastercard', concealed: false }] }],
  })
})

it('writes card field kinds and ids from 1Password’s field ids, and does not use card IDs for other categories', () => {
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
      { label: 'type', value: 'Visa', concealed: false, kind: 'menu', id: 'type' },
      { label: 'number', value: '4242424242424242', concealed: true, kind: 'cardNumber', id: 'ccnum' },
      { label: 'verification number', value: '123', concealed: true, kind: 'cvv', id: 'cvv' },
      { label: 'expiry date', value: '08/2028', concealed: false, kind: 'expiry', id: 'expiry' },
      { label: 'valid from', value: '08/2023', concealed: false, kind: 'expiry', id: 'validFrom' },
    ] },
    { title: 'Additional Details', fields: [{ label: 'PIN', value: '0000', concealed: true, kind: 'pin', id: 'pin' }, { label: 'nickname', value: 'blue', concealed: false }] },
  ])
  expect(b!.content.sections[0]!.fields[0]).toEqual({ label: 'number', value: '1', concealed: false })
})

it('maps servers, API credentials and Wi-Fi by 1Password’s field ids, keeps extra one-time passwords as live codes and unknown card types as stored', () => {
  const real = (id: string, title: string, value: Raw) => ({ title, id, value })
  const server = item('110', { title: 'DB' }, { sections: [
    { title: '', name: '', fields: [real('url', 'URL', { string: 'https://db.example' }), real('username', 'username', { string: 'root' }), real('password', 'password', { concealed: 'pw' })] },
    { title: 'Admin Console', name: 'admin_console', fields: [real('admin_console_url', 'admin console URL', { string: 'https://db.example/admin' }), real('admin_console_password', 'console password', { concealed: 'cpw' })] },
    { title: 'Hosting Provider', name: 'hosting_provider_details', fields: [real('name', 'name', { string: 'Host Inc.' }), real('support_contact_url', 'support URL', { string: 'https://host/help' })] },
    { title: 'Extra', fields: [real('totp1', 'one-time password', { totp: 'JBSWY3DPEHPK3PXP' }), real('totp2', 'backup code', { totp: 'GEZDGNBV' })] },
  ] })
  const api = item('112', { title: 'Token' }, { sections: [{ title: '', fields: [real('username', 'username', { string: 'bot' }), real('credential', 'credential', { concealed: 'sk-1' }), real('type', 'type', { menu: 'jwt' }), real('expires', 'expires', { date: 1932811260 }), real('hostname', 'hostname', { string: 'api.example' })] }] })
  const wifi = item('109', { title: 'Office' }, { sections: [{ title: '', fields: [real('name', 'base station name', { string: 'Router' }), real('network_name', 'network name', { string: 'Office' }), real('wireless_security', 'wireless security', { menu: 'WPA' }), real('wireless_password', 'wireless network password', { concealed: 'w1f1' }), real('disk_password', 'attached storage password', { concealed: 'disk' })] }] })
  const card = item('002', { title: 'Odd' }, { sections: [{ title: '', fields: [real('type', 'type', { creditCardType: 'bankcard' })] }] })
  const [a, b, c, d] = one([server, api, wifi, card]).vaults[0]!.items.map((i) => i.content)
  expect(a!.sections).toEqual([
    { title: 'Details', fields: [{ label: 'URL', value: 'https://db.example', concealed: false, kind: 'url', id: 'url' }, { label: 'username', value: 'root', concealed: false, id: 'username' }, { label: 'password', value: 'pw', concealed: true, kind: 'password', id: 'password' }] },
    { title: 'Admin Console', fields: [{ label: 'admin console URL', value: 'https://db.example/admin', concealed: false, kind: 'url', id: 'admin_console_url' }, { label: 'console password', value: 'cpw', concealed: true, kind: 'password', id: 'admin_console_password' }] },
    { title: 'Hosting Provider', fields: [{ label: 'name', value: 'Host Inc.', concealed: false, id: 'name' }, { label: 'support URL', value: 'https://host/help', concealed: false, kind: 'url', id: 'support_contact_url' }] },
    { title: 'Extra', fields: [{ label: 'backup code', value: 'GEZDGNBV', concealed: true, kind: 'otp' }] },
  ])
  expect([a!.kind, a!.type, a!.totp, a!.username, a!.password]).toEqual(['note', 'Server', 'JBSWY3DPEHPK3PXP', '', ''])
  expect(b!.sections[0]!.fields).toEqual([
    { label: 'username', value: 'bot', concealed: false, id: 'username' }, { label: 'credential', value: 'sk-1', concealed: true, kind: 'password', id: 'credential' },
    { label: 'type', value: 'jwt', concealed: false, kind: 'menu', id: 'type' }, { label: 'expires', value: '2031-04-01', concealed: false, kind: 'date', id: 'expires' }, { label: 'hostname', value: 'api.example', concealed: false, id: 'hostname' },
  ])
  expect(c!.sections[0]!.fields.map((f) => [f.id, f.kind, f.concealed])).toEqual([['name', undefined, false], ['network_name', undefined, false], ['wireless_security', 'menu', false], ['wireless_password', 'password', true], ['disk_password', 'password', true]])
  expect(d!.sections[0]!.fields[0]!.value).toBe('bankcard')
})

it('keeps identity dates, addresses, emails and SSH keys', () => {
  const identity = item('004', { title: 'Me' }, { sections: [{ title: 'Identity', fields: [field('birth date', { date: 946684800 }), field('address', { address: { street: '1 Main', city: 'Town', zip: '00-001', country: 'pl', state: '' } }), field('email', { email: { email_address: 'me@x', provider: null } })] }] })
  const ssh = item('114', { title: 'Server key' }, { sections: [{ title: '', fields: [field('private key', { sshKey: { privateKey: '-----BEGIN KEY-----', metadata: { publicKey: 'ssh-ed25519 AAA', fingerprint: 'SHA256:x' } } })] }] })
  const [a, b] = one([identity, ssh]).vaults[0]!.items
  expect(a!.content.sections[0]!.fields).toEqual([
    { label: 'birth date', value: '2000-01-01', concealed: false, kind: 'date' },
    { label: 'address', value: '1 Main, Town, 00-001, pl', concealed: false, kind: 'address', id: 'address' },
    { label: 'email', value: 'me@x', concealed: false, kind: 'email', id: 'email' },
  ])
  expect(b!.content).toMatchObject({ type: 'SSH Key', sections: [{ fields: [
    { label: 'private key', value: '-----BEGIN KEY-----', concealed: true },
    { label: 'public key', value: 'ssh-ed25519 AAA', concealed: false, kind: 'multiline', id: 'public_key' },
    { label: 'fingerprint', value: 'SHA256:x', concealed: false, id: 'fingerprint' },
  ] }] })
})

it('maps SSH keys, bank accounts, databases, identities and email accounts by 1Password’s field ids, with dates, IBANs, emails and phones typed', () => {
  const real = (id: string, title: string, value: Raw) => ({ title, id, value })
  const ssh = item('114', { title: 'Deploy key' }, { sections: [{ title: '', fields: [real('private_key', 'private key', { sshKey: { privateKey: '-----BEGIN KEY-----', metadata: { privateKey: '-----BEGIN KEY-----', publicKey: 'ssh-ed25519 AAA', fingerprint: 'SHA256:x', keyType: 'ed25519' } } })] }] })
  const bank = item('101', { title: 'Household' }, { sections: [
    { title: '', fields: [real('bankName', 'bank name', { string: 'Northwind' }), real('accountType', 'type', { menu: 'checking' }), real('iban', 'IBAN', { string: 'DE89370400440532013000' }), real('telephonePin', 'PIN', { concealed: '4711' })] },
    { title: 'Branch Information', name: 'branchInfo', fields: [real('branchPhone', 'phone', { phone: '+49 30 1234' }), real('branchAddress', 'address', { string: 'Main St 1' })] },
  ] })
  const database = item('102', { title: 'Orders' }, { sections: [{ title: '', fields: [real('database_type', 'type', { menu: 'postgresql' }), real('hostname', 'server', { string: 'db.internal' }), real('port', 'port', { string: '5432' }), real('password', 'password', { concealed: 'pw' })] }] })
  const identity = item('004', { title: 'Me' }, { sections: [
    { title: 'Identification', name: 'name', fields: [real('firstname', 'first name', { string: 'Ada' }), real('birthdate', 'birth date', { date: 946684800 })] },
    { title: 'Address', name: 'address', fields: [real('address', 'address', { address: { street: '1 Main', city: 'Town', zip: '00-001', country: 'pl', state: '' } }), real('cellphone', 'mobile', { phone: '+48 600 100 200' })] },
    { title: 'Internet Details', name: 'internet', fields: [real('email', 'email', { email: { email_address: 'ada@example.com', provider: null } })] },
  ] })
  const mail = item('111', { title: 'Mail' }, { sections: [
    { title: '', fields: [real('pop_type', 'type', { menu: 'imap' }), real('pop_username', 'username', { string: 'walker' }), real('pop_server', 'server', { string: 'imap.example.com' }), real('pop_password', 'password', { concealed: 'pw' })] },
    { title: 'SMTP', name: 'SMTP', fields: [real('smtp_server', 'SMTP server', { string: 'smtp.example.com' }), real('smtp_password', 'password', { concealed: 'pw2' })] },
    { title: 'Contact Information', name: 'Contact Information', fields: [real('provider_website', 'provider\'s website', { string: 'https://mail.example.com' }), real('phone_local', 'phone (local)', { string: '123 456' })] },
  ] })
  const [a, b, c, d, e] = one([ssh, bank, database, identity, mail]).vaults[0]!.items.map((i) => i.content)
  const ids = (content: typeof a) => content!.sections.map((section) => section.fields.map((f) => [f.id, f.kind, f.concealed]))
  expect(a!.sections[0]!.fields).toEqual([
    { label: 'private key', value: '-----BEGIN KEY-----', concealed: true, kind: 'multiline', id: 'private_key' },
    { label: 'public key', value: 'ssh-ed25519 AAA', concealed: false, kind: 'multiline', id: 'public_key' },
    { label: 'fingerprint', value: 'SHA256:x', concealed: false, id: 'fingerprint' },
    { label: 'key type', value: 'ed25519', concealed: false, id: 'key_type' },
  ])
  expect(ids(b)).toEqual([[['bankName', undefined, false], ['accountType', 'menu', false], ['iban', 'iban', false], ['telephonePin', 'pin', true]], [['branchPhone', 'phone', false], ['branchAddress', undefined, false]]])
  expect(ids(c)).toEqual([[['database_type', 'menu', false], ['hostname', undefined, false], ['port', undefined, false], ['password', 'password', true]]])
  expect(d!.sections.map((section) => section.fields.map((f) => [f.id, f.kind, f.value]))).toEqual([
    [['firstname', undefined, 'Ada'], ['birthdate', 'date', '2000-01-01']],
    [['address', 'address', '1 Main, Town, 00-001, pl'], ['cellphone', 'phone', '+48 600 100 200']],
    [['email', 'email', 'ada@example.com']],
  ])
  expect(ids(e)).toEqual([
    [['pop_type', 'menu', false], ['pop_username', undefined, false], ['pop_server', undefined, false], ['pop_password', 'password', true]],
    [['smtp_server', undefined, false], ['smtp_password', 'password', true]],
    [['provider_website', 'url', false], ['phone_local', 'phone', false]],
  ])
  expect([a, b, c, d, e].map((content) => [content!.kind, content!.type])).toEqual([['note', 'SSH Key'], ['note', 'Bank Account'], ['note', 'Database'], ['note', 'Identity'], ['note', 'Email Account']])
})

it('maps software licenses, passports, driver licenses and memberships by 1Password’s field ids, with dates and month-year expiries typed', () => {
  const real = (id: string, title: string, value: Raw) => ({ title, id, value })
  const license = item('100', { title: 'Editor' }, { sections: [
    { title: '', fields: [real('product_version', 'version', { string: '2.1' }), real('reg_code', 'license key', { string: 'ABCD-1234' })] },
    { title: 'Order', name: 'order', fields: [real('order_date', 'purchase date', { date: 946684800 })] },
  ] })
  const passport = item('106', { title: 'Passport' }, { sections: [{ title: '', fields: [real('number', 'number', { string: 'P1234567' }), real('expiry_date', 'expiry date', { date: 1932811260 })] }] })
  const driver = item('103', { title: 'Licence' }, { sections: [{ title: '', fields: [real('number', 'number', { string: 'B07' }), real('expiry_date', 'expiry date', { monthYear: 203008 })] }] })
  const member = item('105', { title: 'Club' }, { sections: [{ title: '', fields: [real('org_name', 'group', { string: 'Climbing Club' }), real('member_since', 'member since', { monthYear: 201905 }), real('pin', 'PIN', { concealed: '1234' })] }] })
  const [a, b, c, d] = one([license, passport, driver, member]).vaults[0]!.items.map((i) => i.content)
  const ids = (content: typeof a) => content!.sections.map((section) => section.fields.map((f) => [f.id, f.kind, f.value]))
  expect(ids(a)).toEqual([[['product_version', undefined, '2.1'], ['reg_code', 'multiline', 'ABCD-1234']], [['order_date', 'date', '2000-01-01']]])
  expect(ids(b)).toEqual([[['number', undefined, 'P1234567'], ['expiry_date', 'date', '2031-04-01']]])
  expect(ids(c)).toEqual([[['number', undefined, 'B07'], ['expiry_date', 'expiry', '08/2030']]])
  expect(ids(d)).toEqual([[['org_name', undefined, 'Climbing Club'], ['member_since', 'expiry', '05/2019'], ['pin', 'pin', '1234']]])
  expect([a, b, c, d].map((content) => [content!.kind, content!.type])).toEqual([['note', 'Software License'], ['note', 'Passport'], ['note', 'Driver License'], ['note', 'Membership']])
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
    at('110', { title: 'Database server' }, { sections: [{ title: '', fields: [{ title: 'URL', id: 'url', value: { string: 'https://db.example' } }, { title: 'username', id: 'username', value: { string: 'root' } }, { title: 'password', id: 'password', value: { concealed: 'pw' } }] }, { title: 'Admin Console', name: 'admin_console', fields: [{ title: 'console password', id: 'admin_console_password', value: { concealed: 'cpw' } }] }] }),
    at('112', { title: 'Deploy token' }, { sections: [{ title: '', fields: [{ title: 'credential', id: 'credential', value: { concealed: 'sk-1' } }, { title: 'type', id: 'type', value: { menu: 'jwt' } }, { title: 'expires', id: 'expires', value: { date: 1932811260 } }, { title: 'hostname', id: 'hostname', value: { string: 'api.example' } }] }] }),
    at('109', { title: 'Office Wi-Fi' }, { sections: [{ title: '', fields: [{ title: 'network name', id: 'network_name', value: { string: 'Office' } }, { title: 'wireless security', id: 'wireless_security', value: { menu: 'WPA' } }, { title: 'wireless network password', id: 'wireless_password', value: { concealed: 'w1f1' } }] }] }),
    at('101', { title: 'Household account' }, { sections: [{ title: '', fields: [{ title: 'bank name', id: 'bankName', value: { string: 'Northwind' } }, { title: 'IBAN', id: 'iban', value: { string: 'DE89370400440532013000' } }, { title: 'PIN', id: 'telephonePin', value: { concealed: '4711' } }] }, { title: 'Branch Information', name: 'branchInfo', fields: [{ title: 'phone', id: 'branchPhone', value: { phone: '+49 30 1234' } }] }] }),
    at('102', { title: 'Orders database' }, { sections: [{ title: '', fields: [{ title: 'type', id: 'database_type', value: { menu: 'postgresql' } }, { title: 'server', id: 'hostname', value: { string: 'db.internal' } }, { title: 'password', id: 'password', value: { concealed: 'pw' } }] }] }),
    at('111', { title: 'Mail account' }, { sections: [{ title: '', fields: [{ title: 'username', id: 'pop_username', value: { string: 'walker' } }, { title: 'password', id: 'pop_password', value: { concealed: 'pw' } }] }, { title: 'SMTP', name: 'SMTP', fields: [{ title: 'SMTP server', id: 'smtp_server', value: { string: 'smtp.example.com' } }] }] }),
    at('004', { title: 'Ada' }, { sections: [{ title: 'Identification', name: 'name', fields: [{ title: 'birth date', id: 'birthdate', value: { date: 946684800 } }] }, { title: 'Internet Details', name: 'internet', fields: [{ title: 'email', id: 'email', value: { email: { email_address: 'ada@example.com' } } }] }] }),
    at('114', { title: 'Deploy key' }, { sections: [{ title: '', fields: [{ title: 'private key', id: 'private_key', value: { sshKey: { privateKey: '-----BEGIN KEY-----', metadata: { publicKey: 'ssh-ed25519 AAA', fingerprint: 'SHA256:x', keyType: 'ed25519' } } } }] }] }),
    at('100', { title: 'Editor licence' }, { sections: [{ title: '', fields: [{ title: 'license key', id: 'reg_code', value: { string: 'ABCD-1234' } }] }, { title: 'Order', name: 'order', fields: [{ title: 'purchase date', id: 'order_date', value: { date: 946684800 } }] }] }),
    at('106', { title: 'Travel passport' }, { sections: [{ title: '', fields: [{ title: 'number', id: 'number', value: { string: 'P1234567' } }, { title: 'expiry date', id: 'expiry_date', value: { date: 1932811260 } }] }] }),
    at('103', { title: 'Driving licence' }, { sections: [{ title: '', fields: [{ title: 'number', id: 'number', value: { string: 'B07' } }, { title: 'expiry date', id: 'expiry_date', value: { monthYear: 203008 } }] }] }),
    at('105', { title: 'Climbing club' }, { sections: [{ title: '', fields: [{ title: 'member ID', id: 'membership_no', value: { string: 'M-42' } }, { title: 'PIN', id: 'pin', value: { concealed: '1234' } }] }] }),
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

it('localizes a generated import report without changing export names or values', () => {
  const t = textFor('pl')
  const rows = [
    item('006', { title: 'Untouched document name' }),
    item('003', {}, { notesPlain: 'Untouched note' }),
  ]
  const [vault] = parseOnePux(pux([{ name: 'Me', vaults: [{ name: 'My vault', type: 'P', items: rows }] }]), { includeArchived: false, t }).vaults
  expect(vault?.name).toBe('My vault')
  expect(vault?.skipped).toEqual([{ title: 'Untouched document name', reason: 'Dokumenty nie są importowane.' }])
  expect(vault?.items[0]?.content).toMatchObject({ title: 'Bez tytułu', notes: 'Untouched note' })
  try { parseOnePux(strToU8('not a zip'), { includeArchived: false, t }) }
  catch (error) { expect(vaultMessage(error, t)).toBe('Ten plik nie jest eksportem z 1Password (1PUX).'); return }
  expect.unreachable('invalid import should fail')
})
