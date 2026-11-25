import { expect, it } from 'vitest'
import { CATEGORIES } from '../../src/import/onepux'
import { textFor } from '../../src/i18n'
import { EMPTY, parseContents } from '../../src/item'
import { tidySections } from '../../src/fields'
import { ITEM_TYPES, cardTypeName, categories, categoryOf, creatable, fieldKey, passwordOnly, primaryField, sectionKey, summary, template, typed, typeIcon, typeName } from '../../src/item-types'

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

it('new item offers Login, Secure Note, Password and every templated type, Software License, Passport, Driver License and Membership last', () => {
  expect(creatable().map((type) => type.name)).toEqual(['Login', 'Secure Note', 'Password', 'Credit Card', 'Server', 'API Credential', 'Wireless Router', 'SSH Key', 'Bank Account', 'Database', 'Identity', 'Email Account', 'Software License', 'Passport', 'Driver License', 'Membership'])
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
      for (const field of section.fields) expect(t(fieldKey(field))).not.toBe(fieldKey(field))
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
  const note = parseContents({ ...EMPTY, kind: 'note', type: 'Medical Record', sections: [{ title: '', fields: [{ label: 'number', value: '1', concealed: false }] }] })
  expect(typed(note)).toBe(note)
  const card = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [{ label: 'number', value: '1', concealed: false, id: 'custom' }] }] })
  expect(typed(card).sections[0]!.fields[0]).toEqual({ label: 'number', value: '1', concealed: false, id: 'custom' })
})

it('a card is listed by brand and last four, and Quick Access copies its number', () => {
  expect(summary(imported([['number', '4242 4242 4242 4242', true]]))).toBe('Visa •••• 4242')
  expect(summary(imported([['type', 'mc', false], ['number', '9999999999999995', true]]))).toBe('Mastercard •••• 9995')
  expect(summary(imported([['type', 'Bankcard', false], ['number', '9999999999999995', true]]))).toBe('Bankcard •••• 9995')
  expect(summary(imported([['cardholder name', 'A. Person', false]]))).toBe('')
  expect(summary({ type: 'Wireless Router', sections: [] })).toBe('')
  expect(primaryField(imported([['cardholder name', 'A. Person', false], ['number', '5555555555554444', true]]))?.value).toBe('5555555555554444')
  expect(primaryField(imported([['number', '', true]]))).toBeUndefined()
})

const shape = (name: string) => template(name, textFor('en')).sections.map((s) => [s.title, s.fields.map((f) => [f.id, f.label, f.kind ?? '', f.concealed])])

it('a new Server, API Credential and Wi-Fi have 1Password’s fields in order, as notes, with passwords concealed', () => {
  expect(['Server', 'API Credential', 'Wireless Router'].map((name) => template(name, textFor('en')).kind)).toEqual(['note', 'note', 'note'])
  expect(shape('Server')).toEqual([
    ['', [['url', 'URL', 'url', false], ['username', 'Username', '', false], ['password', 'Password', 'password', true]]],
    ['Admin console', [['admin_console_url', 'Admin console URL', 'url', false], ['admin_console_username', 'Admin console username', '', false], ['admin_console_password', 'Console password', 'password', true]]],
    ['Hosting provider', [['name', 'Name', '', false], ['website', 'Website', 'url', false], ['support_contact_url', 'Support URL', 'url', false], ['support_contact_phone', 'Support phone', '', false]]],
  ])
  expect(shape('API Credential')).toEqual([
    ['', [['username', 'Username', '', false], ['credential', 'Credential', 'password', true], ['type', 'Type', 'menu', false], ['filename', 'Filename', '', false], ['validFrom', 'Valid from', 'date', false], ['expires', 'Expires', 'date', false], ['hostname', 'Hostname', '', false]]],
  ])
  expect(shape('Wireless Router')).toEqual([
    ['', [['name', 'Base station name', '', false], ['password', 'Base station password', 'password', true], ['server', 'Server / IP address', '', false], ['airport_id', 'AirPort ID', '', false],
      ['network_name', 'Network name', '', false], ['wireless_security', 'Wireless security', 'menu', false], ['wireless_password', 'Wireless network password', 'password', true], ['disk_password', 'Attached storage password', 'password', true]]],
  ])
  expect(template('Wireless Router', textFor('pl')).sections[0]!.fields[6]!.label).toBe('Hasło sieci bezprzewodowej')
})

