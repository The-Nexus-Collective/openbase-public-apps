import type { BookingItem, BookingKind, BookingPlace } from '../shared/mail'

export const BOOKING_MODELS = ['anthropic/claude-haiku-5.5', 'anthropic/claude-haiku-4.5']

const KINDS: BookingKind[] = ['flight', 'train', 'bus', 'boat', 'hotel', 'car', 'restaurant', 'event']

export type Draft = Omit<BookingItem, 'key' | 'inCalendar'>

/* ---------- Time ---------- */

function offsetMinutes(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at))
  const v = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return (Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second')) - Math.floor(at / 1000) * 1000) / 60_000
}

function validZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** A wall-clock time at a place (`2026-11-04T08:45`) as a UTC instant. */
export function zonedToUtc(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local)
  if (!m || !validZone(timeZone)) return null
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!)
  let t = guess - offsetMinutes(timeZone, guess) * 60_000
  const again = guess - offsetMinutes(timeZone, t) * 60_000
  if (again !== t) t = again
  return new Date(t).toISOString()
}

const WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/* ---------- schema.org markup ---------- */

type Node = Record<string, unknown>

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
}

function nodesOf(value: unknown, out: Node[] = []): Node[] {
  if (Array.isArray(value)) for (const v of value) nodesOf(v, out)
  else if (value && typeof value === 'object') {
    const n = value as Node
    if (Array.isArray(n['@graph'])) nodesOf(n['@graph'], out)
    else out.push(n)
  }
  return out
}

