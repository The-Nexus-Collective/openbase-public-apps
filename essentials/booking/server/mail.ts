import { OpenBaseError } from '@openbase/app-sdk/server'
import { LOCALES, type Locale, type MailState } from '../shared/types'
import { fill, formatSlotRange, mailStrings } from '../shared/mail-strings'
import { safeZone } from '../shared/tz'
import { normalizeLocale, siteUrl, type BookingRecord, type Ctx, type EventTypeRecord, type HostRecord } from './model'

export type BookingMailKind = 'confirmed' | 'rescheduled' | 'cancelled_by_guest' | 'cancelled_by_host' | 'reminder'

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Stable key identifying what mail a booking is owed for its current state + time. */
export function bookingMailKey(booking: Pick<BookingRecord, 'status' | 'start' | 'cancelledBy' | 'rescheduledAt'>): string | null {
  if (booking.status === 'pending') return null
  if (booking.status === 'cancelled') return `cancelled:${booking.cancelledBy ?? 'guest'}`
  return booking.rescheduledAt ? `moved:${booking.rescheduledAt}` : `confirmed:${booking.start}`
}

function mailKindFor(booking: Pick<BookingRecord, 'status' | 'cancelledBy' | 'rescheduledAt'>): BookingMailKind | null {
  if (booking.status === 'pending') return null
  if (booking.status === 'cancelled') return booking.cancelledBy === 'host' ? 'cancelled_by_host' : 'cancelled_by_guest'
  return booking.rescheduledAt ? 'rescheduled' : 'confirmed'
}

export function locationText(
  booking: { phone?: string | null; meetingUrl?: string | null },
  eventType: { location: EventTypeRecord['location']; place?: string | null },
  locale: Locale,
): string {
  const s = mailStrings(locale)
  if (eventType.location === 'video') return s.videoCall
  if (eventType.location === 'phone') {
    const details = [eventType.place, booking.phone].filter(Boolean).join(' · ')
    return details ? `${s.phoneCall} (${details})` : s.phoneCall
  }
  return eventType.place?.trim() || ''
}

/** Description placed into the host's calendar event (and attendee iMIP invitation). */
export function buildCalendarDescription(
  booking: { message?: string | null; answers?: BookingRecord['answers'] | null; phone?: string | null; locale: Locale },
  eventType: { questions?: EventTypeRecord['questions'] | null },
  manageUrl: string | null,
): string {
  const s = mailStrings(booking.locale)
  const lines: string[] = []
  if (booking.message?.trim()) lines.push(`${s.calMessage}: ${booking.message.trim()}`)
  if (booking.phone?.trim()) lines.push(`${s.calPhone}: ${booking.phone.trim()}`)
  const answers = booking.answers ?? {}
  for (const q of eventType.questions ?? []) {
    const val = answers[q.id]
    if (val === undefined || val === false || val === '') continue
    lines.push(`${q.label}: ${val === true ? '✓' : val}`)
  }
  if (manageUrl) {
    if (lines.length) lines.push('')
    lines.push(`${s.calManage}: ${manageUrl}`)
  }
  return lines.join('\n')
}

export function composeBookingMail(
  kind: BookingMailKind,
  booking: {
    start: string
    end: string
    guestName: string
    guestTimeZone: string
    locale: Locale
    phone?: string | null
    meetingUrl?: string | null
    cancelReason?: string | null
  },
  eventType: { title: string; location: EventTypeRecord['location']; place?: string | null },
  host: { name: string; timeZone: string },
  manageUrl: string | null,
): { subject: string; text: string; html: string } {
  const s = mailStrings(booking.locale)
  const guestTz = safeZone(booking.guestTimeZone)
  const hostTz = safeZone(host.timeZone)
  const guestWhen = formatSlotRange(booking.start, booking.end, booking.locale, guestTz)
  const hostWhen = hostTz !== guestTz ? formatSlotRange(booking.start, booking.end, booking.locale, hostTz) : null
  const where = locationText(booking, eventType, booking.locale)
  const active = kind === 'confirmed' || kind === 'rescheduled' || kind === 'reminder'
  const videoLink = active && booking.meetingUrl && /^https:\/\//i.test(booking.meetingUrl) ? booking.meetingUrl : null

  const words = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
  const named = ` ${words(eventType.title)} `.includes(` ${words(host.name)} `)
  const title = named ? eventType.title : fill(s.titleWithHost, { title: eventType.title, host: host.name })
  const vars = { title, host: host.name, name: booking.guestName }
  const subject = fill(
    {
      confirmed: s.confirmedSubject,
      rescheduled: s.rescheduledSubject,
      cancelled_by_guest: s.cancelledByGuestSubject,
      cancelled_by_host: booking.cancelReason ? s.hostMessageSubject : s.cancelledByHostSubject,
      reminder: s.reminderSubject,
    }[kind],
    vars,
  )
  const lead = fill(
    {
      confirmed: s.confirmedBody,
      rescheduled: s.rescheduledBody,
      cancelled_by_guest: s.cancelledByGuestBody,
      cancelled_by_host: s.cancelledByHostBody,
      reminder: s.reminderBody,
    }[kind],
    vars,
  )

  const rows: Array<[string, string]> = [
    ...(!named ? ([[s.with, host.name]] as Array<[string, string]>) : []),
    [s.when, guestWhen],
    ...(hostWhen ? ([[s.hostTime, hostWhen]] as Array<[string, string]>) : []),
    ...(where ? ([[s.where, where]] as Array<[string, string]>) : []),
    ...(!active && booking.cancelReason?.trim() ? ([[s.reason, booking.cancelReason.trim()]] as Array<[string, string]>) : []),
  ]

  return renderMail({
    locale: booking.locale, subject, title: eventType.title,
    hello: fill(s.hello, vars), lead, rows, videoLink, hint: s.guestHint,
    manageUrl: active ? manageUrl : null, footer: fill(s.footer, vars),
  })
}

