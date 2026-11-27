import { createWorker, defineAction, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition } from '@openbase/app-sdk'
import app from '../openbase.app'
import { MAX_IMPORT, MAX_IMPORT_CHARS, rowKey, type Book, type Detail, type DuplicateGroup, type Row } from '../shared/contacts'
import * as marks from './marks'
import { displayName, EMPTY_CARD, identityKeys, mergeCards, parseCard, splitCards, TYPES, writeCard, type Card } from '../shared/vcard'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type RawContact = Awaited<ReturnType<Ctx['contacts']['list']>>[number]

const PER_BOOK = 1000
const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

async function books(ctx: Ctx): Promise<Book[]> {
  const raw = await ctx.contacts.addressbooks()
  const defaults = raw.filter((b) => b.isDefault && !b.readOnly)
  const ownAccount = defaults.length === 1 ? defaults[0]!.account : (raw.find((b) => !b.readOnly)?.account ?? null)
  return raw
    .map((b) => ({ id: b.id, name: b.name, account: b.account, accountName: b.accountName, isDefault: b.isDefault, directory: b.readOnly, own: !b.readOnly && b.account === ownAccount }))
    .sort((a, b) => Number(a.directory) - Number(b.directory) || Number(b.own) - Number(a.own) || Number(b.isDefault) - Number(a.isDefault) || a.accountName.localeCompare(b.accountName) || a.name.localeCompare(b.name))
}

/** The OS lists at most 1000 contacts per call, so each address book is read on its own. */
async function listBooks(ctx: Ctx, ids: string[], query?: string): Promise<{ items: RawContact[]; truncated: boolean }> {
  const parts = await Promise.all(ids.map((addressbook) => ctx.contacts.list({ addressbook, ...(query ? { query } : {}), limit: PER_BOOK })))
  const items = parts.flat().sort((a, b) => a.name.localeCompare(b.name))
  return { items, truncated: parts.some((p) => p.length >= PER_BOOK) }
}

async function bookOf(ctx: Ctx, id: string, write = false): Promise<Book> {
  const b = (await books(ctx)).find((x) => x.id === id)
  if (!b) throw new OpenBaseError(404, 'not_found', 'No such address book')
  if (write && b.directory) throw new OpenBaseError(403, 'forbidden', 'The workspace directory is kept by the OS and cannot be changed')
  return b
}

function toRow(c: RawContact): Row {
  const name = c.name || c.org || c.emails[0]?.value || c.phones[0]?.value || ''
  return {
    key: rowKey(c.addressbook, c.uid),
    book: c.addressbook,
    uid: c.uid,
    name,
    org: c.org,
    title: c.title,
    email: c.emails[0]?.value ?? '',
    phone: c.phones[0]?.value ?? '',
    emails: c.emails.map((e) => e.value),
    phones: c.phones.map((p) => p.value),
    readOnly: c.readOnly,
  }
}

function str(v: unknown, max: number, what: string): string {
  if (v == null) return ''
  if (typeof v !== 'string' || v.length > max) throw new OpenBaseError(400, 'invalid', `${what} must be a text of at most ${max} characters`)
  return v
}

function typed(v: unknown, what: string, check?: (value: string) => void) {
  if (v == null) return []
  if (!Array.isArray(v) || v.length > 50) throw new OpenBaseError(400, 'invalid', `${what} must be a list of at most 50 entries`)
  return v.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const type = str(o.type, 20, `${what} type`) || 'other'
    if (!(TYPES as readonly string[]).includes(type)) throw new OpenBaseError(400, 'invalid', `${what} type is one of ${TYPES.join(', ')}`)
    const value = str(o.value, 500, what).trim()
    if (value && check) check(value)
    return { type, value }
  })
}

