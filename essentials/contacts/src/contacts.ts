import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { notify, usePageOnTop } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { rowKey, type Book, type Row } from '../shared/contacts'
import { useT, type T } from './i18n'

export { rowKey }

export type Prefs = { sortBy: 'first' | 'last'; nameFormat: 'first' | 'last'; directory: boolean }
export const DEFAULT_PREFS: Prefs = { sortBy: 'first', nameFormat: 'first', directory: false }

export function usePrefs() {
  const { user } = useMe(app)
  const c = useCollection(app, 'prefs', user ? { where: { person: user.id }, limit: 1 } : { limit: 1 })
  const record = c.items[0] ?? null
  const prefs: Prefs = {
    sortBy: record?.sortBy ?? DEFAULT_PREFS.sortBy,
    nameFormat: record?.nameFormat ?? DEFAULT_PREFS.nameFormat,
    directory: record?.directory ?? DEFAULT_PREFS.directory,
  }
  const save = useCallback(
    async (patch: Partial<Prefs>) => {
      if (record) await c.update(record.id, patch)
      else if (user) await c.insert({ person: user.id, ...patch })
    },
    [record, user, c],
  )
  return { prefs, save, ready: Boolean(user) && !c.loading }
}

export function useBooks() {
  const { t } = useT()
  const r = useReadAction<{ books: Book[] }>(app, 'overview', {}, { collections: [] })
  const books = (r.data?.books ?? []).map((b) => (b.directory ? { ...b, name: t('directory') } : b))
  const writable = books.filter((b) => !b.directory)
  const primary = writable.find((b) => b.own && b.isDefault) ?? writable.find((b) => b.own) ?? writable[0] ?? null
  return { ...r, books, writable, primary, directory: books.find((b) => b.directory) ?? null }
}

/* ---------- Contact lists ---------- */

const refreshers = new Set<() => Promise<void>>()

/** Reloads every open list, e.g. after a change. */
export async function refreshAll() {
  await Promise.all([...refreshers].map((r) => r().catch(() => undefined)))
}

function useKeptFresh(refresh: () => Promise<void>) {
  useEffect(() => {
    refreshers.add(refresh)
    return () => {
      refreshers.delete(refresh)
    }
  }, [refresh])
  const onTop = usePageOnTop()
  useEffect(() => {
    if (!onTop) return
    void refresh().catch(() => undefined)
    const t = setInterval(() => void refresh().catch(() => undefined), 60_000)
    return () => clearInterval(t)
  }, [refresh, onTop])
}

type ListPage = { items: Row[]; truncated: boolean }

export function useContactList(options: { book?: string; directory?: boolean; query?: string; off?: boolean } = {}) {
  const input = useMemo(
    () => (options.off ? null : { ...(options.book ? { book: options.book } : {}), ...(options.directory ? { directory: true } : {}), ...(options.query ? { query: options.query } : {}) }),
    [options.book, options.directory, options.query, options.off],
  )
  const r = useReadAction<ListPage>(app, 'list', input, { collections: [] })
  const last = useRef<ListPage | null>(null)
  if (r.data) last.current = r.data
  useKeptFresh(r.refresh)
  const page = r.data ?? last.current
  return { items: page?.items ?? [], truncated: page?.truncated ?? false, loadingFirst: !page && r.loading, error: page ? null : r.error, refresh: r.refresh }
}

