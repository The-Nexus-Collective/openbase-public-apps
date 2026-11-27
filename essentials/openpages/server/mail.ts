import { OpenBaseError } from '@openbase/app-sdk/server'
import type { DatabaseSchema, MailStep } from '../openbase.app'
import type { Ctx } from './engine'

export const MAIL_TO_MAX = 20
const SUBJECT_MAX = 200
const MESSAGE_MAX = 2_000
const ADDRESS = /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/

export const MAIL_FAILURES = ['mail_off', 'mail_no_sender', 'mail_limit', 'mail_refused', 'mail_failed'] as const
export type MailFailure = (typeof MAIL_FAILURES)[number]

const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export const isAddress = (v: unknown): v is string => typeof v === 'string' && v.length <= 320 && ADDRESS.test(v)

export function cleanMail(schema: DatabaseSchema, s: Record<string, unknown>): MailStep {
  const given = Array.isArray(s.to) ? s.to : []
  const to = [...new Set(given.map((a) => (typeof a === 'string' ? a.trim().toLowerCase() : '')).filter(Boolean))]
  if (to.length > MAIL_TO_MAX) throw invalid(`Send mail to up to ${MAIL_TO_MAX} addresses`, ['to'])
  if (to.some((a) => !isAddress(a))) throw invalid('Someone is not a mail address', ['to'])
  const property = s.property ? schema.properties.find((p) => p.id === s.property && p.type === 'email') : null
  if (s.property && !property) throw invalid('Send mail to the addresses of an email property of this database', ['property'])
  if (!to.length && !property) throw invalid('Say who gets the mail', ['to'])
  const subject = typeof s.subject === 'string' ? s.subject.trim().slice(0, SUBJECT_MAX) : ''
  if (!subject) throw invalid('The mail needs a subject', ['subject'])
  const message = typeof s.message === 'string' ? s.message.trim().slice(0, MESSAGE_MAX) : ''
  return { kind: 'mail', to, property: property?.id ?? null, subject, message }
}

export function addressesOf(step: MailStep, values: Record<string, unknown>): string[] {
  const raw = step.property ? values[step.property] : null
  const own = typeof raw === 'string' ? raw.split(/[,;\s]+/).map((a) => a.trim().toLowerCase()).filter(isAddress) : []
  return [...new Set([...step.to, ...own])]
}

async function keyOf(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return `mail:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

export function failureOf(err: unknown): MailFailure {
  const code = isObject(err) ? err.code : null
  const issues = isObject(err) && Array.isArray(err.issues) ? err.issues : []
  if (issues.includes('mail: off')) return 'mail_off'
  if (issues.includes('mail: no_sender')) return 'mail_no_sender'
  if (code === 'limit' || code === 'rate_limited') return 'mail_limit'
  if (code === 'forbidden' || code === 'invalid') return 'mail_refused'
  return 'mail_failed'
}

export async function sendMail(ctx: Ctx, input: { to: string[]; subject: string; text: string; key: string }): Promise<MailFailure | null> {
  if (!input.to.length) return null
  try {
    await ctx.mail.send({ to: input.to, subject: input.subject, text: input.text, idempotencyKey: await keyOf(input.key) })
    return null
  } catch (err) {
    const failure = failureOf(err)
    if (failure === 'mail_failed') console.error('openpages: a mail step failed', err instanceof Error ? err.name : 'error')
    return failure
  }
}

export const mailText = (message: string, title: string) => [message, title].filter(Boolean).join('\n\n')
