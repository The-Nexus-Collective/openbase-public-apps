import type { Answers, Question } from './doc'

/** Older pages predate explicit question purposes. Only recognize their stable keys, never guess from prose or option order. */
const legacy: Record<string, Purpose> = {
  teilnahme: 'attendance',
  plus1: 'companion',
  plus1_name: 'companionName',
  hotel: 'hotel',
  hotel_zimmer: 'room',
  anreise: 'travel',
  anreise_von: 'origin',
  anreise_mittel: 'transport',
}
export const PURPOSES = ['attendance', 'companion', 'companionName', 'hotel', 'room', 'travel', 'origin', 'transport'] as const
export type Purpose = (typeof PURPOSES)[number]
const yes = new Set(['yes', 'ja', 'tak'])
const no = new Set(['no', 'nein', 'nei', 'nie'])

function choice(value: string | boolean | undefined) {
  if (typeof value !== 'string') return value
  const key = value.trim().toLowerCase()
  return yes.has(key) ? true : no.has(key) ? false : undefined
}

export function purpose(q: Question): Purpose | undefined {
  const role = q.purpose ?? (Object.hasOwn(legacy, q.id) ? legacy[q.id] : undefined)
  if (role === 'attendance' || role === 'companion' || role === 'hotel' || role === 'travel') {
    if (q.type === 'checkbox' && role !== 'attendance') return role
    if (q.type !== 'select' || q.options?.length !== 2 || !q.options.some((s) => choice(s) === true) || !q.options.some((s) => choice(s) === false)) return undefined
  }
  return role
}

export function response(questions: Question[], answers: Answers) {
  const fields = new Map(questions.map((q) => [purpose(q), q]))
  const answer = (key: Purpose) => answers[fields.get(key)?.id ?? '']
  const declined = choice(answer('attendance')) === false
  const companion = !declined && choice(answer('companion')) === true
  const hotel = !declined && choice(answer('hotel')) === true
  const travel = !declined && choice(answer('travel')) === true
  function visible(q: Question) {
    const key = purpose(q)
    if (declined) return key === 'attendance'
    if (key === 'companionName' && fields.has('companion')) return companion
    if (key === 'room' && fields.has('hotel')) return hotel
    if ((key === 'origin' || key === 'transport') && fields.has('travel')) return travel
    return true
  }
  return { declined, companion, hotel, travel, visible, hasCompanion: fields.has('companion'), hasAttendance: fields.has('attendance') }
}

export type RegistrationMode = 'simple' | 'ticket'

/** Only unbooked, single-option RSVP invitations pre-dating the switch default to simple. */
export function registrationMode(
  event: { registrationMode?: RegistrationMode | null; page?: { form: { questions: Question[] } } | null },
  tickets: { lastBookedAt?: string | null; price?: string | null; hidden?: boolean | null; capacity: number }[],
): RegistrationMode {
  if (event.registrationMode) return event.registrationMode
  const [only] = tickets
  return tickets.length === 1 && only && !only.hidden && !only.price && !only.lastBookedAt && only.capacity > 0 &&
    event.page?.form.questions.some(q => purpose(q) === 'attendance') ? 'simple' : 'ticket'
}