function renderMail({ locale, subject, title, hello, lead, rows, videoLink, hint, manageUrl, footer }: {
  locale: Locale
  subject: string
  title: string
  hello: string
  lead: string
  rows: Array<[string, string]>
  videoLink: string | null
  hint: string
  manageUrl?: string | null
  footer?: string
}) {
  const s = mailStrings(locale)
  const text = [
    title,
    '',
    hello,
    '',
    lead,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(videoLink ? ['', `${s.joinVideo}: ${videoLink}`, hint] : []),
    ...(manageUrl ? ['', `${s.manage}: ${manageUrl}`] : []),
    ...(footer ? ['', footer] : []),
  ].join('\n')

  const html = `<!doctype html><html lang="${esc(locale)}"><body style="margin:0;background:#f4f4f5;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
<h1 style="margin:0 0 18px;font-size:22px;line-height:1.25">${esc(title)}</h1>
<p style="margin:0 0 8px">${esc(hello)}</p>
<p style="margin:0 0 22px;line-height:1.55">${esc(lead)}</p>
<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 22px">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e4e4e7;color:#71717a;width:36%;vertical-align:top">${esc(k)}</td><td style="padding:8px 0;border-top:1px solid #e4e4e7;white-space:pre-line;overflow-wrap:anywhere">${esc(v)}</td></tr>`,
    )
    .join('')}</table>