const older = (type: string, fields: Array<[string, string, boolean]>) => parseContents({ ...EMPTY, kind: 'note', type, sections: [{ title: 'Details', fields: fields.map(([label, value, concealed]) => ({ label, value, concealed })) }] })

it('older imported servers, API credentials and Wi-Fi get kinds and ids from 1Password’s labels, a subtitle and a Quick Access field', () => {
  const wifi = older('Wireless Router', [['base station name', 'Router', false], ['network name', 'Office', false], ['wireless security', 'WPA2 Personal', false], ['wireless network password', 'w1f1-pass', true], ['attached storage password', 'disk', true]])
  expect(typed(wifi).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['name', undefined], ['network_name', undefined], ['wireless_security', 'menu'], ['wireless_password', 'password'], ['disk_password', 'password']])
  expect([summary(wifi), primaryField(wifi)?.value]).toEqual(['Office', 'w1f1-pass'])
  const server = older('Server', [['URL', 'https://db.example', false], ['username', 'root', false], ['password', 'pw', true], ['console password', 'cpw', true]])
  expect(typed(server).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['url', 'url'], ['username', undefined], ['password', 'password'], ['admin_console_password', 'password']])
  expect([summary(server), primaryField(server)?.value]).toEqual(['https://db.example', 'pw'])
  expect(summary(older('Server', [['username', 'root', false]]))).toBe('root')
  const api = older('API Credential', [['hostname', 'api.example', false], ['credential', 'sk-1', true]])
  expect([summary(api), primaryField(api)?.value]).toEqual(['api.example', 'sk-1'])
  expect(summary(older('API Credential', [['credential', 'sk-1', true]]))).toBe('')
})

it('1Password’s card type codes show as names, also on cards imported before, and unknown codes stay as stored', () => {
  expect(['visa', 'mc', 'AMEX', 'discover', 'jcb', 'diners', 'unionpay', 'maestro', 'Mastercard', 'bankcard'].map(cardTypeName))
    .toEqual(['Visa', 'Mastercard', 'American Express', 'Discover', 'JCB', 'Diners Club', 'UnionPay', 'Maestro', 'Mastercard', 'bankcard'])
  const card = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [{ label: 'type', value: 'amex', concealed: false, kind: 'menu', id: 'type' }, { label: 'type', value: 'mc', concealed: false }] }] })
  expect(typed(card).sections[0]!.fields.map((f) => f.value)).toEqual(['American Express', 'mc'])
  const old = parseContents({ ...EMPTY, kind: 'note', type: 'Credit Card', sections: [{ title: '', fields: [{ label: 'type', value: 'diners', concealed: false }] }] })
  expect(typed(old).sections[0]!.fields[0]!.value).toBe('Diners Club')
})

it('a new SSH Key, Bank Account, Database, Identity and Email Account have 1Password’s fields in order, as notes, with secrets concealed', () => {
  expect(['SSH Key', 'Bank Account', 'Database', 'Identity', 'Email Account'].map((name) => template(name, textFor('en')).kind)).toEqual(['note', 'note', 'note', 'note', 'note'])
  expect(shape('SSH Key')).toEqual([
    ['', [['private_key', 'Private key', 'multiline', true], ['public_key', 'Public key', 'multiline', false], ['fingerprint', 'Fingerprint', '', false], ['key_type', 'Key type', '', false]]],
  ])
  expect(shape('Bank Account')).toEqual([
    ['', [['bankName', 'Bank name', '', false], ['owner', 'Name on account', '', false], ['accountType', 'Type', 'menu', false], ['routingNo', 'Routing number', '', false],
      ['accountNo', 'Account number', '', false], ['swift', 'SWIFT', '', false], ['iban', 'IBAN', 'iban', false], ['telephonePin', 'PIN', 'pin', true]]],
    ['Branch information', [['branchPhone', 'Phone', 'phone', false], ['branchAddress', 'Address', '', false]]],
  ])
  expect(shape('Database')).toEqual([
    ['', [['database_type', 'Type', 'menu', false], ['hostname', 'Server', '', false], ['port', 'Port', '', false], ['database', 'Database', '', false], ['username', 'Username', '', false],
      ['password', 'Password', 'password', true], ['sid', 'SID', '', false], ['alias', 'Alias', '', false], ['options', 'Connection options', '', false]]],
  ])
  expect(shape('Identity')).toEqual([
    ['', [['firstname', 'First name', '', false], ['initial', 'Initial', '', false], ['lastname', 'Last name', '', false], ['sex', 'Sex', '', false], ['birthdate', 'Birth date', 'date', false],
      ['occupation', 'Occupation', '', false], ['company', 'Company', '', false], ['department', 'Department', '', false], ['jobtitle', 'Job title', '', false]]],
    ['Address', [['address', 'Address', '', false], ['defphone', 'Default phone', 'phone', false], ['homephone', 'Home', 'phone', false], ['cellphone', 'Mobile', 'phone', false], ['busphone', 'Business', 'phone', false]]],
    ['Internet details', [['username', 'Username', '', false], ['reminderq', 'Reminder question', '', false], ['remindera', 'Reminder answer', '', false], ['email', 'Email', 'email', false], ['website', 'Website', 'url', false]]],
  ])
  expect(shape('Email Account')).toEqual([
    ['', [['pop_type', 'Type', 'menu', false], ['pop_username', 'Username', '', false], ['pop_server', 'Server', '', false], ['pop_port', 'Port number', '', false],
      ['pop_password', 'Password', 'password', true], ['pop_security', 'Security', 'menu', false], ['pop_authentication', 'Auth method', 'menu', false]]],
    ['SMTP', [['smtp_server', 'SMTP server', '', false], ['smtp_port', 'Port number', '', false], ['smtp_username', 'Username', '', false], ['smtp_password', 'Password', 'password', true],
      ['smtp_security', 'Security', 'menu', false], ['smtp_authentication', 'Auth method', 'menu', false]]],
    ['Contact information', [['provider', 'Provider', '', false], ['provider_website', 'Provider’s website', 'url', false], ['phone_local', 'Phone (local)', 'phone', false], ['phone_tollfree', 'Phone (toll free)', 'phone', false]]],
  ])
  expect(template('Bank Account', textFor('de')).sections.map((s) => [s.title, s.fields[0]!.label])).toEqual([['', 'Name der Bank'], ['Filiale', 'Telefon']])
})

