import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { importBatches } from '../shared/contacts'
import { EMPTY_CARD, identityKeys, mergeCards, parseCard, splitCards, writeCard, type Card } from '../shared/vcard'

type Failure = { status?: number; code?: string; message?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

async function ownBook(client: ReturnType<typeof createTestClient>): Promise<{ id: string } | undefined> {
  const { books } = await client.action<{ books: { id: string; directory: boolean }[] }>('overview', {})
  return books.find((b) => !b.directory)
}

const card = (patch: Partial<Card>): Card => ({ ...EMPTY_CARD, emails: [], phones: [], addresses: [], urls: [], ...patch })

const PHONE_CARD = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'UID:phone-1',
  'FN:Grace Hopper',
  'N:Hopper;Grace;;;',
  'TEL;TYPE=CELL:+49 170 1234567',
  'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRgABAQAAAQABAAD',
  'X-CUSTOM-FIELD:kept by the phone',
  'END:VCARD',
].join('\r\n')

const OTHER_PROGRAM = [
  'BEGIN:VCARD',
  'VERSION:2.1',
  'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BCrgen;;;',
  'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:J=C3=BCrgen M=C3=BC=',
  'ller',
  'EMAIL;INTERNET;WORK:juergen@example.org',
  'BDAY:--0305',
  'NOTE:Line one\\nline two with a very long text that a program folds across several lines of the',
  '  file',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:4.0',
  'UID:urn:uuid:2',
  'FN:Firma GmbH',
  'ORG:Firma GmbH;Einkauf',
  'TEL;VALUE=uri;TYPE=work:tel:+49-30-1234567',
  'ADR;TYPE=work:;;Hauptstraße 1;Berlin;;10115;Deutschland',
  'END:VCARD',
].join('\r\n')