function typeOf(n: unknown): string {
  const t = n && typeof n === 'object' ? (n as Node)['@type'] : null
  const name = Array.isArray(t) ? t[0] : t
  return typeof name === 'string' ? name.replace(/^.*[/#]/, '') : ''
}

function str(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null
  if (typeof v === 'number') return String(v)
  if (v && typeof v === 'object' && !Array.isArray(v)) return str((v as Node).name)
  return null
}

function addressText(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null
  if (!v || typeof v !== 'object') return null
  const a = v as Node
  const line = [str(a.streetAddress), [str(a.postalCode), str(a.addressLocality)].filter(Boolean).join(' '), str(a.addressCountry)].filter(Boolean).join(', ')
  return line || null
}

function placeOf(v: unknown, code?: unknown): BookingPlace | null {
  if (!v || typeof v !== 'object') return typeof v === 'string' && v.trim() ? { code: null, name: v.trim(), city: null, address: null } : null
  const n = v as Node
  const address = addressText(n.address)
  const city = n.address && typeof n.address === 'object' ? str((n.address as Node).addressLocality) : null
  const name = str(n.name) ?? city ?? address
  if (!name) return null
  return { code: str(code ?? n.iataCode), name, city, address }
}

function when(v: unknown): { at: string; local: string | null; allDay: boolean } | 'local' | null {
  const s = str(v)
  if (!s) return null
  if (DATE_ONLY.test(s)) return { at: s, local: null, allDay: true }
  if (WITH_ZONE.test(s)) return { at: new Date(s).toISOString(), local: s.slice(0, 16), allDay: false }
  return 'local'
}

function seatOf(r: Node): string | null {
  const ticket = r.reservedTicket as Node | undefined
  const seat = (ticket?.ticketedSeat ?? r.airplaneSeat) as Node | string | undefined
  if (typeof seat === 'string') return seat
  return seat ? str(seat.seatNumber) : null
}

function manageOf(r: Node): string | null {
  const direct = str(r.modifyReservationUrl) ?? str(r.url)
  if (direct && /^https:\/\//i.test(direct)) return direct
  for (const a of nodesOf(r.potentialAction)) {
    const target = a.target ?? a.url
    const url = typeof target === 'string' ? target : target && typeof target === 'object' ? str((target as Node).urlTemplate) : null
    if (url && /^https:\/\//i.test(url)) return url
  }
  return null
}

function travellersOf(r: Node): string[] {
  return nodesOf(r.underName).map((p) => str(p.name)).filter((x): x is string => Boolean(x))
}

function title(kind: BookingKind, from: BookingPlace | null, to: BookingPlace | null, place: BookingPlace | null, name: string | null): string {
  if (from && to) return `${from.city ?? from.name} – ${to.city ?? to.name}`
  return name ?? place?.name ?? kind
}

/**
 * Bookings in the mail's schema.org markup (JSON-LD), the way airlines,
 * railways and hotels annotate confirmations. `local` when a time lacks its
 * offset: then the place's time zone is unknown here.
 */
export function fromMarkup(html: string | null): Draft[] | 'local' | null {
  if (!html) return null
  const blocks = [...html.matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)]
  if (!blocks.length) return null
  const out: Draft[] = []
  for (const b of blocks) {
    let parsed: unknown
    try {
      parsed = JSON.parse(decodeEntities(b[1]!.trim()))
    } catch {
      continue
    }
    for (const r of nodesOf(parsed)) {
      const type = typeOf(r)
      if (!type.endsWith('Reservation')) continue
      const fo = (r.reservationFor ?? {}) as Node
      const base = {
        confirmation: str(r.reservationNumber),
        seat: seatOf(r),
        travellers: travellersOf(r),
        manageUrl: manageOf(r),
        cancelled: /Cancel/i.test(String(r.reservationStatus ?? '')),
      }
      let item: Draft | 'local' | null = null
      const trip = (kind: BookingKind, from: unknown, to: unknown, number: string | null, provider: string | null, fromCode?: unknown, toCode?: unknown): Draft | 'local' | null => {
        const s = when(fo.departureTime)
        const e = when(fo.arrivalTime)
        if (s === 'local' || e === 'local') return 'local'
        if (!s) return null
        const a = placeOf(from, fromCode)
        const z = placeOf(to, toCode)
        return { kind, title: title(kind, a, z, null, null), start: s.at, end: e ? e.at : null, startLocal: s.local, endLocal: e ? e.local : null, allDay: s.allDay, from: a, to: z, place: null, provider, number, ...base }
      }
      if (type === 'FlightReservation') {
        const airline = (fo.airline ?? fo.provider ?? {}) as Node
        const code = str(airline.iataCode)
        const flight = str(fo.flightNumber)
        const number = flight ? (code && !flight.toUpperCase().startsWith(code.toUpperCase()) ? `${code}${flight}` : flight) : null
        const dep = fo.departureAirport as Node | undefined
        const arr = fo.arrivalAirport as Node | undefined
        item = trip('flight', dep, arr, number, str(airline.name), dep?.iataCode, arr?.iataCode)
      } else if (type === 'TrainReservation') {
        item = trip('train', fo.departureStation, fo.arrivalStation, [str(fo.trainName), str(fo.trainNumber)].filter(Boolean).join(' ') || null, str(fo.provider))
      } else if (type === 'BusReservation') {
        item = trip('bus', fo.departureBusStop ?? fo.departureStation, fo.arrivalBusStop ?? fo.arrivalStation, [str(fo.busName), str(fo.busNumber)].filter(Boolean).join(' ') || null, str(fo.provider))
      } else if (type === 'BoatReservation') {
        item = trip('boat', fo.departureBoatTerminal, fo.arrivalBoatTerminal, null, str(fo.provider))
      } else if (type === 'LodgingReservation') {
        const s = when(r.checkinTime ?? r.checkinDate)
        const e = when(r.checkoutTime ?? r.checkoutDate)
        if (s === 'local' || e === 'local') item = 'local'
        else if (s) {
          const place = placeOf(fo)
          item = { kind: 'hotel', title: place?.name ?? 'Hotel', start: s.at, end: e ? e.at : null, startLocal: s.local, endLocal: e ? e.local : null, allDay: s.allDay, from: null, to: null, place, provider: null, number: null, ...base }
        }
      } else if (type === 'RentalCarReservation') {
        const s = when(r.pickupTime)
        const e = when(r.dropoffTime)
        if (s === 'local' || e === 'local') item = 'local'
        else if (s) {
          const a = placeOf(r.pickupLocation)
          const z = placeOf(r.dropoffLocation)
          const car = [str((fo.brand as Node | undefined)?.name), str(fo.name)].filter(Boolean).join(' ') || null
          item = { kind: 'car', title: car ?? a?.name ?? 'Car', start: s.at, end: e ? e.at : null, startLocal: s.local, endLocal: e ? e.local : null, allDay: s.allDay, from: a, to: z, place: null, provider: str(r.provider), number: null, ...base }
        }
      } else if (type === 'FoodEstablishmentReservation' || type === 'EventReservation') {
        const s = when(r.startTime ?? fo.startDate)
        const e = when(r.endTime ?? fo.endDate)
        if (s === 'local' || e === 'local') item = 'local'
        else if (s) {
          const kind: BookingKind = type === 'EventReservation' ? 'event' : 'restaurant'
          const place = kind === 'event' ? placeOf(fo.location) : placeOf(fo)
          item = { kind, title: str(fo.name) ?? place?.name ?? kind, start: s.at, end: e ? e.at : null, startLocal: s.local, endLocal: e ? e.local : null, allDay: s.allDay, from: null, to: null, place, provider: null, number: null, ...base }
        }
      }
      if (item === 'local') return 'local'
      if (item) out.push(item)
    }
  }
  return out.length ? out : null
}

/* ---------- Reading the mail itself ---------- */

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

export function linksOf(html: string | null): string[] {
  if (!html) return []
  const out: string[] = []
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["'](https:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = htmlToText(m[2]!).replace(/\s+/g, ' ').slice(0, 80)
    if (label) out.push(`${label}: ${decodeEntities(m[1]!).slice(0, 400)}`)
    if (out.length >= 40) break
  }
  return out
}

const PLACE = {
  type: 'object',
  properties: { code: { type: 'string' }, name: { type: 'string' }, city: { type: 'string' }, address: { type: 'string' }, timeZone: { type: 'string' } },
  required: ['code', 'name', 'city', 'address', 'timeZone'],
  additionalProperties: false,
}

export const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: KINDS },
          title: { type: 'string' },
          start: { type: 'string' },
          end: { type: 'string' },
          allDay: { type: 'boolean' },
          from: PLACE,
          to: PLACE,
          place: PLACE,
          provider: { type: 'string' },
          number: { type: 'string' },
          confirmation: { type: 'string' },
          seat: { type: 'string' },
          travellers: { type: 'array', items: { type: 'string' } },
          manageUrl: { type: 'string' },
          cancelled: { type: 'boolean' },
        },
        required: ['kind', 'title', 'start', 'end', 'allDay', 'from', 'to', 'place', 'provider', 'number', 'confirmation', 'seat', 'travellers', 'manageUrl', 'cancelled'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
}

export const EXTRACT_SYSTEM = [
  'You read one email and list the bookings it confirms for its recipient: transport legs, stays, rental cars, table reservations and tickets for events.',
  'Only bookings the email itself confirms, changes or cancels count. Offers, advertising, invitations to book, price alerts and newsletters have none: answer an empty list.',
  'One item per leg: a journey with a connection is one item per flight or train, a return trip has its outbound and return legs.',
  'start and end are local wall-clock times where they happen, as YYYY-MM-DDTHH:mm (YYYY-MM-DD with allDay for a date without a time). Departure and arrival places carry the IANA time zone of that place; a stay, table or event carries it in place.',
  'from and to are for legs and car pick-up and drop-off; place is for stays, restaurants and events. Unused places and unknown texts are empty strings.',
  'Copy codes, numbers, names and links exactly as the email writes them; manageUrl is the link to view or change the booking, if the email has one. Leave a field empty rather than guess.',
  'title: for a leg the two cities, e.g. "City A – City B"; otherwise the name of the hotel, restaurant, car or event.',
].join('\n')

type Raw = {
  kind: string
  title: string
  start: string
  end: string
  allDay: boolean
  from: Record<string, string>
  to: Record<string, string>
  place: Record<string, string>
  provider: string
  number: string
  confirmation: string
  seat: string
  travellers: string[]
  manageUrl: string
  cancelled: boolean
}

function rawPlace(p: Record<string, string> | undefined): BookingPlace | null {
  const name = p?.name?.trim() || p?.city?.trim() || p?.code?.trim()
  if (!p || !name) return null
  return { code: p.code?.trim() || null, name, city: p.city?.trim() || null, address: p.address?.trim() || null }
}

function at(local: string, allDay: boolean, zone: string | undefined): string | null {
  if (!local) return null
  if (allDay || DATE_ONLY.test(local)) return DATE_ONLY.test(local.slice(0, 10)) ? local.slice(0, 10) : null
  if (WITH_ZONE.test(local)) return new Date(local).toISOString()
  return zone ? zonedToUtc(local, zone.trim()) : null
}

/** The model's answer as items; entries without a readable start are dropped. */
export function fromModel(json: unknown): Draft[] {
  const items = (json && typeof json === 'object' && Array.isArray((json as { items?: unknown }).items) ? (json as { items: Raw[] }).items : []).slice(0, 20)
  const out: Draft[] = []
  for (const r of items) {
    if (!KINDS.includes(r.kind as BookingKind)) continue
    const leg = r.kind === 'flight' || r.kind === 'train' || r.kind === 'bus' || r.kind === 'boat' || r.kind === 'car'
    const startZone = (leg ? r.from?.timeZone : r.place?.timeZone) || r.place?.timeZone || r.from?.timeZone
    const endZone = (leg ? r.to?.timeZone || r.from?.timeZone : r.place?.timeZone) || startZone
    const allDay = Boolean(r.allDay) || DATE_ONLY.test(r.start)
    const start = at(r.start, allDay, startZone)
    if (!start) continue
    const end = at(r.end, allDay, endZone)
    const url = r.manageUrl?.trim()
    out.push({
      kind: r.kind as BookingKind,
      title: r.title?.trim() || r.kind,
      start,
      end: end && end > start ? end : null,
      startLocal: allDay ? null : r.start.slice(0, 16),
      endLocal: allDay || !(end && end > start) ? null : r.end.slice(0, 16),
      allDay,
      from: rawPlace(r.from),
      to: rawPlace(r.to),
      place: rawPlace(r.place),
      provider: r.provider?.trim() || null,
      number: r.number?.trim() || null,
      confirmation: r.confirmation?.trim() || null,
      seat: r.seat?.trim() || null,
      travellers: (r.travellers ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 20),
      manageUrl: url && /^https:\/\//i.test(url) ? url : null,
      cancelled: Boolean(r.cancelled),
    })
  }
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

export async function keyOf(d: Draft): Promise<string> {
  const basis = [d.kind, d.number ?? d.title, d.confirmation ?? '', d.start.slice(0, 16)].join('|').toLowerCase()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(basis))
  return [...new Uint8Array(hash)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}
