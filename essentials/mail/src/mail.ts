import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { prefetchReadAction, useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { notify } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { Account, Folder, FolderRole, Message, MessagePage, Original, Person, Summary, Thread } from '../shared/mail'
import type { Key, T } from './i18n'

export const FOLDER_ICON: Record<FolderRole, string> = {
  inbox: 'inbox',
  drafts: 'edit',
  sent: 'send',
  archive: 'archive',
  junk: 'filter',
  trash: 'trash',
  other: 'folder',
}

const ROLE_KEY: Partial<Record<FolderRole, Key>> = { inbox: 'inbox', drafts: 'drafts', sent: 'sent', archive: 'archive', junk: 'junk', trash: 'trash' }

export function folderName(folder: Folder, t: T['t']): string {
  const key = ROLE_KEY[folder.role]
  return key ? t(key) : folder.name
}

export const keyOf = (s: { mailbox: string; uid: number }) => `${s.mailbox}:${s.uid}`

/** The mail of one conversation on screen, newest first; `lead` is the newest. */
export type Conversation = { key: string; lead: Summary & { folder?: string }; members: (Summary & { folder?: string })[] }

/** Groups a newest-first list into conversations; drafts stay on their own. */
export function conversations<S extends Summary & { folder?: string }>(items: S[]): Conversation[] {
  const out: Conversation[] = []
  const at = new Map<string, Conversation>()
  for (const s of items) {
    const known = s.draft ? undefined : at.get(s.threadId)
    if (known) {
      known.members.push(s)
      continue
    }
    const c: Conversation = { key: keyOf(s), lead: s, members: [s] }
    out.push(c)
    if (!s.draft) at.set(s.threadId, c)
  }
  return out
}

/** The list the person opened a mail from, so the mail page goes back to it and steps through it. */
let lastList: { path: string; items: Conversation[] } | null = null

export function rememberList(path: string, items: Conversation[]) {
  lastList = { path, items }
}

export function listFor(mailbox: string, uid: number): { path: string; items: Conversation[] } | null {
  return lastList && lastList.items.some((c) => c.members.some((s) => s.mailbox === mailbox && s.uid === uid)) ? lastList : null
}

/** Loads a mail ahead so it opens at once; `withThread` also its conversation. */
export function prefetchMail(s: { mailbox: string; uid: number }, withThread = false) {
  const input = { mailbox: s.mailbox, uid: s.uid }
  void prefetchReadAction(app, 'message', input)
  if (withThread) void prefetchReadAction(app, 'thread', input)
}

/* ---------- Local state shared by every open page: refreshers, optimistic changes, composer ---------- */

type Patch = { seen?: boolean; flagged?: boolean; labels?: string[] }

type Store = {
  hidden: Set<string>
  patches: Map<string, Patch>
  compose: ComposeRequest | null
  version: number
}

export type ComposeRequest = {
  id: string
  account?: string
  from?: string
  to?: Person[]
  cc?: Person[]
  bcc?: Person[]
  subject?: string
  body?: string
  mode: 'new' | 'reply' | 'replyAll' | 'forward'
  reply?: { mailbox: string; uid: number }
  draft?: { mailbox: string; uid: number }
  hasOriginalAttachments?: boolean
  attachments?: FileRef[]
  forwardAttachments?: boolean
}

const store: Store = { hidden: new Set(), patches: new Map(), compose: null, version: 0 }
const listeners = new Set<() => void>()
const refreshers = new Set<() => Promise<void>>()

function emit() {
  store.version++
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => store.version)
}