export function useDebounced<V>(value: V, ms: number): V {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

/* ---------- Names ---------- */

const ORG_ONLY = (r: Pick<Row, 'name' | 'org'>) => Boolean(r.org) && r.name === r.org

/** "Ada Lovelace" → ["Ada", "Lovelace"]; a company or a single word stays whole. */
function nameParts(r: Pick<Row, 'name' | 'org'>): { first: string; last: string } {
  const name = r.name.trim()
  if (ORG_ONLY(r) || name.includes('@') || !name.includes(' ')) return { first: name, last: '' }
  const i = name.lastIndexOf(' ')
  return { first: name.slice(0, i), last: name.slice(i + 1) }
}

export function shownName(r: Pick<Row, 'name' | 'org'>, format: Prefs['nameFormat']): string {
  if (format === 'first') return r.name
  const p = nameParts(r)
  return p.last ? `${p.last}, ${p.first}` : p.first
}

export function sortKey(r: Pick<Row, 'name' | 'org'>, by: Prefs['sortBy']): string {
  const p = nameParts(r)
  return (by === 'last' && p.last ? `${p.last} ${p.first}` : r.name).toLocaleLowerCase()
}

/** The letter a contact is listed under; `#` for numbers and symbols. */
export function letterOf(key: string): string {
  const c = key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase()
  return /[A-Z]/.test(c) ? c : key.charAt(0) && /\p{L}/u.test(key.charAt(0)) ? key.charAt(0).toUpperCase() : '#'
}

export function matches(r: Row, q: string): boolean {
  const words = q.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const digits = q.replace(/\D/g, '')
  const hay = [r.name, r.org, r.title, ...r.emails].join(' ').toLocaleLowerCase()
  return words.every((w) => hay.includes(w)) || (digits.length >= 3 && r.phones.some((p) => p.replace(/\D/g, '').includes(digits)))
}

export function subtitleOf(r: Row): string {
  const reach = r.email || r.phone
  return [reach, r.org || (reach ? '' : r.title)].filter(Boolean).join(' · ')
}

/* ---------- Favourites and labels ---------- */

type Ref = { book: string; uid: string }
export type Label = { id: string; name: string }
type MarksPage = { starred: string[]; labels: Label[]; links: { label: string; key: string }[] }

/** Favourites and labels of the person; every change goes through one action, so it holds as a whole. */
export function useMarks() {
  const { user } = useMe(app)
  const r = useReadAction<MarksPage>(app, 'marks', {}, { collections: ['starred', 'labels', 'labelled'] })
  const labelsC = useCollection(app, 'labels', user ? { where: { person: user.id }, limit: 1 } : { limit: 1 })
  const starA = useAction(app, 'star')
  const labelA = useAction(app, 'label')
  const deleteA = useAction<{ name: string; items: Ref[] }>(app, 'deleteLabel')
  const restoreA = useAction<{ id: string }>(app, 'restoreLabel')
  const page = r.data
  const starred = useMemo(() => new Set(page?.starred ?? []), [page])
  const labels = page?.labels ?? []
  const byContact = useMemo(() => {
    const out = new Map<string, Set<string>>()
    for (const l of page?.links ?? []) out.set(l.key, new Set([...(out.get(l.key) ?? []), l.label]))
    return out
  }, [page])
  const counts = useMemo(() => {
    const out = new Map<string, string[]>()
    for (const l of page?.links ?? []) out.set(l.label, [...(out.get(l.label) ?? []), l.key])
    return out
  }, [page])
  const after = useCallback(async <V,>(p: Promise<V>) => {
    const v = await p
    await r.refresh().catch(() => undefined)
    return v
  }, [r])
  return {
    ready: Boolean(page),
    starred,
    labels,
    byContact,
    members: counts,
    of: (x: Ref) => ({ starred: starred.has(rowKey(x.book, x.uid)), labels: [...(byContact.get(rowKey(x.book, x.uid)) ?? [])] }),
    star: (items: Ref[], on: boolean) => after(starA.run({ items, on })),
    label: (items: Ref[], label: string, on: boolean) => after(labelA.run({ items, label, on })),
    createLabel: async (name: string) => {
      if (!user) throw new Error('not signed in')
      return after(labelsC.insert({ person: user.id, name }))
    },
    renameLabel: (id: string, name: string) => after(labelsC.update(id, { name })),
    deleteLabel: (id: string) => after(deleteA.run({ id })),
    restoreLabel: (name: string, items: Ref[]) => after(restoreA.run({ name, items })),
  }
}

/* ---------- Deleting with undo ---------- */

type Stored = { book: string; uid: string; vcard: string }
type Removed = { removed: number; marks: unknown[] }

export function useDelete(t: T) {
  const source = useAction<{ items: Stored[] }>(app, 'source')
  const remove = useAction<Removed>(app, 'remove')
  const restore = useAction(app, 'restore')
  return useCallback(
    async (refs: Ref[]) => {
      const saved = await source.run({ items: refs })
      const r = await remove.run({ items: refs })
      await refreshAll()
      const answer = await notify({ message: refs.length === 1 ? t('deleted') : t('deletedN', { n: refs.length }), action: t('undo') })
      if (answer !== 'action') return
      await restore.run({ items: saved.items, marks: r.marks })
      await refreshAll()
      void notify(t('restored'))
    },
    [source, remove, restore, t],
  )
}

/** Deletes a label with undo; the contacts stay. */
export async function deleteLabelWithUndo(m: ReturnType<typeof useMarks>, label: Label, t: T) {
  const r = await m.deleteLabel(label.id)
  const answer = await notify({ message: t('labelDeleted', { name: label.name }), action: t('undo') })
  if (answer === 'action') await m.restoreLabel(r.name, r.items)
}

/* ---------- Files ---------- */

export function useVcfExport() {
  const client = useClient(app)
  const exporter = useAction<{ count: number; vcards: string }>(app, 'export')
  return useCallback(
    async (input: { items?: Ref[]; book?: string }, name: string, save: (o: { name: string }) => Promise<unknown>) => {
      const r = await exporter.run(input)
      const target = await save({ name })
      if (!target) return null
      await client.files.save(new Blob([r.vcards], { type: 'text/vcard' }), target as never)
      return r.count
    },
    [client, exporter],
  )
}

/* ---------- Formatting ---------- */

export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

export function isConflict(err: unknown): boolean {
  const e = err as { status?: number; code?: string } | null
  return e?.status === 409 || e?.code === 'conflict'
}

export function birthdayText(value: string, locale: string, t: T): string {
  const m = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return value
  const month = Number(m[2])
  const day = Number(m[3])
  if (m[1] === '-') return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(new Date(2000, month - 1, day))
  const year = Number(m[1])
  const date = new Date(year, month - 1, day)
  const now = new Date()
  let age = now.getFullYear() - year
  if (now.getMonth() < month - 1 || (now.getMonth() === month - 1 && now.getDate() < day)) age--
  const text = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
  return age >= 0 && age < 130 ? `${text} · ${t('ageYears', { n: age })}` : text
}

export function addressLines(a: { street: string; postcode: string; city: string; region: string; country: string }): string[] {
  return [a.street, [a.postcode, a.city].filter(Boolean).join(' '), a.region, a.country].map((s) => s.trim()).filter(Boolean)
}

const TYPE_KEYS = { home: 'type_home', work: 'type_work', mobile: 'type_mobile', main: 'type_main', fax: 'type_fax', other: 'type_other' } as const

export function typeLabel(t: T, type: string): string {
  return t(TYPE_KEYS[type as keyof typeof TYPE_KEYS] ?? 'type_other')
}
