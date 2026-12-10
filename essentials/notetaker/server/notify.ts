import type { Language } from '@openbase/app-sdk'
import { actionItemsNotice, noteReadyNotice, renderRecapMail } from './messages'
import { resolvePersonNames, stringList, uniqueIds, type Ctx, type NoteActionRecord, type NoteRecord } from './model'

function notePath(noteId: string): string {
  return `/n/${noteId}`
}

/** The note's address for mail, on the workspace origin the meeting's own join link uses. */
async function noteLink(ctx: Ctx, note: NoteRecord): Promise<string | null> {
  const item = (await ctx.formats.get(note.meeting).catch(() => null)) as { joinUrl?: unknown } | null
  const join = typeof item?.joinUrl === 'string' ? item.joinUrl : null
  if (!join) return null
  try {
    return `${new URL(join).origin}/apps/notetaker${notePath(note.id)}`
  } catch {
    return null
  }
}

async function personLanguages(ctx: Ctx, ids: readonly string[]): Promise<Map<string, Language>> {
  const unique = uniqueIds(ids.filter(Boolean))
  const out = new Map<string, Language>()
  if (!unique.length) return out
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200)
    const people = await ctx.people.list({ ids: chunk, limit: chunk.length }).catch(() => [])
    for (const p of people) {
      out.set(p.id, p.locale ?? 'en')
    }
  }
  return out
}

async function sendRecapMailTo(
  ctx: Ctx,
  note: NoteRecord,
  actions: readonly NoteActionRecord[],
  recipients: readonly string[],
): Promise<string[]> {
  const alreadySent = new Set(note.recapSent ?? [])
  const pending = uniqueIds(recipients).filter((id) => !alreadySent.has(id))
  if (!pending.length) return []

  const ownerIds = actions.map((a) => a.ownerId).filter((id): id is string => Boolean(id))
  const [langs, ownerNames] = await Promise.all([personLanguages(ctx, pending), resolvePersonNames(ctx, ownerIds)])

  const mailActions = actions.map((a) => ({
    text: a.text,
    ownerName: a.ownerId ? (ownerNames.get(a.ownerId) ?? a.ownerName ?? null) : (a.ownerName ?? null),
    due: a.due ?? null,
  }))
  const decisions = stringList(note.decisions)
  const questions = stringList(note.questions)
  const link = await noteLink(ctx, note)

  const sentNow: string[] = []
  for (const personId of pending) {
    const lang = langs.get(personId) ?? 'en'
    const { subject, text } = renderRecapMail(lang, {
      noteId: note.id,
      link,
      meetingTitle: note.meetingTitle ?? '',
      summary: note.summary ?? '',
      decisions,
      questions,
      actions: mailActions,
    })
    try {
      await ctx.mailboxes.send({
        toPeople: [personId],
        subject,
        text,
        idempotencyKey: `recap:${note.id}:${personId}`,
      })
      sentNow.push(personId)
    } catch {
      // Mail service may be off or read-only in a workspace; notifications and note state stay unaffected.
    }
  }
  return sentNow
}

async function notifyActionOwners(
  ctx: Ctx,
  note: NoteRecord,
  actions: readonly NoteActionRecord[],
  eligibleRecipients: ReadonlySet<string>,
): Promise<void> {
  const counts = new Map<string, number>()
  for (const a of actions) {
    if (!a.ownerId || !eligibleRecipients.has(a.ownerId)) continue
    counts.set(a.ownerId, (counts.get(a.ownerId) ?? 0) + 1)
  }
  for (const [ownerId, count] of counts) {
    const localized = actionItemsNotice(note.meetingTitle ?? '', count)
    await ctx
      .notify({
        to: [ownerId],
        record: { collection: 'notes', id: note.id },
        title: localized.en.title,
        body: localized.en.body,
        translations: {
          de: localized.de,
          pl: localized.pl,
          nb: localized.nb,
        },
        path: notePath(note.id),
        key: `note-actions:${note.id}`,
        group: `note:${note.id}`,
      })
      .catch(() => null)
  }
}

/** Notifies the host and mails the recap once when notes finish generating, plus notifies readable action-item owners. */
export async function deliverNoteReady(ctx: Ctx, note: NoteRecord, actions: readonly NoteActionRecord[]): Promise<void> {
  const notice = noteReadyNotice(note.meetingTitle ?? '', note.summary ?? '', false)
  await ctx
    .notify({
      to: uniqueIds([note.host, ...(note.viewers ?? [])]),
      record: { collection: 'notes', id: note.id },
      title: notice.en.title,
      body: notice.en.body,
      translations: {
        de: notice.de,
        pl: notice.pl,
        nb: notice.nb,
      },
      path: notePath(note.id),
      key: `note-ready:${note.id}`,
      group: `note:${note.id}`,
    })
    .catch(() => null)

  const readable = new Set<string>([note.host, ...(note.viewers ?? [])])
  await notifyActionOwners(ctx, note, actions, readable)

  // Viewers the host shared with while the notes were still being written get them now; the per-recipient keys stop a second mail.
  const sentNow = await sendRecapMailTo(ctx, note, actions, [note.host, ...(note.viewers ?? [])])
  if (sentNow.length) {
    const merged = uniqueIds([...(note.recapSent ?? []), ...sentNow])
    await ctx.db.collection('notes').update(note.id, { recapSent: merged }).catch(() => null)
  }
}

/** Notifies and mails newly added viewers once, and notifies action-item owners among them. */
export async function deliverNoteShared(
  ctx: Ctx,
  note: NoteRecord,
  actions: readonly NoteActionRecord[],
  addedViewers: readonly string[],
): Promise<void> {
  const added = uniqueIds(addedViewers).filter((id) => id !== note.host)
  if (!added.length || note.status !== 'ready') return

  const notice = noteReadyNotice(note.meetingTitle ?? '', note.summary ?? '', true)
  await ctx
    .notify({
      to: added,
      record: { collection: 'notes', id: note.id },
      title: notice.en.title,
      body: notice.en.body,
      translations: {
        de: notice.de,
        pl: notice.pl,
        nb: notice.nb,
      },
      path: notePath(note.id),
      key: `note-shared:${note.id}`,
      group: `note:${note.id}`,
    })
    .catch(() => null)

  await notifyActionOwners(ctx, note, actions, new Set(added))

  const sentNow = await sendRecapMailTo(ctx, note, actions, added)
  if (sentNow.length) {
    const merged = uniqueIds([...(note.recapSent ?? []), ...sentNow])
    await ctx.db.collection('notes').update(note.id, { recapSent: merged }).catch(() => null)
  }
}