export function openCompose(request: Omit<ComposeRequest, 'id'>) {
  store.compose = { ...request, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` }
  emit()
}

export function closeCompose() {
  store.compose = null
  emit()
}

export function useCompose(): ComposeRequest | null {
  useStoreVersion()
  return store.compose
}

export async function refreshAll() {
  await Promise.all([...refreshers].map((r) => r().catch(() => undefined)))
  store.hidden.clear()
  store.patches.clear()
  emit()
}

function useRegistered(refresh: () => Promise<void>) {
  useEffect(() => {
    refreshers.add(refresh)
    return () => {
      refreshers.delete(refresh)
    }
  }, [refresh])
}

export function applyPatches(items: Summary[]): Summary[] {
  return items.filter((s) => !store.hidden.has(keyOf(s))).map((s) => {
    const p = store.patches.get(keyOf(s))
    return p ? { ...s, ...p } : s
  })
}

/* ---------- Reading ---------- */

/** `aiBookings`: whether AI may read the mail the person opens for bookings; null until they answered. */
export type Settings = { signature: string; undoSeconds: number; density: 'comfortable' | 'compact'; readingPane: 'split' | 'list'; aiBookings: boolean | null }

export const DEFAULT_SETTINGS: Settings = { signature: '', undoSeconds: 5, density: 'comfortable', readingPane: 'split', aiBookings: null }

export function useSettings() {
  const { user } = useMe(app)
  const c = useCollection(app, 'settings', user ? { where: { person: user.id }, limit: 1 } : { limit: 1 })
  const record = c.items[0] ?? null
  const settings: Settings = {
    signature: record?.signature ?? DEFAULT_SETTINGS.signature,
    undoSeconds: record?.undoSeconds ?? DEFAULT_SETTINGS.undoSeconds,
    density: record?.density ?? DEFAULT_SETTINGS.density,
    readingPane: record?.readingPane ?? DEFAULT_SETTINGS.readingPane,
    aiBookings: record?.aiBookings ?? DEFAULT_SETTINGS.aiBookings,
  }
  async function save(patch: Partial<Settings>) {
    if (record) await c.update(record.id, patch)
    else if (user) {
      const { aiBookings, ...rest } = { ...settings, ...patch }
      await c.insert({ person: user.id, ...rest, ...(aiBookings === null ? {} : { aiBookings }) })
    }
  }
  return { settings, save, loading: c.loading, userId: user?.id ?? null }
}

export function useOverview() {
  const r = useReadAction<{ accounts: Account[] }>(app, 'overview', {}, { collections: ['arrivals'] })
  useRegistered(r.refresh)
  const accounts = r.data?.accounts ?? []
  const primary = accounts.find((a) => a.kind === 'person') ?? accounts[0] ?? null
  return { ...r, accounts, primary }
}

export function useFolder(folder: string | null, options: { query?: string; unread?: boolean; before?: number } = {}) {
  const input = folder ? { folder, ...(options.query ? { query: options.query } : {}), ...(options.unread ? { unread: true } : {}), ...(options.before ? { before: options.before } : {}) } : null
  const r = useReadAction<MessagePage>(app, 'messages', input, { collections: options.before ? [] : ['arrivals'] })
  useRegistered(r.refresh)
  useStoreVersion()
  return { ...r, items: applyPatches(r.data?.items ?? []), next: r.data?.next ?? null }
}

export function useStarred(account: string | null) {
  const r = useReadAction<{ items: Summary[] }>(app, 'starred', account ? { account } : null, { collections: [] })
  useRegistered(r.refresh)
  useStoreVersion()
  return { ...r, items: applyPatches(r.data?.items ?? []).filter((s) => s.flagged) }
}

export function useSearchMail(account: string | null, query: string) {
  const q = query.trim()
  const r = useReadAction<{ items: (Summary & { folder: string })[] }>(app, 'search', account && q ? { account, query: q } : null, { collections: [] })
  useRegistered(r.refresh)
  useStoreVersion()
  return { ...r, items: applyPatches(r.data?.items ?? []) as (Summary & { folder: string })[] }
}

/** The mail as it came, loaded when the person asks for it. */
export function useOriginal(target: { mailbox: string; uid: number } | null) {
  return useReadAction<Original>(app, 'original', target ? { mailbox: target.mailbox, uid: target.uid } : null, { collections: [] })
}

export function useMessage(target: { mailbox: string; uid: number } | null) {
  const r = useReadAction<Message>(app, 'message', target ? { mailbox: target.mailbox, uid: target.uid } : null, { collections: [] })
  useRegistered(r.refresh)
  return r
}

export function useThread(target: { mailbox: string; uid: number } | null) {
  const r = useReadAction<Thread>(app, 'thread', target ? { mailbox: target.mailbox, uid: target.uid } : null, { collections: [] })
  useRegistered(r.refresh)
  useStoreVersion()
  return { ...r, items: applyPatches(r.data?.items ?? []) }
}

/* ---------- Changing ---------- */

function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

function groupByMailbox(items: { mailbox: string; uid: number }[]): Map<string, number[]> {
  const by = new Map<string, number[]>()
  for (const s of items) by.set(s.mailbox, [...(by.get(s.mailbox) ?? []), s.uid])
  return by
}

export function useMailActions(t: T['t']) {
  const flag = useAction(app, 'flag')
  const move = useAction<{ moved: { from: number; to: number }[] }>(app, 'move')
  const remove = useAction<{ removed: number }>(app, 'remove')

  return useMemo(() => {
    async function setFlags(items: Summary[], change: { add?: string[]; remove?: string[] }, patch: (s: Summary) => Patch) {
      for (const s of items) store.patches.set(keyOf(s), { ...store.patches.get(keyOf(s)), ...patch(s) })
      emit()
      try {
        for (const [mailbox, uids] of groupByMailbox(items)) await flag.run({ mailbox, uids, ...change })
      } catch (err) {
        for (const s of items) store.patches.delete(keyOf(s))
        emit()
        void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' })
      }
    }

    async function moveTo(items: Summary[], to: Folder, done: Key) {
      if (!items.length) return
      for (const s of items) store.hidden.add(keyOf(s))
      emit()
      const back: { from: string; to: string; uids: number[] }[] = []
      try {
        for (const [mailbox, uids] of groupByMailbox(items)) {
          if (mailbox === to.id) continue
          const r = await move.run({ mailbox, uids, to: to.id })
          back.push({ from: to.id, to: mailbox, uids: r.moved.map((m) => m.to) })
        }
      } catch (err) {
        for (const s of items) store.hidden.delete(keyOf(s))
        emit()
        void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' })
        return
      }
      void refreshAll()
      const answer = await notify({ message: items.length > 1 ? `${items.length} · ${t(done)}` : t(done), action: t('undo') })
      if (answer === 'action') {
        for (const b of back) if (b.uids.length) await move.run({ mailbox: b.from, uids: b.uids, to: b.to }).catch(() => undefined)
        void refreshAll()
      }
    }

    async function trash(items: Summary[], account: Account | undefined) {
      if (!items.length) return
      const trashFolder = account?.folders.find((x) => x.role === 'trash')
      const inTrash = trashFolder && items.every((s) => s.mailbox === trashFolder.id)
      if (trashFolder && !inTrash) return moveTo(items, trashFolder, 'deleted')
      for (const s of items) store.hidden.add(keyOf(s))
      emit()
      try {
        for (const [mailbox, uids] of groupByMailbox(items)) await remove.run({ mailbox, uids })
        void notify({ message: t('deletedForever') })
      } catch (err) {
        for (const s of items) store.hidden.delete(keyOf(s))
        void notify({ message: `${t('error')}: ${errorText(err)}`, tone: 'danger' })
      }
      void refreshAll()
    }

    return {
      markRead: (items: Summary[], seen: boolean) => setFlags(items, seen ? { add: ['\\Seen'] } : { remove: ['\\Seen'] }, () => ({ seen })),
      star: (items: Summary[], flagged: boolean) => setFlags(items, flagged ? { add: ['\\Flagged'] } : { remove: ['\\Flagged'] }, () => ({ flagged })),
      label: (items: Summary[], label: string, on: boolean) =>
        setFlags(items, on ? { add: [`$${label}`] } : { remove: [`$${label}`] }, (s) => ({ labels: on ? Array.from(new Set([...s.labels, label])) : s.labels.filter((l) => l !== label) })),
      moveTo,
      trash,
    }
  }, [flag, move, remove, t])
}

/* ---------- Formatting ---------- */

export function senderLine(s: Summary, account: Account | undefined, t: T['t']): string {
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const fromMe = s.from.some((p) => mine.has(p.address.toLowerCase()))
  if (fromMe || s.draft) {
    const to = [...s.to, ...s.cc].map((p) => p.name || p.address.split('@')[0]!)
    return `${t('to')}: ${to.join(', ') || '—'}`
  }
  const p = s.from[0]
  return p ? p.name || p.address : t('unknownSender')
}

export function personName(p: Person | undefined): string {
  return p ? p.name || p.address : ''
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function shortDate(iso: string, locale: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  if (sameDay(d, now)) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export function messageDate(iso: string, locale: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (sameDay(d, now)) {
    // The phone's JavaScript engine has no Intl.RelativeTimeFormat.
    if (typeof Intl.RelativeTimeFormat !== 'function') return time
    const minutes = Math.round((d.getTime() - now.getTime()) / 60_000)
    const rel = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
    const ago = minutes > -60 ? rel.format(Math.min(0, minutes), 'minute') : rel.format(Math.round(minutes / 60), 'hour')
    return `${time} (${ago})`
  }
  const day = d.toLocaleDateString(locale, d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
  return `${day}, ${time}`
}

export function longDate(iso: string, locale: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function subjectOf(s: { subject: string }, t: T['t']) {
  return s.subject.trim() || t('noSubject')
}

export function replySubject(subject: string, prefix: 'Re' | 'Fwd'): string {
  const s = subject.trim()
  return new RegExp(`^${prefix}:`, 'i').test(s) ? s : `${prefix}: ${s}`
}
