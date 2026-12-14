import { OpenBaseError } from '@openbase/app-sdk/server'
import { translatedText } from '../shared/languages'
import { esc } from '../shared/render'
import { fill, formatRange, publicStrings } from '../shared/strings'
import { ics, qrPng } from './attachments'
import { loadSettings, siteUrlOf } from './model'
import type { Ctx, EventRecord, ReservationRecord, SettingsRecord, TicketRecord } from './model'

export type MailKind = 'declined' | 'confirmed' | 'waitlisted' | 'promoted' | 'cancelled' | 'reminder'

/** The mail a reservation is owed in its state; it changes when the status, the code or a request to send again changes. */
export function mailKey(r: ReservationRecord): string {
  return `${r.status}:${r.code}:${r.resentAt ?? '-'}`
}

function kindOf(r: ReservationRecord): MailKind {
  if (r.status === 'declined') return 'declined'
  if (r.status === 'cancelled') return 'cancelled'
  if (r.status === 'waitlisted') return 'waitlisted'
  return r.mailedKey?.startsWith('waitlisted:') ? 'promoted' : 'confirmed'
}

type Sent = 'sent' | 'not_set_up' | 'suppressed' | 'limit' | 'failed'

export async function senderAccount(ctx: Ctx, settings?: Promise<SettingsRecord | null>): Promise<{ id: string; from?: string } | null> {
  const accounts = (await ctx.mailboxes.accounts()).filter((a) => a.kind === 'shared' && a.canSend)
  if (!accounts.length) return null
  const wanted = (await (settings ?? loadSettings(ctx)))?.fromAddress?.trim().toLowerCase()
  const match = wanted ? accounts.find((a) => a.addresses.some((x) => x.toLowerCase() === wanted)) : undefined
  return match ? { id: match.id, from: match.addresses.find((x) => x.toLowerCase() === wanted) } : { id: accounts[0]!.id }
}

export function compose(kind: MailKind, r: ReservationRecord, event: EventRecord, ticket: TicketRecord | null, manageUrl: string | null) {
  const s = publicStrings(r.locale)
  const m = s.mail
  const title = translatedText(event.translations, event.language, r.locale, event.title)
  const when = formatRange(event.startsAt, event.endsAt, r.locale, event.timeZone)
  const where = [event.venue, event.address].filter(Boolean).join(', ') || (event.onlineUrl ? s.online : '')
  const subject = fill({ declined: m.declinedSubject, confirmed: m.confirmedSubject, waitlisted: m.waitlistedSubject, promoted: m.promotedSubject, cancelled: m.cancelledSubject, reminder: m.reminderSubject }[kind], { title })
  const lead = fill(
    {
      declined: s.declinedText,
      confirmed: m.confirmedBody,
      waitlisted: m.waitlistedBody,
      promoted: m.promotedBody,
      cancelled: r.cancelledBy === 'organizer' ? m.cancelledByOrganizerBody : m.cancelledBody,
      reminder: m.reminderBody,
    }[kind],
    { title },
  )
  const ticketed = event.registrationMode !== 'simple'
  const attending = kind === 'confirmed' || kind === 'promoted' || kind === 'reminder'
  const rows: Array<[string, string]> = [
    [s.when, when],
    ...(where ? ([[s.where, where]] as Array<[string, string]>) : []),
    ...(ticketed && ticket && kind !== 'declined' ? ([[m.ticket, translatedText(event.translations, event.language, r.locale, ticket.name)]] as Array<[string, string]>) : []),
    [m.seats, String(r.seats)],
    ...(ticketed && kind !== 'cancelled' && kind !== 'declined' ? ([[s.code, r.code]] as Array<[string, string]>) : []),
  ]
  const online = attending && event.onlineUrl && /^https:\/\//i.test(event.onlineUrl) ? event.onlineUrl : null
  const text = [
    fill(m.hello, { name: r.name }),
    '',
    lead,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(online ? ['', `${m.onlineLink}: ${online}`] : []),
    ...(attending ? ['', ...(ticketed ? [s.showCode] : []), m.calendar] : []),
    ...(manageUrl && kind !== 'cancelled' ? ['', `${m.manage}: ${manageUrl}`] : []),
    '',
    '—',
    fill(m.footer, { title }),
  ].join('\n')
  const button = (href: string, label: string) =>
    `<a href="${esc(href)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(label)}</a>`
  const html = `<!doctype html><html lang="${esc(r.locale)}"><body style="margin:0;background:#f4f4f5;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:32px">
<p style="margin:0 0 6px;color:#71717a;font-size:13px;letter-spacing:.08em;text-transform:uppercase">${esc(event.organizer ?? '')}</p>
<h1 style="margin:0 0 20px;font-size:24px;line-height:1.2">${esc(title)}</h1>
<p style="margin:0 0 8px">${esc(fill(m.hello, { name: r.name }))}</p>
<p style="margin:0 0 24px;line-height:1.55">${esc(lead)}</p>
<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 24px">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e4e4e7;color:#71717a;width:35%;vertical-align:top">${esc(k)}</td><td style="padding:8px 0;border-top:1px solid #e4e4e7;${k === s.code ? 'font-family:ui-monospace,Menlo,monospace;font-size:20px;font-weight:700;letter-spacing:.1em' : ''}">${esc(v)}</td></tr>`,
    )
    .join('')}</table>