/** Checks the card the screens send. */
function cardInput(raw: unknown): Omit<Card, 'uid' | 'fn' | 'hasPhoto'> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new OpenBaseError(400, 'invalid', 'card must be an object')
  const r = raw as Record<string, unknown>
  const birthday = str(r.birthday, 10, 'birthday').trim()
  if (birthday && !/^(\d{4}|-)-\d{2}-\d{2}$/.test(birthday)) throw new OpenBaseError(400, 'invalid', 'birthday is YYYY-MM-DD, or --MM-DD without a year')
  const addresses = r.addresses == null ? [] : Array.isArray(r.addresses) && r.addresses.length <= 20 ? r.addresses : null
  if (!addresses) throw new OpenBaseError(400, 'invalid', 'addresses must be a list of at most 20 entries')
  const card = {
    prefix: str(r.prefix, 50, 'prefix'),
    given: str(r.given, 200, 'given name'),
    middle: str(r.middle, 200, 'middle name'),
    family: str(r.family, 200, 'family name'),
    suffix: str(r.suffix, 50, 'suffix'),
    nickname: str(r.nickname, 200, 'nickname'),
    org: str(r.org, 300, 'organisation'),
    department: str(r.department, 300, 'department'),
    title: str(r.title, 300, 'job title'),
    emails: typed(r.emails, 'email', (v) => {
      if (!ADDRESS.test(v)) throw new OpenBaseError(400, 'invalid', `${v} is not a mail address`)
    }),
    phones: typed(r.phones, 'phone', (v) => {
      if (!/^[+\d][\d\s()./-]{2,40}$/.test(v)) throw new OpenBaseError(400, 'invalid', `${v} is not a phone number`)
    }),
    addresses: addresses.map((x) => {
      const o = (x ?? {}) as Record<string, unknown>
      const type = str(o.type, 20, 'address type') || 'other'
      if (!['home', 'work', 'other'].includes(type)) throw new OpenBaseError(400, 'invalid', 'address type is home, work or other')
      return { type, street: str(o.street, 500, 'street'), city: str(o.city, 200, 'city'), region: str(o.region, 200, 'region'), postcode: str(o.postcode, 40, 'postcode'), country: str(o.country, 200, 'country') }
    }),
    urls: typed(r.urls, 'website', (v) => {
      if (!/^(https?:\/\/)?[^\s]+\.[^\s]+$/i.test(v)) throw new OpenBaseError(400, 'invalid', `${v} is not a web address`)
    }).map((u) => ({ ...u, value: /^https?:\/\//i.test(u.value) ? u.value : `https://${u.value}` })),
    birthday,
    note: str(r.note, 10_000, 'note'),
  }
  if (!displayName({ ...card, fn: '' })) throw new OpenBaseError(400, 'invalid', 'A contact needs a name, a company, a mail address or a phone number')
  return card
}

function conflict(err: unknown): never {
  const e = err as { status?: number; code?: string }
  if (e?.status === 409 || e?.code === 'conflict') throw new OpenBaseError(409, 'conflict', 'The contact changed in the meantime; open it again')
  throw err
}

const overview = defineAction(app, { description: "The person's address books: their own, those of shared accounts they belong to, and the workspace directory", effect: 'read', input: {} }, async (_input, ctx) => {
  return { books: await books(ctx) }
})

const list = defineAction(
  app,
  {
    description: 'Contacts ordered by name, from all address books or one; `query` matches name, company, addresses and numbers; at most 1000 per address book (`truncated`). The workspace directory only when asked for',
    effect: 'read',
    input: {
      book: f.string({ maxLength: 200, description: 'One address book; default all except the directory' }),
      query: f.string({ maxLength: 200 }),
      directory: f.boolean({ description: 'Include the workspace directory' }),
    },
  },
  async (input, ctx) => {
    const all = await books(ctx)
    if (input.book && !all.some((b) => b.id === input.book)) throw new OpenBaseError(404, 'not_found', 'No such address book')
    const ids = input.book ? [input.book] : all.filter((b) => input.directory || !b.directory).map((b) => b.id)
    const r = await listBooks(ctx, ids, input.query?.trim() || undefined)
    return { items: r.items.map(toRow), truncated: r.truncated }
  },
)

const contact = defineAction(
  app,
  { description: 'One contact with all its fields', effect: 'read', input: { book: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }) } },
  async (input, ctx): Promise<Detail> => {
    const [, c] = await Promise.all([bookOf(ctx, input.book), ctx.contacts.get(input.book, input.uid)])
    return { book: input.book, uid: input.uid, etag: c.etag, readOnly: c.readOnly, card: { ...parseCard(c.vcard), uid: input.uid } }
  },
)

