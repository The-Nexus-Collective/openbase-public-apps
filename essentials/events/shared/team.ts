import type { Person } from '@openbase/app-sdk'

type Labels = { member: string; guest: string; unavailable: string }

export function teamMemberLabel(person: Pick<Person, 'role' | 'name'> | undefined, email: string | undefined, loading: boolean, labels: Labels) {
  const name = person?.name.trim()
  // The directory substitutes this sentinel when there is no profile name.
  if (name && name !== 'Unnamed member') return name
  if (email?.trim()) return email.trim()
  if (!person) return loading ? '…' : labels.unavailable
  return person.role === 'guest' ? labels.guest : labels.member
}
