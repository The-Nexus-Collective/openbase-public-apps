import { templateField, templateOptionLabel } from '../../src/item-types'
import { VaultNotice, vaultMessage } from '../../src/vault-message'
import { VaultCryptoError } from '../../src/crypto/vault'
import { expect, it } from 'vitest'
import { languageContext, languageOf, textFor, titles, type Key } from '../../src/i18n'
import { vaultAccess, vaultSummary } from '../../src/screen'
import { sortedVaults, vaultTitle } from '../../src/navigation'
import { VAULT_COLORS, VAULT_ICONS } from '../../src/sealing'

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
const WITH_SLOTS: Key[] = [
  'sharedVault', 'fromOwner', 'sharedWithMany', 'ownerIs', 'deleteTooLargeFirst', 'checkOwner', 'reEncrypting', 'showMore',
  'removeTitle', 'fingerprintAsk', 'fingerprintMatches', 'lockedIdle', 'stepOf', 'masterHint', 'characters',
  'relocks', 'toImport', 'leftOut', 'newVaultNamed', 'imported', 'alreadyThere', 'preparing', 'importProgress',
  'deletedBy', 'deletedListLimited', 'historyDisplayLimited', 'restoredItem', 'checkOwnerFirst', 'savedBy', 'unreadableMany', 'duplicateBlocked', 'vaultBlocked', 'moveTitle',
  'moveText', 'copyTitle', 'copiedTo', 'movedTo', 'copiedNotRemoved', 'checkOwnerForAll', 'replacedOn',
  'sharedByOn', 'sharedExpiresOn', 'sharedAvailableUntil',
]
const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()

it.each([
  ['de-DE', 'de'],
  ['pl-PL', 'pl'],
  ['nb_NO', 'nb'],
  ['no', 'nb'],
  ['nn-NO', 'nb'],
  ['en-GB', 'en'],
  ['fr-FR', 'en'],
  ['', 'en'],
  [null, 'en'],
  [undefined, 'en'],
])('the locale %s shows Vault in %s', (locale, language) => {
  expect(languageOf(locale)).toBe(language)
})

it('page titles keep the app name Vault and name the vaults in each language, Norwegian under each of its tags', () => {
  expect(titles('vault')).toEqual({ de: 'Vault', pl: 'Vault', nb: 'Vault', no: 'Vault', nn: 'Vault' })
  expect(titles('vaults')).toEqual({ de: 'Tresore', pl: 'Sejfy', nb: 'Hvelv', no: 'Hvelv', nn: 'Hvelv' })
})

it.each(LANGUAGES.filter((l) => l !== 'en'))('every text with a number or a name keeps the same slots in %s as in English', (language) => {
  const en = textFor('en'), other = textFor(language)
  for (const key of WITH_SLOTS) expect([key, slots(other(key))]).toEqual([key, slots(en(key))])
})

const name = (person: string) => ({ bob: 'Bob' })[person] ?? person

it.each([
  ['pl', 'Udostępniono 3 osobom · Jesteś właścicielem', 'Od: Bob · sprawdź, aby otworzyć', 'Sejf udostępniony · Bob'],
  ['nb', 'Delt med 3 personer · Du er eieren', 'Fra Bob · bekreft for å åpne', 'Delt hvelv · Bob'],
  ['de', 'Mit 3 Personen geteilt · Du bist Eigentümer', 'Von Bob · zum Öffnen prüfen', 'Geteilter Tresor · Bob'],
] as const)('the vault list reads in %s', (language, summary, access, title) => {
  const t = textFor(language)
  expect(vaultSummary({ kind: 'shared', owner: 'ann', editors: ['b'], viewers: ['c', 'd'] }, 'ann', name, t)).toBe(summary)
  expect(vaultAccess({ kind: 'shared', owner: 'bob', viewers: ['ann'] }, 'ann', false, name, t)).toBe(access)
  expect(vaultTitle({ id: 'v', kind: 'shared', owner: 'bob' }, {}, name, t)).toBe(title)
})

it.each(LANGUAGES)('every colour and picture a vault can have has a name in %s', (language) => {
  const t = textFor(language)
  const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1)
  for (const color of VAULT_COLORS) expect([color, t(`color${capital(color)}` as Key)]).toEqual([color, expect.stringMatching(/\S/)])
  for (const icon of VAULT_ICONS) expect([icon, t(`icon${capital(icon)}` as Key)]).toEqual([icon, expect.stringMatching(/\S/)])
})