const save = defineAction(
  app,
  {
    description: 'Creates a contact or changes one; `moveTo` moves it to another address book. Fields: prefix, given, middle, family, suffix, nickname, org, department, title, emails/phones/urls [{type, value}], addresses [{type, street, city, region, postcode, country}], birthday, note',
    effect: 'write',
    input: {
      book: f.string({ required: true, maxLength: 200, description: 'Address book id from the overview' }),
      uid: f.string({ maxLength: 300, description: 'The contact to change; without it a new one' }),
      etag: f.string({ maxLength: 200, description: 'Version the person changed; a newer one is not overwritten' }),
      card: f.json({ required: true, description: 'The contact fields' }),
      moveTo: f.string({ maxLength: 200, description: 'Another address book to move the contact to' }),
      labels: f.json({ description: 'Label ids the contact carries afterwards, all others are taken off; leave out to keep them' }),
    },
  },
  async (input, ctx) => {
    const fields = cardInput(input.card)
    const labels = input.labels == null ? null : Array.isArray(input.labels) && input.labels.length <= 200 && input.labels.every((l) => typeof l === 'string') ? (input.labels as string[]) : null
    if (input.labels != null && !labels) throw new OpenBaseError(400, 'invalid', 'labels must be a list of label ids')
    if (labels) await marks.checkLabels(ctx, labels)
    await bookOf(ctx, input.book, true)
    const target = input.moveTo && input.moveTo !== input.book ? await bookOf(ctx, input.moveTo, true) : null
    let existing: string | undefined
    let etag = input.etag
    if (input.uid) {
      const c = await ctx.contacts.get(input.book, input.uid)
      if (input.etag && c.etag !== input.etag) throw new OpenBaseError(409, 'conflict', 'The contact changed in the meantime; open it again')
      existing = c.vcard
      etag = c.etag
    }
    const uid = input.uid ?? crypto.randomUUID()
    const before = existing ? parseCard(existing) : null
    const vcard = writeCard({ ...EMPTY_CARD, ...fields, uid, fn: '', hasPhoto: before?.hasPhoto ?? false }, existing)
    let saved: { book: string; uid: string; etag: string }
    try {
      if (target) {
        const r = await ctx.contacts.put({ addressbook: target.id, uid, vcard })
        if (input.uid) await ctx.contacts.remove(input.book, input.uid)
        saved = { book: target.id, uid: r.uid, etag: r.etag }
      } else {
        const r = await ctx.contacts.put({ addressbook: input.book, uid, vcard, ...(input.uid && etag ? { ifMatch: etag } : {}) })
        saved = { book: input.book, uid: r.uid, etag: r.etag }
      }
    } catch (err) {
      conflict(err)
    }
    if (input.uid && target) await marks.carry(ctx, [{ book: input.book, uid: input.uid }], saved)
    if (labels) await marks.setLabelsOf(ctx, saved, labels)
    return saved
  },
)

