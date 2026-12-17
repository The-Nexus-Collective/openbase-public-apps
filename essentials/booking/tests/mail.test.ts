import { describe, expect, it } from 'vitest'
import { LOCALES } from '../shared/types'
import { buildCalendarDescription, composeBookingMail, type BookingMailKind } from '../server/mail'
import { newToken, sha256Hex, TOKEN } from '../server/model'

describe('localized mails and tokens', () => {
  const host = { name: 'Ada Lovelace', timeZone: 'Europe/Berlin' }
  const eventType = {
    title: 'Intro Call',
    location: 'video' as const,
    place: null,
    questions: [
      { id: 'topic', label: 'Topic', type: 'text' as const, required: true },
      { id: 'nda', label: 'NDA needed', type: 'checkbox' as const, required: false },
    ],
  }
  const baseBooking = {
    start: '2026-11-10T14:00:00.000Z',
    end: '2026-11-10T14:30:00.000Z',
    guestName: 'Grace Hopper',
    guestTimeZone: 'America/New_York',
    phone: null,
    meetingUrl: 'https://meet.example.com/g/abc',
    cancelReason: 'Flight delayed',
    message: 'Looking forward to meeting',
    answers: { topic: 'Architecture', nda: true },
  }

  it('composes plain text and HTML mails in all 4 supported locales with both guest and host time zones', () => {
    const kinds: BookingMailKind[] = ['confirmed', 'rescheduled', 'cancelled_by_guest', 'cancelled_by_host', 'reminder']
    for (const locale of LOCALES) {
      for (const kind of kinds) {
        const mail = composeBookingMail(kind, { ...baseBooking, locale }, eventType, host, 'https://booking.example.com/m/secret123')
        expect(mail.subject).toContain('Intro Call')
        expect(mail.subject).toContain('Ada Lovelace')
        expect(mail.text).toContain('Grace Hopper')
        expect(mail.text).toContain('America/New_York')
        expect(mail.text).toContain('Europe/Berlin')
        expect(mail.html).toContain(`<html lang="${locale}">`)
        if (kind === 'confirmed' || kind === 'rescheduled' || kind === 'reminder') {
          expect(mail.text).toContain('https://booking.example.com/m/secret123')
          expect(mail.text).toContain('https://meet.example.com/g/abc')
        } else {
          expect(mail.text).not.toContain('https://booking.example.com/m/secret123')
          expect(mail.text).toContain('Flight delayed')
        }
      }
    }
  })

  it('uses the host name once when the event title already names the host', () => {
    const title = 'Kostenloses Erstgespräch mit Ada Lovelace'
    for (const locale of LOCALES) {
      const guest = { ...baseBooking, locale }
      const mail = composeBookingMail('confirmed', guest, { ...eventType, title }, host, null)
      for (const part of [mail.subject, mail.text, mail.html]) expect(part.match(/Ada Lovelace/g)).toHaveLength(1)
    }
  })

  it('omits duplicate host time zone row when guest and host share the same zone and escapes HTML', () => {
    const mail = composeBookingMail(
      'confirmed',
      { ...baseBooking, locale: 'de', guestName: '<script>alert(1)</script>', guestTimeZone: 'Europe/Berlin' },
      eventType,
      host,
      'https://booking.example.com/m/tok',
    )
    expect(mail.text).not.toContain('Zeitzone des Gastgebers')
    expect(mail.html).not.toContain('<script>')
    expect(mail.html).toContain('&lt;script&gt;')
  })

  it('builds calendar event description with message, answers and manage link', () => {
    const desc = buildCalendarDescription({ ...baseBooking, locale: 'en' }, eventType, 'https://booking.example.com/m/tok')
    expect(desc).toContain('Message: Looking forward to meeting')
    expect(desc).toContain('Topic: Architecture')
    expect(desc).toContain('NDA needed: ✓')
    expect(desc).toContain('https://booking.example.com/m/tok')
  })

  it('generates 43-char base64url tokens and deterministic SHA-256 hex digests', async () => {
    const t1 = newToken()
    const t2 = newToken()
    expect(TOKEN.test(t1)).toBe(true)
    expect(TOKEN.test(t2)).toBe(true)
    expect(t1).not.toBe(t2)
    const h1 = await sha256Hex(t1)
    const h1Again = await sha256Hex(t1)
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).toBe(h1Again)
    expect(h1).not.toBe(await sha256Hex(t2))
  })
})
