import { Checkbox, Select, Stack, TextField } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'
import type { Location, Question } from '../types'

export type GuestInput = { name: string; email: string; message: string; phone: string; answers: Record<string, string | boolean> }
export type GuestErrors = Partial<Record<'name' | 'email' | 'phone' | `q_${string}`, string>>

export const emptyGuest = (): GuestInput => ({ name: '', email: '', message: '', phone: '', answers: {} })

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What the visitor must fix before booking, checked before the server checks again. */
export function guestErrors(input: GuestInput, questions: Question[], location: Location, required: string): GuestErrors {
  const out: GuestErrors = {}
  if (!input.name.trim()) out.name = required
  if (!EMAIL.test(input.email.trim())) out.email = required
  if (location === 'phone' && !input.phone.trim()) out.phone = required
  for (const q of questions) {
    if (!q.required) continue
    const v = input.answers[q.id]
    if (q.type === 'checkbox' ? v !== true : typeof v !== 'string' || !v.trim()) out[`q_${q.id}`] = required
  }
  return out
}

export function GuestForm({ value, onChange, questions, location, errors }: { value: GuestInput; onChange: (next: GuestInput) => void; questions: Question[]; location: Location; errors: GuestErrors }) {
  const { t } = useT()
  const answer = (id: string, v: string | boolean) => onChange({ ...value, answers: { ...value.answers, [id]: v } })
  return (
    <Stack gap="md">
      <TextField label={t('yourName')} value={value.name} required autoFocus error={errors.name} onChange={(name) => onChange({ ...value, name })} />
      <TextField label={t('yourEmail')} type="email" value={value.email} required error={errors.email} description={t('emailHint')} onChange={(email) => onChange({ ...value, email })} />
      {location === 'phone' ? <TextField label={t('yourPhone')} value={value.phone} required error={errors.phone} description={t('phoneHint')} onChange={(phone) => onChange({ ...value, phone })} /> : null}
      {questions.map((q) => {
        const error = errors[`q_${q.id}`]
        const v = value.answers[q.id]
        if (q.type === 'checkbox') return <Checkbox key={q.id} label={q.required ? `${q.label} *` : q.label} checked={v === true} onChange={(c) => answer(q.id, c)} />
        if (q.type === 'select')
          return (
            <Select key={q.id} label={q.required ? `${q.label} *` : q.label} value={typeof v === 'string' ? v : ''} placeholder={t('choose')} options={(q.options ?? []).map((o) => ({ value: o, label: o }))} onChange={(o) => answer(q.id, o)} />
          )
        return <TextField key={q.id} label={q.label} required={q.required} multiline={q.type === 'longtext'} value={typeof v === 'string' ? v : ''} error={error} onChange={(s) => answer(q.id, s)} />
      })}
      <TextField label={t('message')} multiline value={value.message} description={t('messageHint')} onChange={(message) => onChange({ ...value, message })} />
    </Stack>
  )
}
