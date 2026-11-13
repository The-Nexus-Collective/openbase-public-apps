import { OpenBaseError } from '@openbase/app-sdk/server'
import type { MailContent } from '../shared/mail-compose'
import type { Ctx } from './model'

export type Delivery = 'sent' | 'suppressed' | 'limit' | 'not_set_up' | 'failed'

export type Sender = { account: string; from?: string }
export type { MailContent }
export { campaignMail, personalMail, valuesOf } from '../shared/mail-compose'

export async function deliver(ctx: Ctx, sender: Sender, to: string, mail: MailContent, idempotencyKey: string): Promise<Delivery> {
  try {
    const out = await ctx.mailboxes.send({ account: sender.account, ...(sender.from ? { from: sender.from } : {}), to: [to], ...mail, idempotencyKey })
    return out.suppressed.length ? 'suppressed' : 'sent'
  } catch (err) {
    if (err instanceof OpenBaseError) {
      if (err.code === 'limit' || err.status === 429) return 'limit'
      if (err.code === 'not_found' || err.code === 'forbidden') return 'not_set_up'
    }
    return 'failed'
  }
}

export const SENDERS_TRIGGER = 'checkSenders'
export const SENDERS_KEY = 'senders'

/**
 * The shared mailbox a card goes out from, as the app reaches it now: the one
 * named, else the first that may send. Runs only where the app acts on its own.
 */
export async function senderFor(ctx: Ctx, account?: string | null, from?: string | null): Promise<Sender> {
  const accounts = (await ctx.mailboxes.accounts()).filter((a) => a.canSend && !a.readOnly)
  const chosen = account ? accounts.find((a) => a.id === account) : accounts[0]
  if (!chosen) throw new OpenBaseError(422, 'no_mailbox', 'The app is not a member of a shared mailbox that may send')
  const address = from ? chosen.addresses.find((a) => a.toLowerCase() === from.toLowerCase()) : undefined
  return { account: chosen.id, ...(address ? { from: address } : {}) }
}

/** The sender as the app last saw it; refuses when the app has no mailbox to send from. */
export async function knownSender(ctx: Ctx, account?: string | null, from?: string | null) {
  const all = await ctx.db.collection('senders').list({ limit: 50 })
  const chosen = account ? all.find((a) => a.account === account) : all[0]
  if (!chosen) {
    throw new OpenBaseError(422, 'no_mailbox', account ? 'The app no longer reaches this mailbox; check the mailboxes again' : 'Add the app to a shared mailbox that may send, then check the mailboxes again')
  }
  const address = from ? (chosen.addresses ?? []).find((a) => a.toLowerCase() === from.toLowerCase()) : undefined
  if (from && !address) throw new OpenBaseError(422, 'not_from_mailbox', 'The mailbox does not send from this address')
  return { account: chosen.account, address: address ?? chosen.primary ?? chosen.addresses?.[0] ?? null }
}

/** Notes the shared mailboxes the app may send from, dropping the ones it no longer reaches. */
export async function checkSenders(ctx: Ctx): Promise<void> {
  const accounts = (await ctx.mailboxes.accounts().catch(() => [])).filter((a) => a.canSend && !a.readOnly)
  const now = new Date().toISOString()
  const known = await ctx.db.collection('senders').list({ limit: 50 })
  for (const k of known) if (!accounts.some((a) => a.id === k.account)) await ctx.db.collection('senders').delete(k.id)
  for (const a of accounts.slice(0, 50)) {
    const row = { name: a.name.slice(0, 200), addresses: a.addresses.slice(0, 20), primary: a.primary ?? null, checkedAt: now }
    const hit = known.find((k) => k.account === a.id)
    if (hit) await ctx.db.collection('senders').update(hit.id, row)
    else await ctx.db.collection('senders').insert({ account: a.id, ...row })
  }
}

export async function optedOut(ctx: Ctx, email: string): Promise<boolean> {
  const [hit] = await ctx.db.collection('optOuts').list({ where: { emailAddress: email.toLowerCase() }, limit: 1 })
  return !!hit
}
