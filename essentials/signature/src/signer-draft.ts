/** `outside`: someone without an account in the workspace, by name and mail address; otherwise `person` is a member. */
export type SignerDraft = { key: string; id?: string; outside: boolean; person: string | null; name: string; address: string; role: string }

let n = 0
export const blankSigner = (outside = false): SignerDraft => ({ key: `s${++n}`, outside, person: null, name: '', address: '', role: '' })

export function toInput(s: SignerDraft, template: boolean) {
  const id = s.id ? { id: s.id } : {}
  const role = s.role.trim()
  if (template) return { ...id, role }
  return { ...id, ...(s.outside ? { name: s.name.trim(), address: s.address.trim() } : { person: s.person }), ...(role ? { role } : {}) }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Whether a row names someone who can sign: a member, someone outside with name and address, or a role. */
export function signerReady(s: SignerDraft, template: boolean): boolean {
  if (template) return s.role.trim().length > 0
  return s.outside ? s.name.trim().length > 0 && EMAIL.test(s.address.trim()) : !!s.person
}

/** The rows with this member as a signer: in the first row that still names nobody, else at the end. */
export function withMember(rows: SignerDraft[], person: string): SignerDraft[] {
  if (rows.some((s) => !s.outside && s.person === person)) return rows
  const free = rows.findIndex((s) => (s.outside ? !s.name.trim() && !s.address.trim() : !s.person))
  if (free < 0) return [...rows, { ...blankSigner(), person }]
  return rows.map((s, i) => (i === free ? { ...s, outside: false, person } : s))
}