it.each(LANGUAGES)('every field and section of every type that can be made has a name in %s', (language) => {
  const t = textFor(language)
  for (const type of creatable()) {
    for (const section of type.sections ?? []) {
      if (section.name) expect(t(sectionKey(section.name))).not.toBe(sectionKey(section.name))
      for (const field of section.fields) expect(t(fieldKey(field))).not.toBe(fieldKey(field))
    }
  }
})

it('older imported SSH keys, bank accounts, databases, identities and email accounts get kinds and ids from 1Password’s labels, a subtitle and a Quick Access field', () => {
  const ssh = older('SSH Key', [['private key', '-----BEGIN KEY-----', true], ['public key', 'ssh-ed25519 AAA', false], ['key type', 'ed25519', false]])
  expect(typed(ssh).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['private_key', 'multiline'], ['public_key', 'multiline'], ['key_type', undefined]])
  expect([summary(ssh), primaryField(ssh)?.value]).toEqual(['ed25519', 'ssh-ed25519 AAA'])
  const bank = older('Bank Account', [['bank name', 'Northwind', false], ['IBAN', 'DE89370400440532013000', false], ['PIN', '4711', true]])
  expect(typed(bank).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['bankName', undefined], ['iban', 'iban'], ['telephonePin', 'pin']])
  expect([summary(bank), primaryField(bank)?.value]).toEqual(['Northwind', 'DE89370400440532013000'])
  const database = older('Database', [['type', 'postgresql', false], ['server', 'db.internal', false], ['password', 'pw', true]])
  expect(typed(database).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['database_type', 'menu'], ['hostname', undefined], ['password', 'password']])
  expect([summary(database), primaryField(database)?.value]).toEqual(['db.internal', 'pw'])
  const identity = older('Identity', [['first name', 'Ada', false], ['birth date', '1815-12-10', false], ['email', 'ada@example.com', false], ['mobile', '+44 20 7946 0000', false]])
  expect(typed(identity).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['firstname', undefined], ['birthdate', 'date'], ['email', 'email'], ['cellphone', 'phone']])
  expect([summary(identity), primaryField(identity)]).toEqual(['ada@example.com', undefined])
  const mail = older('Email Account', [['username', 'walker', false], ['server', 'imap.example.com', false], ['password', 'pw', true], ['SMTP server', 'smtp.example.com', false], ['username', 'walker-out', false], ['password', 'pw2', true]])
  expect(typed(mail).sections[0]!.fields.map((f) => f.id)).toEqual(['pop_username', 'pop_server', 'pop_password', 'smtp_server', 'smtp_username', 'smtp_password'])
  expect([summary(mail), primaryField(mail)?.value]).toEqual(['walker', 'pw'])
})

