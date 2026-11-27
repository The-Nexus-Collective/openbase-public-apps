import type { FormLook, FormQuestion } from '../openbase.app'
import type { Ctx } from './engine'
import { textOf } from './convert'
import { databaseById } from './database'
import { failureOf, isAddress, sendMail, type MailFailure } from './mail'

export const COPY_LANGUAGES = ['en', 'de', 'nb', 'pl'] as const
export type CopyLanguage = (typeof COPY_LANGUAGES)[number]
type CopyIssue = NonNullable<FormLook['copyIssue']>

const WORDS: Record<CopyLanguage, { subject: (form: string) => string; intro: (form: string) => string; title: string; yes: string }> = {
  en: { subject: (form) => `Your answers to ${form}`, intro: (form) => `Thank you. These are the answers you sent with ${form}:`, title: 'Title', yes: 'Yes' },
  de: { subject: (form) => `Ihre Antworten auf ${form}`, intro: (form) => `Danke. Diese Antworten haben Sie mit ${form} gesendet:`, title: 'Titel', yes: 'Ja' },
  nb: { subject: (form) => `Svarene dine på ${form}`, intro: (form) => `Takk. Dette er svarene du sendte med ${form}:`, title: 'Tittel', yes: 'Ja' },
  pl: { subject: (form) => `Twoje odpowiedzi: ${form}`, intro: (form) => `Dziękujemy. Oto odpowiedzi wysłane w formularzu ${form}:`, title: 'Tytuł', yes: 'Tak' },
}

export function copyLanguage(raw: unknown): CopyLanguage {
  const code = typeof raw === 'string' ? raw.slice(0, 2).toLowerCase() : ''
  if (code === 'no' || code === 'nn') return 'nb'
  return (COPY_LANGUAGES as readonly string[]).includes(code) ? (code as CopyLanguage) : 'en'
}

export const copyIssueOf = (failure: MailFailure | null): CopyIssue | null => (failure === 'mail_off' || failure === 'mail_no_sender' ? failure : null)

const addressOf = (v: unknown): string | null => {
  const a = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return isAddress(a) ? a : null
}

export function copyAddress(questions: FormQuestion[], values: Record<string, unknown>): string | null {
  for (const q of questions) {
    const a = q.type === 'email' ? addressOf(values[q.property]) : null
    if (a) return a
  }
  return null
}

export function copyMail(language: CopyLanguage, form: string, lines: [string, string][]): { subject: string; text: string } {
  const w = WORDS[language]
  return { subject: w.subject(form).slice(0, 200), text: [w.intro(form), '', ...lines.map(([name, value]) => `${name}: ${value}`)].join('\n') }
}

export async function scheduleCopy(ctx: Ctx, input: { form: string; look: FormLook; questions: FormQuestion[]; values: Record<string, unknown>; row: string; language: CopyLanguage }): Promise<void> {
  if (input.look.copy !== true || !copyAddress(input.questions, input.values)) return
  await ctx.timers.set({ trigger: 'automationDue', key: `formCopy:${input.row}`, at: new Date(), data: { copy: input.row, form: input.form, language: input.language } })
}

export async function scheduleCopyCheck(ctx: Ctx, form: string): Promise<void> {
  await ctx.timers.set({ trigger: 'automationDue', key: `formCopyCheck:${form}`, at: new Date(), data: { copyCheck: form } })
}

async function turnOff(ctx: Ctx, form: string, look: FormLook, issue: CopyIssue): Promise<void> {
  await ctx.db.collection('forms').update(form, { look: { ...look, copy: false, copyIssue: issue } })
}

export async function checkCopy(ctx: Ctx, form: string): Promise<void> {
  const r = await ctx.db.collection('forms').get(form)
  const look = r?.look ?? {}
  if (!r || look.copy !== true) return
  const issue = await ctx.mail.senders().then(
    (senders): CopyIssue | null => (senders.some((s) => s.kind === 'shared') ? null : 'mail_no_sender'),
    (err: unknown) => copyIssueOf(failureOf(err)),
  )
  if (issue) await turnOff(ctx, r.id, look, issue)
  else if (look.copyIssue) {
    const rest = { ...look }
    delete rest.copyIssue
    await ctx.db.collection('forms').update(r.id, { look: rest })
  }
}

export async function sendCopy(ctx: Ctx, input: { row: string; form: string; language: CopyLanguage }): Promise<void> {
  const r = await ctx.db.collection('forms').get(input.form)
  const look = r?.look ?? {}
  if (!r || look.copy !== true) return
  const [{ schema }, page, [cell]] = await Promise.all([databaseById(ctx, r.database), ctx.db.collection('pages').get(input.row), ctx.db.collection('cells').list({ where: { page: input.row }, limit: 1 })])
  if (!page) return
  const w = WORDS[input.language]
  const values = (cell ?? {}) as Record<string, unknown>
  const lines: [string, string][] = []
  let to: string | null = null
  for (const q of r.questions?.list ?? []) {
    if (q.property === 'title') {
      if (page.title) lines.push([w.title, page.title])
      continue
    }
    const p = schema.properties.find((x) => x.id === q.property)
    if (!p || p.type === 'person' || p.type === 'relation') continue
    const value = p.type === 'checkbox' ? (values[p.slot] === true ? w.yes : null) : textOf(p, values)
    if (!value) continue
    lines.push([p.name, value])
    if (!to && p.type === 'email') to = addressOf(value)
  }
  if (!to) return
  const mail = copyMail(input.language, r.title, lines)
  const issue = copyIssueOf(await sendMail(ctx, { to: [to], subject: mail.subject, text: mail.text, key: `formCopy:${input.row}` }))
  if (issue) await turnOff(ctx, r.id, look, issue)
}