const remove = defineAction(
  app,
  { description: 'Deletes contacts from their address books, with their favourite marks and labels (returned as `marks` for undo)', effect: 'write', input: { items: f.json({ required: true, description: '[{book, uid}] of the contacts, at most 500' }) } },
  async (input, ctx) => {
    const items = pairs(input.items)
    const all = await books(ctx)
    for (const it of items) {
      const b = all.find((x) => x.id === it.book)
      if (!b) throw new OpenBaseError(404, 'not_found', 'No such address book')
      if (b.directory) throw new OpenBaseError(403, 'forbidden', 'The workspace directory cannot be changed')
    }
    for (const it of items) await ctx.contacts.remove(it.book, it.uid)
    return { removed: items.length, marks: await marks.forget(ctx, items) }
  },
)

function pairs(raw: unknown): { book: string; uid: string }[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 500) throw new OpenBaseError(400, 'invalid', 'items must be 1 to 500 contacts')
  return raw.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    if (typeof o.book !== 'string' || typeof o.uid !== 'string' || !o.book || !o.uid || o.book.length > 200 || o.uid.length > 300) throw new OpenBaseError(400, 'invalid', 'each item needs book and uid')
    return { book: o.book, uid: o.uid }
  })
}

const source = defineAction(
  app,
  { description: 'The stored vCards of contacts, to undo a change or a deletion', effect: 'read', input: { items: f.json({ required: true, description: '[{book, uid}]' }) } },
  async (input, ctx) => {
    const items = pairs(input.items)
    const all = await books(ctx)
    if (items.some((it) => !all.some((b) => b.id === it.book))) throw new OpenBaseError(404, 'not_found', 'No such address book')
    const out: { book: string; uid: string; vcard: string }[] = []
    for (const it of items) {
      const c = await ctx.contacts.get(it.book, it.uid).catch(() => null)
      if (c) out.push({ book: it.book, uid: it.uid, vcard: c.vcard })
    }
    return { items: out }
  },
)

const restore = defineAction(
  app,
  {
    description: 'Puts contacts back exactly as they were, e.g. to undo a change, a deletion or a merge; contacts created since are removed when `drop` names them',
    effect: 'write',
    input: {
      items: f.json({ required: true, description: '[{book, uid, vcard}]' }),
      drop: f.json({ description: '[{book, uid}] to delete' }),
      marks: f.json({ description: 'Favourite marks and labels to put back, as `remove` returned them' }),
    },
  },
  async (input, ctx) => {
    if (!Array.isArray(input.items) || input.items.length > 500) throw new OpenBaseError(400, 'invalid', 'items must be at most 500 contacts')
    const all = await books(ctx)
    const writable = (id: string) => {
      const b = all.find((x) => x.id === id)
      if (!b) throw new OpenBaseError(404, 'not_found', 'No such address book')
      if (b.directory) throw new OpenBaseError(403, 'forbidden', 'The workspace directory cannot be changed')
    }
    const items = (input.items as unknown[]).map((x) => {
      const o = (x ?? {}) as Record<string, unknown>
      if (typeof o.book !== 'string' || typeof o.uid !== 'string' || typeof o.vcard !== 'string' || o.vcard.length > 1_000_000 || !/^BEGIN:VCARD/i.test(o.vcard.trim())) throw new OpenBaseError(400, 'invalid', 'each item needs book, uid and a vCard')
      writable(o.book)
      return { book: o.book, uid: o.uid, vcard: o.vcard }
    })
    const drop = input.drop == null ? [] : pairs(input.drop)
    drop.forEach((d) => writable(d.book))
    for (const d of drop) await ctx.contacts.remove(d.book, d.uid).catch(() => undefined)
    const kept = marks.marksInput(input.marks)
    for (const it of items) await ctx.contacts.put({ addressbook: it.book, uid: it.uid, vcard: it.vcard })
    await marks.remember(ctx, kept)
    return { restored: items.length }
  },
)