it('a new Software License, Passport, Driver License and Membership have 1Password’s fields in order, as notes, with the PIN concealed', () => {
  expect(['Software License', 'Passport', 'Driver License', 'Membership'].map((name) => template(name, textFor('en')).kind)).toEqual(['note', 'note', 'note', 'note'])
  expect(shape('Software License')).toEqual([
    ['', [['product_version', 'Version', '', false], ['reg_code', 'License key', 'multiline', false]]],
    ['Customer', [['reg_name', 'Licensed to', '', false], ['reg_email', 'Registered email', 'email', false], ['company', 'Company', '', false]]],
    ['Publisher', [['download_link', 'Download page', 'url', false], ['publisher_name', 'Publisher', '', false], ['publisher_website', 'Website', 'url', false], ['retail_price', 'Retail price', '', false], ['support_email', 'Support email', 'email', false]]],
    ['Order', [['order_date', 'Purchase date', 'date', false], ['order_number', 'Order number', '', false], ['order_total', 'Order total', '', false]]],
  ])
  expect(shape('Passport')).toEqual([
    ['', [['type', 'Type', '', false], ['issuing_country', 'Issuing country', '', false], ['number', 'Number', '', false], ['fullname', 'Full name', '', false], ['sex', 'Sex', '', false],
      ['nationality', 'Nationality', '', false], ['issuing_authority', 'Issuing authority', '', false], ['birthdate', 'Date of birth', 'date', false], ['birthplace', 'Place of birth', '', false],
      ['issue_date', 'Issued on', 'date', false], ['expiry_date', 'Expiry date', 'date', false]]],
  ])
  expect(shape('Driver License')).toEqual([
    ['', [['fullname', 'Full name', '', false], ['address', 'Address', '', false], ['birthdate', 'Date of birth', 'date', false], ['sex', 'Sex', '', false], ['height', 'Height', '', false],
      ['number', 'Number', '', false], ['class', 'License class', '', false], ['conditions', 'Conditions / restrictions', '', false], ['state', 'State', '', false], ['country', 'Country', '', false],
      ['expiry_date', 'Expiry date', 'expiry', false]]],
  ])
  expect(shape('Membership')).toEqual([
    ['', [['org_name', 'Group', '', false], ['website', 'Website', 'url', false], ['phone', 'Telephone', 'phone', false], ['member_name', 'Member name', '', false],
      ['member_since', 'Member since', 'expiry', false], ['expiry_date', 'Expiry date', 'expiry', false], ['membership_no', 'Member ID', '', false], ['pin', 'PIN', 'pin', true]]],
  ])
  expect(template('Passport', textFor('pl')).sections[0]!.fields.map((f) => f.label).slice(1, 4)).toEqual(['Kraj wydania', 'Numer', 'Imię i nazwisko'])
})

it('older imported software licenses, passports, driver licenses and memberships get kinds and ids from 1Password’s labels, a subtitle and a Quick Access field', () => {
  const license = older('Software License', [['version', '2.1', false], ['license key', 'ABCD-1234', false], ['purchase date', '2024-03-01', false]])
  expect(typed(license).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['product_version', undefined], ['reg_code', 'multiline'], ['order_date', 'date']])
  expect([summary(license), primaryField(license)?.value]).toEqual(['2.1', 'ABCD-1234'])
  const passport = older('Passport', [['full name', 'Ada Lovelace', false], ['number', 'P1234567', false], ['expiry date', '2031-04-01', false]])
  expect(typed(passport).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['fullname', undefined], ['number', undefined], ['expiry_date', 'date']])
  expect([summary(passport), primaryField(passport)?.value]).toEqual(['Ada Lovelace', 'P1234567'])
  const license2 = older('Driver License', [['number', 'B072RRE2I55', false], ['expiry date', '08/2030', false], ['state', 'Berlin', false]])
  expect(typed(license2).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['number', undefined], ['expiry_date', 'expiry'], ['state', undefined]])
  expect([summary(license2), primaryField(license2)?.value]).toEqual(['Berlin', 'B072RRE2I55'])
  const member = older('Membership', [['group', 'Climbing Club', false], ['member ID', 'M-42', false], ['PIN', '1234', true]])
  expect(typed(member).sections[0]!.fields.map((f) => [f.id, f.kind])).toEqual([['org_name', undefined], ['membership_no', undefined], ['pin', 'pin']])
  expect([summary(member), primaryField(member)?.value]).toEqual(['Climbing Club', 'M-42'])
})
