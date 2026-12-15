import type { Answers, FormSpec, Question } from './doc'
import { purpose, response } from './rsvp'

export type GuestFields = { questions: Question[]; variants: { id: string; label: string }[] }

// Only the descriptors used by the guest list cross from the private registration form to the team.
export function guestFields(form?: FormSpec | null): GuestFields {
  return {
    questions: (form?.questions ?? []).map(({ id, type, label, options, purpose }) => ({
      id, type, label, ...(options && { options }), ...(purpose && { purpose }),
    })),
    variants: form?.variants?.map(({ id, label }) => ({ id, label })) ?? [],
  }
}

export type Guest = {
  id: string
  name: string
  variantId: string
  variantLabel: string | null
  email: string
  seats: number
  status: 'declined' | 'confirmed' | 'waitlisted' | 'cancelled'
  code: string
  ticket: string
  answers: Answers
  checkedInAt: string | null
  mailState: string | null
  createdAt: string
}

export function companionKeys(questions: Question[]) {
  return questions.filter(q => purpose(q) === 'companionName' || q.id === 'plus1_nachname').map(q => q.id)
}

function companionName(g: Guest, fields: GuestFields) {
  return companionKeys(fields.questions).map(key => g.answers[key]).filter(Boolean).join(' ')
}

export function guestCells(g: Guest, fields: GuestFields) {
  const companion = companionName(g, fields)
  return {
    name: g.name, companion, email: g.email, ticket: g.ticket, seats: g.seats, code: g.code,
    variant: fields.variants.find(v => v.id === g.variantId)?.label ?? g.variantLabel ?? '',
    status: g.status, checkedIn: g.checkedInAt ?? '', mail: g.mailState ?? '', reserved: g.createdAt,
    ...Object.fromEntries(fields.questions.map(({ id }) => ['answer_' + id, g.answers[id] === true ? '✓' : g.answers[id] ?? ''])),
  }
}

export type GuestFilter = { filter: string; variant: string; query: string }

export function matchesGuest(g: Guest, fields: GuestFields, { filter, variant, query }: GuestFilter) {
  if (variant && g.variantId !== variant) return false
  if (filter === 'arrived') {
    if (g.status !== 'confirmed' || !g.checkedInAt) return false
  } else if (filter === 'hotel' || filter === 'travel' || filter === 'companion') {
    if (g.status !== 'confirmed' || !response(fields.questions, g.answers)[filter]) return false
  } else if (filter !== 'all' && g.status !== filter) return false
  const q = query.trim().toLowerCase()
  return !q || [g.name, g.email, g.code, ...Object.values(g.answers), companionName(g, fields)]
    .some(v => String(v).toLowerCase().includes(q))
}

export type Layout = { hidden: string[]; order: string[]; sizes: Record<string, number> }
export type GuestViews = { active: string; views: { name: string; layout: Layout }[] }