${online ? `<p style="margin:0 0 16px">${button(online, m.onlineLink)}</p>` : ''}
${attending ? `<p style="margin:0 0 8px;color:#52525b;font-size:14px">${ticketed ? esc(s.showCode) + ' ' : ''}${esc(m.calendar)}</p>` : ''}
${manageUrl && kind !== 'cancelled' ? `<p style="margin:16px 0 0">${button(manageUrl, m.manage)}</p>` : ''}
<p style="margin:28px 0 0;color:#a1a1aa;font-size:12px">${esc(fill(m.footer, { title }))}</p>
</div></body></html>`
  const attachments: Array<{ name: string; mediaType: string; bytes: Uint8Array }> = []
  if (attending || kind === 'cancelled') {
    attachments.push({
      name: 'event.ics',
      mediaType: 'text/calendar',
      bytes: ics({ uid: `${r.id}@events.openbase.one`, title, startsAt: event.startsAt, endsAt: event.endsAt ?? null, location: where || null, description: ticketed ? `${s.code}: ${r.code}` : title, url: manageUrl, cancelled: kind === 'cancelled' }),
    })
  }
  if (attending && ticketed) attachments.push({ name: `${r.code}.png`, mediaType: 'image/png', bytes: qrPng(r.code) })
  return { subject, text, html, attachments }
}

async function deliver(ctx: Ctx, kind: MailKind, r: ReservationRecord, idempotencyKey: string, settings: Promise<SettingsRecord | null> = loadSettings(ctx)): Promise<{ sent: Sent; event?: EventRecord }> {
  if (!r.email) return { sent: 'suppressed' }
  const [account, event, ticket, base] = await Promise.all([
    senderAccount(ctx, settings),
    ctx.db.collection('events').get(r.event),
    ctx.db.collection('ticketTypes').get(r.ticketType),
    settings.then(siteUrlOf),
  ])
  if (!account) return { sent: 'not_set_up', ...(event ? { event } : {}) }
  if (!event) return { sent: 'failed' }
  const manageUrl = base && kind !== 'declined' ? `${base}/r/${r.token}` : null
  const mail = compose(kind, r, event, ticket, manageUrl)
  try {
    const out = await ctx.mailboxes.send({ account: account.id, ...(account.from ? { from: account.from } : {}), to: [r.email], ...mail, idempotencyKey })
    return { sent: out.suppressed.length ? 'suppressed' : 'sent', event }
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'limit' || err.status === 429) return { sent: 'limit', event }
      if (err.code === 'not_found' || err.code === 'forbidden') return { sent: 'not_set_up', event }
    }
    return { sent: 'failed', event }
  }
}

/** Sends the mail a reservation is owed, once: `mailedKey` remembers what went out. */
export async function syncMail(ctx: Ctx, reservationId: string, settings?: Promise<SettingsRecord | null>): Promise<{ reservation: ReservationRecord | null; event?: EventRecord }> {
  const r = await ctx.db.collection('reservations').get(reservationId)
  if (!r?.email) return { reservation: r ?? null }
  const key = mailKey(r)
  if (r.mailedKey === key) return { reservation: r }
  const { sent: state, event } = await deliver(ctx, kindOf(r), r, `${r.id}:${key}`, settings)
  if (state === 'sent' || state === 'suppressed') await ctx.db.collection('reservations').update(r.id, { mailedKey: key, mailState: state })
  else if (r.mailState !== state) await ctx.db.collection('reservations').update(r.id, { mailState: state })
  return { reservation: r, ...(event ? { event } : {}) }
}

export async function sendReminder(ctx: Ctx, r: ReservationRecord, startsAt: string): Promise<Sent> {
  return (await deliver(ctx, 'reminder', r, `${r.id}:reminder:${startsAt}`)).sent
}