const importCards = defineAction(
  app,
  {
    description: `Adds contacts from vCard text (a .vcf file) to an address book, at most ${MAX_IMPORT} per call; cards with a UID already in the book replace it`,
    effect: 'write',
    input: { book: f.string({ required: true, maxLength: 200 }), vcards: f.text({ required: true, maxLength: MAX_IMPORT_CHARS }) },
  },
  async (input, ctx) => {
    await bookOf(ctx, input.book, true)
    const cards = splitCards(input.vcards)
    if (!cards.length) throw new OpenBaseError(400, 'invalid', 'The text holds no vCard')
    if (cards.length > MAX_IMPORT) throw new OpenBaseError(400, 'invalid', `At most ${MAX_IMPORT} contacts per call`)
    let added = 0
    const skipped: string[] = []
    for (const text of cards) {
      const parsed = parseCard(text)
      const name = displayName(parsed)
      if (!name) {
        skipped.push('(empty)')
        continue
      }
      const uid = parsed.uid && /^[\w.@:+\-]{1,200}$/.test(parsed.uid) ? parsed.uid : crypto.randomUUID()
      try {
        await ctx.contacts.put({ addressbook: input.book, uid, vcard: writeCard({ ...parsed, uid }, text) })
        added++
      } catch {
        skipped.push(name)
      }
    }
    return { added, skipped }
  },
)

const exportCards = defineAction(
  app,
  {
    description: 'Contacts as vCard text for a .vcf file: the ones named, one address book, or all except the directory',
    effect: 'read',
    input: { items: f.json({ description: '[{book, uid}]' }), book: f.string({ maxLength: 200 }) },
  },
  async (input, ctx) => {
    const all = await books(ctx)
    let items: { book: string; uid: string }[]
    if (input.items != null) items = pairs(input.items)
    else {
      if (input.book && !all.some((b) => b.id === input.book)) throw new OpenBaseError(404, 'not_found', 'No such address book')
      const r = await listBooks(ctx, input.book ? [input.book] : all.filter((b) => !b.directory).map((b) => b.id))
      items = r.items.map((c) => ({ book: c.addressbook, uid: c.uid }))
    }
    if (items.some((it) => !all.some((b) => b.id === it.book))) throw new OpenBaseError(404, 'not_found', 'No such address book')
    const out: string[] = []
    for (const it of items) {
      const c = await ctx.contacts.get(it.book, it.uid).catch(() => null)
      if (c) out.push(c.vcard.trim())
    }
    return { count: out.length, vcards: out.join('\r\n') + (out.length ? '\r\n' : '') }
  },
)

const duplicates = defineAction(app, { description: 'Contacts in the person’s address books that look like the same person: same mail address, phone number or full name', effect: 'read', input: {} }, async (_input, ctx) => {
  const all = await books(ctx)
  const rows = (await listBooks(ctx, all.filter((b) => !b.directory).map((b) => b.id))).items.map(toRow)
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let r = k
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  const reasonOf = new Map<string, DuplicateGroup['reason']>()
  const owner = new Map<string, string>()
  for (const r of rows) {
    parent.set(r.key, r.key)
    for (const k of identityKeys({ name: r.name, emails: r.emails.map((value) => ({ value })), phones: r.phones.map((value) => ({ value })) })) {
      const other = owner.get(k)
      if (!other) owner.set(k, r.key)
      else {
        const a = find(other)
        const b = find(r.key)
        if (a !== b) {
          parent.set(b, a)
          if (!reasonOf.has(a)) reasonOf.set(a, k.startsWith('e:') ? 'email' : k.startsWith('p:') ? 'phone' : 'name')
        }
      }
    }
  }
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const root = find(r.key)
    groups.set(root, [...(groups.get(root) ?? []), r])
  }
  const items: DuplicateGroup[] = [...groups.entries()].filter(([, g]) => g.length > 1).map(([root, g]) => ({ reason: reasonOf.get(root) ?? 'name', rows: g }))
  return { items: items.slice(0, 200) }
})