describe('contacts', () => {
  it('[S1] a card from a phone keeps its photo and custom fields when it is changed here', () => {
    const before = parseCard(PHONE_CARD)
    expect(before.hasPhoto).toBe(true)
    const after = writeCard({ ...before, given: 'Grace B.', phones: [{ type: 'work', value: '+49 30 999999' }] }, PHONE_CARD)
    expect(after).toMatch(/PHOTO;ENCODING=b;TYPE=JPEG:/)
    expect(after).toContain('X-CUSTOM-FIELD:kept by the phone')
    expect(after).toContain('VERSION:3.0')
    const read = parseCard(after)
    expect(read.given).toBe('Grace B.')
    expect(read.phones).toEqual([{ type: 'work', value: '+49 30 999999' }])
    expect(read.fn).toBe('Grace B. Hopper')
    for (const line of after.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })

  it('[S2] merging keeps every address and number of both cards', () => {
    const a = card({ uid: 'a', given: 'Ada', family: 'Lovelace', emails: [{ type: 'work', value: 'ada@example.com' }], phones: [{ type: 'mobile', value: '+49 170 1111111' }] })
    const b = card({ uid: 'b', given: 'Ada', family: 'Lovelace', org: 'Analytical Engines', emails: [{ type: 'home', value: 'ADA@example.com' }, { type: 'home', value: 'ada@home.example' }], phones: [{ type: 'work', value: '0049 170 1111111' }] })
    expect(identityKeys({ name: 'Ada Lovelace', emails: a.emails, phones: a.phones }).some((k) => identityKeys({ name: 'Ada Lovelace', emails: b.emails, phones: b.phones }).includes(k))).toBe(true)
    const m = mergeCards([a, b])
    expect(m.uid).toBe('a')
    expect(m.emails.map((e) => e.value)).toEqual(['ada@example.com', 'ada@home.example'])
    expect(m.phones).toHaveLength(1)
    expect(m.org).toBe('Analytical Engines')
  })

  it('[S3] a file from another program is read with folded lines, quoted-printable text and a birthday without year', () => {
    const cards = splitCards(OTHER_PROGRAM)
    expect(cards).toHaveLength(2)
    const j = parseCard(cards[0]!)
    expect(j.family).toBe('Müller')
    expect(j.given).toBe('Jürgen')
    expect(j.fn).toBe('Jürgen Müller')
    expect(j.emails).toEqual([{ type: 'work', value: 'juergen@example.org' }])
    expect(j.birthday).toBe('--03-05')
    expect(j.note).toBe('Line one\nline two with a very long text that a program folds across several lines of the file')
    const f = parseCard(cards[1]!)
    expect(f.org).toBe('Firma GmbH')
    expect(f.department).toBe('Einkauf')
    expect(f.phones).toEqual([{ type: 'work', value: '+49-30-1234567' }])
    expect(f.addresses[0]).toMatchObject({ street: 'Hauptstraße 1', city: 'Berlin', postcode: '10115', country: 'Deutschland', type: 'work' })
  })

  it('a large import goes in calls under the limits, and a card too large on its own goes without its photo', () => {
    const firm = splitCards(OTHER_PROGRAM)[1]!
    const big = PHONE_CARD.replace('/9j/4AAQSkZJRgABAQAAAQABAAD', 'A'.repeat(500))
    const { batches, withoutPhoto } = importBatches([big, firm, firm, firm], 2, 400)
    expect(withoutPhoto).toBe(1)
    expect(batches.flat()).toHaveLength(4)
    for (const b of batches) {
      expect(b.length).toBeLessThanOrEqual(2)
      expect(b.join('\r\n').length).toBeLessThanOrEqual(400)
    }
    expect(batches[0]![0]).toContain('X-CUSTOM-FIELD')
    expect(batches[0]![0]).not.toContain('PHOTO')
  })

  it('[S4] a birthday without a year stays without a year in vCard 3.0 and 4.0', () => {
    const c = card({ uid: 'b', given: 'Bea', birthday: '--03-05' })
    const v3 = writeCard(c)
    expect(v3).toContain('BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-05')
    expect(parseCard(v3).birthday).toBe('--03-05')
    const v4 = writeCard(c, 'BEGIN:VCARD\r\nVERSION:4.0\r\nUID:b\r\nFN:Bea\r\nEND:VCARD')
    expect(v4).toContain('BDAY:--0305')
    expect(parseCard(v4).birthday).toBe('--03-05')
    const withYear = writeCard({ ...c, birthday: '1990-03-05' }, 'BEGIN:VCARD\r\nVERSION:4.0\r\nUID:b\r\nEND:VCARD')
    expect(withYear).toContain('BDAY:19900305')
    expect(parseCard(withYear).birthday).toBe('1990-03-05')
  })

  it('[S5][S14] favourites, labels and preferences are the person’s own', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const colleague = createTestClient(app, { as: 'colleague' })
    const label = await admin.collection('labels').insert({ person: TEST_PEOPLE.admin.id, name: 'Kunden' })
    const star = await admin.collection('starred').insert({ person: TEST_PEOPLE.admin.id, addressbook: 'book', uid: 'u1' })
    const pref = await admin.collection('prefs').insert({ person: TEST_PEOPLE.admin.id, sortBy: 'last' })
    const labelled = await admin.collection('labelled').insert({ person: TEST_PEOPLE.admin.id, label: label.id, addressbook: 'book', uid: 'u1' })
    const dismissed = await admin.collection('dismissed').insert({ person: TEST_PEOPLE.admin.id, group: 'book|u1\nbook|u2' })
    for (const name of ['labels', 'starred', 'prefs', 'labelled', 'dismissed'] as const) expect(await colleague.collection(name).list()).toEqual([])
    expect((await failure(colleague.collection('labels').update(label.id, { name: 'Mine' }))).status).toBeGreaterThanOrEqual(400)
    expect((await failure(colleague.collection('starred').delete(star.id))).status).toBeGreaterThanOrEqual(400)
    expect((await failure(colleague.collection('prefs').update(pref.id, { sortBy: 'first' }))).status).toBeGreaterThanOrEqual(400)
    expect((await admin.collection('labels').get(label.id))?.name).toBe('Kunden')
    expect((await admin.collection('starred').get(star.id))?.uid).toBe('u1')
    expect((await admin.collection('prefs').get(pref.id))?.sortBy).toBe('last')
    expect((await admin.collection('labelled').get(labelled.id))?.label).toBe(label.id)
    expect((await admin.collection('dismissed').get(dismissed.id))?.group).toBe('book|u1\nbook|u2')
  })

  it('[S6] a contact without name, company, mail address or phone, or with a broken address, is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const empty = await failure(admin.action('save', { book: 'any', card: { given: '  ', emails: [{ type: 'home', value: '' }] } }))
    expect(empty.status).toBe(400)
    expect(String(empty.message)).toMatch(/needs a name/i)
    const broken = await failure(admin.action('save', { book: 'any', card: { given: 'Ada', emails: [{ type: 'home', value: 'not-an-address' }] } }))
    expect(broken.status).toBe(400)
    const date = await failure(admin.action('save', { book: 'any', card: { given: 'Ada', birthday: '5.3.1990' } }))
    expect(date.status).toBe(400)
  })

  it('[S7] address books that are not the person’s cannot be reached', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const foreign = 'book-not-mine'
    const ref = [{ book: foreign, uid: 'x' }]
    for (const call of [
      () => admin.action('list', { book: foreign }),
      () => admin.action('contact', { book: foreign, uid: 'x' }),
      () => admin.action('save', { book: foreign, card: { given: 'Ada' } }),
      () => admin.action('remove', { items: ref }),
      () => admin.action('source', { items: ref }),
      () => admin.action('export', { items: ref }),
      () => admin.action('restore', { items: [{ book: foreign, uid: 'x', vcard: 'BEGIN:VCARD\r\nUID:x\r\nEND:VCARD' }] }),
      () => admin.action('import', { book: foreign, vcards: PHONE_CARD }),
      () => admin.action('merge', { items: [...ref, { book: foreign, uid: 'y' }] }),
      () => admin.action('createBook', { name: '   ' }),
      () => admin.action('label', { items: ref, label: 'label-not-mine', on: true }),
      () => admin.action('deleteLabel', { id: 'label-not-mine' }),
    ]) {
      const f = await failure(call())
      expect(f.status).toBeGreaterThanOrEqual(400)
      expect(f.status).toBeLessThan(500)
    }
  })

  it('[S8] a created contact shows in the list and is gone once deleted', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const mine = await ownBook(admin)
    if (!mine) return
    const created = await admin.action<{ uid: string }>('save', { book: mine.id, card: { given: 'Listed', family: 'Person' } })
    const listed = await admin.action<{ items: { uid: string; name: string }[] }>('list', { query: 'Listed' })
    expect(listed.items.find((r) => r.uid === created.uid)?.name).toBe('Listed Person')
    await admin.action('remove', { items: [{ book: mine.id, uid: created.uid }] })
    const gone = await admin.action<{ items: { uid: string }[] }>('list', { query: 'Listed' })
    expect(gone.items.find((r) => r.uid === created.uid)).toBeUndefined()
  })

  it('[S8] undoing a change brings back the old version of a contact', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const mine = await ownBook(admin)
    if (!mine) return
    const created = await admin.action<{ uid: string; etag: string }>('save', { book: mine.id, card: { given: 'Undo', family: 'Person', birthday: '--07-01' } })
    const refs = [{ book: mine.id, uid: created.uid }]
    const before = await admin.action<{ items: { book: string; uid: string; vcard: string }[] }>('source', { items: refs })
    await admin.action('save', { book: mine.id, uid: created.uid, etag: created.etag, card: { given: 'Undo', family: 'Renamed' } })
    expect((await admin.action<{ card: { family: string; birthday: string } }>('contact', { book: mine.id, uid: created.uid })).card).toMatchObject({ family: 'Renamed', birthday: '' })
    await admin.action('restore', { items: before.items })
    expect((await admin.action<{ card: { family: string; birthday: string } }>('contact', { book: mine.id, uid: created.uid })).card).toMatchObject({ family: 'Person', birthday: '--07-01' })
    await admin.action('remove', { items: refs })
  })

  it('[S8] two cards of the same person show as duplicates', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    expect(Array.isArray((await admin.action<{ items: unknown[] }>('duplicates', {})).items)).toBe(true)
    const mine = await ownBook(admin)
    if (!mine) return
    const one = await admin.action<{ uid: string }>('save', { book: mine.id, card: { given: 'Twin', family: 'Person', emails: [{ type: 'work', value: 'twin@example.com' }] } })
    const two = await admin.action<{ uid: string }>('save', { book: mine.id, card: { given: 'Twin', family: 'Person', phones: [{ type: 'mobile', value: '+49 170 7654321' }] } })
    const dupes = await admin.action<{ items: { rows: { uid: string }[] }[] }>('duplicates', {})
    expect(dupes.items.some((g) => g.rows.some((r) => r.uid === one.uid) && g.rows.some((r) => r.uid === two.uid))).toBe(true)
    await admin.action('remove', { items: [{ book: mine.id, uid: one.uid }, { book: mine.id, uid: two.uid }] })
  })

  it('[S8] an exported contact comes out as its vCard', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const mine = await ownBook(admin)
    if (!mine) return
    const created = await admin.action<{ uid: string }>('save', { book: mine.id, card: { given: 'Export', family: 'Person' } })
    const refs = [{ book: mine.id, uid: created.uid }]
    const exported = await admin.action<{ count: number; vcards: string }>('export', { items: refs })
    expect(exported.count).toBe(1)
    expect(exported.vcards).toContain(`UID:${created.uid}`)
    await admin.action('remove', { items: refs })
  })

  it('[S9] a second label with the same name is refused', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    await admin.collection('labels').insert({ person: TEST_PEOPLE.admin.id, name: 'Familie' })
    const f = await failure(admin.collection('labels').insert({ person: TEST_PEOPLE.admin.id, name: 'Familie' }))
    expect(f.status).toBeGreaterThanOrEqual(400)
    expect(f.status).toBeLessThan(500)
  })

  it('[S10] an older edit does not overwrite a newer version of a contact', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { books } = await admin.action<{ books: { id: string; directory: boolean }[] }>('overview', {})
    const mine = books.find((b) => !b.directory)
    if (!mine) {
      expect((await failure(admin.action('save', { book: 'none', uid: 'x', etag: 'old', card: { given: 'Ada' } }))).status).toBeLessThan(500)
      return
    }
    const c = await admin.action<{ uid: string; etag: string }>('save', { book: mine.id, card: { given: 'Conflict', family: 'Case' } })
    await admin.action('save', { book: mine.id, uid: c.uid, etag: c.etag, card: { given: 'Conflict', family: 'Phone' } })
    const f = await failure(admin.action('save', { book: mine.id, uid: c.uid, etag: c.etag, card: { given: 'Conflict', family: 'Stale' } }))
    expect(f.status).toBe(409)
    expect((await admin.action<{ card: { family: string } }>('contact', { book: mine.id, uid: c.uid })).card.family).toBe('Phone')
    await admin.action('remove', { items: [{ book: mine.id, uid: c.uid }] })
  })

  it('[S11] the workspace directory cannot be changed', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const { books } = await admin.action<{ books: { id: string; directory: boolean }[] }>('overview', {})
    const directory = books.find((b) => b.directory)
    const id = directory?.id ?? 'directory-not-there'
    const ref = { book: id, uid: 'someone' }
    for (const call of [
      () => admin.action('save', { book: id, card: { given: 'Ada' } }),
      () => admin.action('remove', { items: [ref] }),
      () => admin.action('merge', { items: [ref, { book: id, uid: 'other' }] }),
      () => admin.action('import', { book: id, vcards: PHONE_CARD }),
    ]) {
      const f = await failure(call())
      expect(f.status).toBe(directory ? 403 : 404)
    }
  })

  it('[S12] favourites and labels come back with an undone deletion', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const colleague = createTestClient(app, { as: 'colleague' })
    const ref = { book: 'book-s12', uid: 'contact-s12' }
    const label = await admin.collection('labels').insert({ person: TEST_PEOPLE.admin.id, name: 'Projekt S12' })
    await admin.action('star', { items: [ref], on: true })
    await admin.action('label', { items: [ref], label: label.id, on: true })
    const key = `${ref.book}|${ref.uid}`
    const m = await admin.action<{ starred: string[]; links: { label: string; key: string }[] }>('marks', {})
    expect(m.starred).toContain(key)
    expect(m.links).toContainEqual({ label: label.id, key })
    expect((await colleague.action<{ starred: string[] }>('marks', {})).starred).not.toContain(key)
    const refused = await failure(colleague.action('label', { items: [ref], label: label.id, on: false }))
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(refused.status).toBeLessThan(500)
    const { books } = await admin.action<{ books: { id: string; directory: boolean }[] }>('overview', {})
    const mine = books.find((b) => !b.directory)
    if (mine) {
      const c = await admin.action<{ book: string; uid: string }>('save', { book: mine.id, card: { given: 'Marked', family: 'Contact' }, labels: [label.id] })
      await admin.action('star', { items: [c], on: true })
      const saved = await admin.action<{ items: { book: string; uid: string; vcard: string }[] }>('source', { items: [c] })
      const removed = await admin.action<{ marks: unknown[] }>('remove', { items: [c] })
      const after = await admin.action<{ starred: string[] }>('marks', {})
      expect(after.starred).not.toContain(`${c.book}|${c.uid}`)
      await admin.action('restore', { items: saved.items, marks: removed.marks })
      const back = await admin.action<{ starred: string[]; links: { label: string; key: string }[] }>('marks', {})
      expect(back.starred).toContain(`${c.book}|${c.uid}`)
      expect(back.links).toContainEqual({ label: label.id, key: `${c.book}|${c.uid}` })
      await admin.action('remove', { items: [c] })
    }
    await admin.action('star', { items: [ref], on: false })
    expect((await admin.action<{ starred: string[] }>('marks', {})).starred).not.toContain(key)
  })

  it('[S13] a deleted label comes back on the same contacts', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const label = await admin.collection('labels').insert({ person: TEST_PEOPLE.admin.id, name: 'Team S13' })
    const refs = [
      { book: 'b', uid: 'one' },
      { book: 'b', uid: 'two' },
    ]
    await admin.action('label', { items: refs, label: label.id, on: true })
    const gone = await admin.action<{ name: string; items: { book: string; uid: string }[] }>('deleteLabel', { id: label.id })
    expect(gone.name).toBe('Team S13')
    expect(gone.items).toHaveLength(2)
    const between = await admin.action<{ labels: { id: string }[]; links: { label: string }[] }>('marks', {})
    expect(between.labels.find((l) => l.id === label.id)).toBeUndefined()
    expect(between.links.filter((l) => l.label === label.id)).toEqual([])
    const back = await admin.action<{ id: string }>('restoreLabel', { name: gone.name, items: gone.items })
    const after = await admin.action<{ labels: { id: string; name: string }[]; links: { label: string; key: string }[] }>('marks', {})
    expect(after.labels.find((l) => l.id === back.id)?.name).toBe('Team S13')
    expect(after.links.filter((l) => l.label === back.id).map((l) => l.key).sort()).toEqual(['b|one', 'b|two'])
  })
})