${videoLink ? `<a href="${esc(videoLink)}" style="display:inline-block;background:#be185d;color:white;text-decoration:none;font-weight:600;padding:14px 20px;border-radius:10px">${esc(s.joinVideo)}</a>
<p style="margin:12px 0 18px;font-size:14px;line-height:1.5;color:#52525b">${esc(hint)}</p>` : ''}
${manageUrl ? `<p><a style="color:#52525b" href="${esc(manageUrl)}">${esc(s.manage)}</a></p>` : ''}
${footer ? `<p style="margin:26px 0 0;color:#71717a;font-size:12px">${esc(footer)}</p>` : ''}
</div></body></html>`

  return { subject, text, html }
}

async function deliverMail(
  ctx: Ctx,
  kind: BookingMailKind,
  booking: BookingRecord,
  eventType: EventTypeRecord,
  host: HostRecord,
  idempotencyKey: string,
): Promise<MailState> {
  const base = await siteUrl(ctx)
  const manageUrl = base && booking.manageToken ? `${base}/m/${booking.manageToken}` : null
  const mail = composeBookingMail(kind, booking, eventType, host, manageUrl)
  return sendMail(ctx, { to: [booking.guestEmail], ...mail, idempotencyKey })
}

async function sendMail(ctx: Ctx, input: Parameters<Ctx['mailboxes']['send']>[0]): Promise<MailState> {
  try {
    const out = await ctx.mailboxes.send(input)
    return out.suppressed.length || out.suppressedPeople?.length ? 'failed' : 'sent'
  } catch (err) {
    if (err instanceof OpenBaseError && (err.code === 'limit' || err.status === 429)) return 'limit'
    return 'failed'
  }
}

function hostMessage(kind: BookingMailKind, booking: BookingRecord, eventType: EventTypeRecord, host: HostRecord, locale: Locale) {
  const hostTz = safeZone(host.timeZone)
  const s = mailStrings(locale)
  const when = formatSlotRange(booking.start, booking.end, locale, hostTz)
  const vars = { title: eventType.title, guest: booking.guestName, when }
  if (kind === 'confirmed') return { title: fill(s.notifyBookedTitle, vars), body: fill(s.notifyBookedBody, vars) }
  if (kind === 'rescheduled') return { title: fill(s.notifyRescheduledTitle, vars), body: fill(s.notifyRescheduledBody, vars) }
  return { title: fill(s.notifyCancelledTitle, vars), body: fill(s.notifyCancelledBody, vars) }
}

async function mailHost(ctx: Ctx, kind: BookingMailKind, booking: BookingRecord, eventType: EventTypeRecord, host: HostRecord, key: string): Promise<MailState> {
  const owner = await ctx.people.get(host.owner).catch(() => null)
  const locale = normalizeLocale(owner?.locale)
  const s = mailStrings(locale)
  const { title, body } = hostMessage(kind, booking, eventType, host, locale)
  const active = booking.status === 'confirmed'
  const videoLink = active && booking.meetingUrl?.startsWith('https://') ? booking.meetingUrl : null
  const rows: Array<[string, string]> = [[s.with, `${booking.guestName}\n${booking.guestEmail}`]]
  const where = locationText(booking, eventType, locale)
  if (active && where) rows.push([s.where, where])
  if (!active && booking.cancelReason) rows.push([s.reason, booking.cancelReason])
  // Guest-supplied context stays separate from the shared event and the guest's management link.
  const answers = buildCalendarDescription({ ...booking, locale }, eventType, null)
  const details = [answers, booking.hostNote].filter(Boolean).join('\n\n')
  if (active && details) rows.push([s.hostDetails, details])
  const mail = renderMail({
    locale, subject: title, title: eventType.title,
    hello: fill(s.hello, { name: host.name }), lead: body, rows, videoLink, hint: s.hostHint,
  })
  return sendMail(ctx, { toPeople: [host.owner], ...mail, idempotencyKey: `host:${booking.id}:${key}` })
}

async function notifyHost(ctx: Ctx, kind: BookingMailKind, booking: BookingRecord, eventType: EventTypeRecord, host: HostRecord, key: string): Promise<void> {
  if (kind === 'reminder' || kind === 'cancelled_by_host') return
  const msgFor = (locale: Locale) => hostMessage(kind, booking, eventType, host, locale)
  const enMsg = msgFor('en')
  const translations: Partial<Record<Locale, { title: string; body: string }>> = {}
  for (const loc of LOCALES) {
    if (loc !== 'en') translations[loc] = msgFor(loc)
  }
  try {
    await ctx.notify({
      to: [host.owner],
      record: { collection: 'bookings', id: booking.id },
      title: enMsg.title,
      body: enMsg.body,
      translations,
      path: '/',
      key: `booking:${booking.id}:${key}`,
      group: `host:${host.id}`,
    })
  } catch {
    // Notification delivery is best-effort and must not block booking mail state.
  }
}

/** Sends the mail owed for a booking's current state once, updating `mailedKey` and `mailState`. */
export async function syncBookingMail(ctx: Ctx, bookingId: string): Promise<void> {
  const booking = await ctx.db.collection('bookings').get(bookingId)
  if (!booking) return
  const key = bookingMailKey(booking)
  // Existing bookings have no host mail state. Never backfill them on unrelated record changes.
  const hostDue = booking.hostMailState && booking.hostMailState !== 'sent'
  const guestDue = booking.mailedKey !== key && !(booking.status === 'cancelled' && booking.mailState == null)
  if (!key || (!guestDue && !hostDue)) return
  const kind = mailKindFor(booking)
  if (!kind) return
  const [eventType, host] = await Promise.all([
    ctx.db.collection('eventTypes').get(booking.eventType),
    ctx.db.collection('hosts').get(booking.host),
  ])
  if (!eventType || !host) return

  const notify = booking.hostMailState === 'pending' || (!booking.hostMailState && guestDue)
  const [state, hostState] = await Promise.all([
    guestDue ? deliverMail(ctx, kind, booking, eventType, host, `${booking.id}:${key}`) : booking.mailState,
    hostDue ? mailHost(ctx, kind, booking, eventType, host, key) : booking.hostMailState,
    notify && notifyHost(ctx, kind, booking, eventType, host, key),
  ])
  if (state !== booking.mailState || hostState !== booking.hostMailState || (guestDue && state === 'sent')) {
    await ctx.db.collection('bookings').update(booking.id, {
      ...(guestDue ? { mailState: state } : {}),
      ...(guestDue && state === 'sent' ? { mailedKey: key } : {}),
      ...(hostDue ? { hostMailState: hostState } : {}),
    }, { expectedVersion: booking.version })
  }
}

/** Sends a reminder mail before a confirmed booking starts. */
export async function sendBookingReminder(ctx: Ctx, bookingId: string, expectedStart: string): Promise<MailState | 'skipped'> {
  const booking = await ctx.db.collection('bookings').get(bookingId)
  if (!booking || booking.status !== 'confirmed' || booking.start !== expectedStart) return 'skipped'
  if (booking.remindedFor === expectedStart) return 'skipped'
  if (new Date(booking.start).getTime() <= Date.now()) return 'skipped'
  const [eventType, host] = await Promise.all([
    ctx.db.collection('eventTypes').get(booking.eventType),
    ctx.db.collection('hosts').get(booking.host),
  ])
  if (!eventType || !host) return 'skipped'

  const state = await deliverMail(ctx, 'reminder', booking, eventType, host, `${booking.id}:reminder:${booking.rescheduledAt ?? expectedStart}`)
  if (state === 'sent') {
    await ctx.db.collection('bookings').update(booking.id, { remindedFor: expectedStart }).catch(() => undefined)
  }
  return state
}