it('an item title or vault name with dollar signs is shown as typed', () => {
  const title = "Bank $$ & $& $' $`"
  expect(textFor('en')('deleteTooLargeFirst', { title })).toBe(`Delete “${title}” before rotating the key: it holds more than 7 KiB of text`)
  expect(textFor('pl')('preparing', { name: title })).toBe(`${title}: przygotowywanie`)
})

it.each(LANGUAGES)('a name that looks like a slot is shown as typed and the real slots still fill in %s', (language) => {
  const line = textFor(language)('importProgress', { name: 'Team {n}', n: 5, total: 10 })
  expect(line).toContain('Team {n}')
  expect(line).toContain('5')
  expect(line).toContain('10')
  expect(line.replace('Team {n}', '')).not.toMatch(/\{\w+\}/)
})

it.each([
  ['en', 'Personal'],
  ['de', 'Persönlich'],
  ['pl', 'Osobisty'],
  ['nb', 'Personlig'],
] as const)('the personal vault, stored as Personal, reads %s as %s, and a name someone chose stays as typed', (language, shown) => {
  const t = textFor(language)
  const label = (n: string) => ({ name: n, avatar: { color: 'blue' as const, icon: 'lock' as const } })
  expect(vaultTitle({ id: 'p', kind: 'personal', owner: 'ann' }, { p: label('Personal') }, name, t)).toBe(shown)
  expect(vaultTitle({ id: 'p', kind: 'personal', owner: 'ann' }, { p: label('Private') }, name, t)).toBe('Private')
  expect(vaultTitle({ id: 's', kind: 'shared', owner: 'ann' }, { s: label('Personal') }, name, t)).toBe('Personal')
})

it('uses the shell language for translations and canonical locale-sensitive comparisons', () => {
  const { t, locale } = languageContext('nb_NO', 'en')
  expect(t('vaults')).toBe('Hvelv')
  expect(locale).toBe('nb-NO')
  const vaults = [{ id: 'a', owner: 'reader', kind: 'shared' as const }, { id: 'z', owner: 'reader', kind: 'shared' as const }]
  const avatar = { color: 'blue' as const, icon: 'lock' as const }
  const labels = { a: { name: 'Ås', avatar }, z: { name: 'Zebra', avatar } }
  expect(sortedVaults(vaults, labels, (x) => x, 'reader', t, locale).map((v) => v.id)).toEqual(['z', 'a'])
})

it('uses singular item and character forms where the language requires it', () => {
  expect(textFor('en')('toImport', { n: 1 })).toBe('1 item to import')
  expect(textFor('en')('toImport', { n: 0 })).toBe('0 items to import')
  expect(textFor('de')('toImport', { n: 1 })).toBe('1 Eintrag zum Importieren')
  expect(textFor('nb')('importProgress', { name: 'Test', n: 1, total: 1 })).toBe('Test: 1 av 1 element')
  expect(textFor('en')('characters', { n: 1 })).toBe('1 character')
})

it('translates template choices but leaves user values and protocol names intact', () => {
  const t = textFor('de')
  const account = templateField('Bank Account', 'accountType')
  expect(templateOptionLabel(account, 'Checking', t)).toBe('Girokonto')
  expect(templateOptionLabel(account, 'Custom', t)).toBe('Custom')
  expect(templateOptionLabel(templateField('Email Account', 'pop_type'), 'IMAP', t)).toBe('IMAP')
})

it('maps action and crypto errors without showing raw diagnostics, and keeps localized details', () => {
  const t = textFor('de')
  expect(vaultMessage({ code: 'forbidden', message: 'raw debug text' }, t)).toBe('Du hast keine Berechtigung für diese Aktion.')
  expect(vaultMessage(new VaultCryptoError('Vault is locked'), t)).toBe('Gesperrt')
  expect(vaultMessage(new Error('raw debug text'), t)).toBe(t('somethingWrong'))
  expect(vaultMessage(new VaultNotice('deleteTooLargeFirst', { title: '{reason} 123' }), t)).toContain('{reason} 123')
})