const merge = defineAction(
  app,
  {
    description: 'Merges contacts that are the same person into the first one: its fields win, mail addresses, numbers, addresses and websites of all are kept; the others are deleted',
    effect: 'write',
    input: { items: f.json({ required: true, description: '[{book, uid}], the one to keep first, 2 to 20' }) },
  },
  async (input, ctx) => {
    const items = pairs(input.items)
    if (items.length < 2 || items.length > 20) throw new OpenBaseError(400, 'invalid', 'Merge 2 to 20 contacts')
    const all = await books(ctx)
    for (const it of items) {
      const b = all.find((x) => x.id === it.book)
      if (!b) throw new OpenBaseError(404, 'not_found', 'No such address book')
      if (b.directory) throw new OpenBaseError(403, 'forbidden', 'The workspace directory cannot be changed')
    }
    const stored = await Promise.all(items.map((it) => ctx.contacts.get(it.book, it.uid)))
    const keep = items[0]!
    const merged = mergeCards(stored.map((s, i) => ({ ...parseCard(s.vcard), uid: items[i]!.uid })))
    try {
      const r = await ctx.contacts.put({ addressbook: keep.book, uid: keep.uid, vcard: writeCard({ ...merged, uid: keep.uid }, stored[0]!.vcard), ifMatch: stored[0]!.etag })
      for (const it of items.slice(1)) await ctx.contacts.remove(it.book, it.uid)
      await marks.carry(ctx, items.slice(1), keep)
      return { book: keep.book, uid: keep.uid, etag: r.etag }
    } catch (err) {
      conflict(err)
    }
  },
)

const createBook = defineAction(
  app,
  { description: 'Creates another address book in the person’s account or a shared account they belong to', effect: 'write', input: { name: f.string({ required: true, maxLength: 200 }), account: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const name = input.name.trim()
    if (!name) throw new OpenBaseError(400, 'invalid', 'The address book needs a name')
    const b = await ctx.contacts.create({ name, ...(input.account ? { account: input.account } : {}) })
    return { id: b.id }
  },
)

const marksOverview = defineAction(app, { description: "The person's favourite contacts, labels and which contacts carry which label", effect: 'read', input: {} }, async (_input, ctx) => marks.overview(ctx))

const star = defineAction(
  app,
  { description: 'Marks contacts as favourites or takes the mark off', effect: 'write', input: { items: f.json({ required: true, description: '[{book, uid}]' }), on: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const items = pairs(input.items)
    await marks.setStar(ctx, items, input.on)
    return { changed: items.length }
  },
)

const label = defineAction(
  app,
  {
    description: 'Puts a label on contacts or takes it off',
    effect: 'write',
    input: { items: f.json({ required: true, description: '[{book, uid}]' }), label: f.ref('labels', { required: true }), on: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const items = pairs(input.items)
    await marks.checkLabels(ctx, [input.label])
    await marks.setLabel(ctx, items, input.label, input.on)
    return { changed: items.length }
  },
)

const deleteLabel = defineAction(
  app,
  { description: 'Deletes a label; the contacts stay. Returns its name and contacts to undo it', effect: 'write', input: { id: f.ref('labels', { required: true }) } },
  async (input, ctx) => marks.deleteLabel(ctx, input.id),
)

const restoreLabel = defineAction(
  app,
  { description: 'Brings a deleted label back onto its contacts', effect: 'write', input: { name: f.string({ required: true, maxLength: 80 }), items: f.json({ required: true, description: '[{book, uid}]' }) } },
  async (input, ctx) => {
    const items = Array.isArray(input.items) && input.items.length === 0 ? [] : pairs(input.items)
    const name = input.name.trim()
    if (!name) throw new OpenBaseError(400, 'invalid', 'The label needs a name')
    return marks.restoreLabel(ctx, name, items)
  },
)

export default createWorker(app, {
  actions: {
    overview,
    list,
    contact,
    save,
    remove,
    source,
    restore,
    import: importCards,
    export: exportCards,
    duplicates,
    merge,
    createBook,
    marks: marksOverview,
    star,
    label,
    deleteLabel,
    restoreLabel,
  },
})
