import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { sha256Hex, toBase64 } from '../shared/bytes'
import type { FieldValue } from '../shared/types'
import { compose, deliver, syncMail } from './mail'
import { byToken, conflict, fieldsOf, fileUrl, invalid, log, notFound, personName, signerName, signersOf } from './model'
import type { Ctx, DocumentRecord, SignerRecord } from './model'
import { applyDecline, applySignature, blocked, refuse, signingField } from './sign'

const CODE_MINUTES = 10
const CODE_TRIES = 5
/** How long a link asked for again counts as on its way, so nobody fills a colleague's mailbox. */
const MAIL_LINK_WAIT_MS = 5 * 60_000
/** Guests get the PDF inside the answer; larger ones they get by mail once signed. */
const MAX_INLINE = 20 * 1024 * 1024

const TOKEN_INPUT = { token: f.string({ required: true, maxLength: 80 }) }

async function guest(ctx: Ctx, token: string) {
  const found = await byToken(ctx, token)
  if (!found) throw notFound('Signature request')
  return found
}

async function inline(ctx: Ctx, ref: { id: string; size: number } | null | undefined): Promise<string | null> {
  if (!ref || ref.size > MAX_INLINE) return null
  return toBase64((await ctx.files.read(ref.id)).bytes)
}

/** The code is for signers outside the workspace, as the setting says. */
const asksCode = (doc: DocumentRecord, signer: SignerRecord) => !!doc.verifyEmail && !signer.person

const codeHash = (signer: string, code: string) => sha256Hex(new TextEncoder().encode(`${signer}:${code}`))

export const signing = defineAction(
  app,
  {
    description: 'What a signer sees on the page of their link: the document, its PDF, their fields and whose turn it is',
    effect: 'read',
    public: true,
    input: TOKEN_INPUT,
  },
  async (input, ctx) => {
    const { signer, doc } = await guest(ctx, input.token)
    const signers = await signersOf(ctx, doc.id)
    const open = doc.status === 'sent' && signer.status === 'pending'
    const fields = open ? (await fieldsOf(ctx, doc.id)).filter((x) => x.signer === signer.id).map((x) => signingField(x, true)) : []
    const completed = doc.status === 'completed'
    return {
      document: {
        title: doc.title,
        message: doc.message ?? null,
        status: doc.status,
        language: doc.language,
        expiresAt: doc.expiresAt ?? null,
        sender: (await personName(ctx, doc.owner)) ?? null,
        verifyEmail: asksCode(doc, signer),
      },
      signer: { name: signer.person ? await personName(ctx, signer.person) : (signer.name ?? null), address: signer.address ?? null, status: signer.status, viewed: !!signer.viewedAt, codeSent: !!signer.codeHash && !!signer.codeUntil && new Date(signer.codeUntil).getTime() > Date.now() },
      blocked: blocked(doc, signer, signers),
      signers: await Promise.all(signers.map(async (s) => ({ name: await signerName(ctx, s), status: s.status, me: s.id === signer.id }))),
      fields,
      pdf: await inline(ctx, completed ? doc.signed : doc.file),
      name: completed && doc.signed ? doc.signed.name : doc.file.name,
      links: completed ? { signed: await fileUrl(ctx, doc.signed), certificate: await fileUrl(ctx, doc.certificate) } : null,
    }
  },
)

export const sendCode = defineAction(
  app,
  {
    description: 'Mails a guest signer the one-time code that confirms their address before they sign, when the document asks for it',
    effect: 'write',
    public: true,
    input: TOKEN_INPUT,
  },
  async (input, ctx) => {
    const { signer, doc } = await guest(ctx, input.token)
    const reason = blocked(doc, signer, await signersOf(ctx, doc.id))
    if (reason) refuse(reason)
    if (!doc.verifyEmail || !signer.address) throw conflict('This document needs no code', 'no_code')
    const now = Date.now()
    if (signer.codeUntil && new Date(signer.codeUntil).getTime() - (CODE_MINUTES - 1) * 60_000 > now) throw conflict('A code was sent a moment ago', 'wait')
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0')
    const until = new Date(now + CODE_MINUTES * 60_000).toISOString()
    const mail = compose('code', doc.language, { name: signer.name ?? null, sender: (await personName(ctx, doc.owner)) ?? 'OpenSignature', title: doc.title, code })
    const state = await deliver(ctx, signer.address, mail, `${signer.id}:code:${until}`)
    if (state !== 'sent') throw conflict('The code could not be mailed; try again later', 'mail_failed')
    await ctx.db.collection('signers').update(signer.id, { codeHash: await codeHash(signer.id, code), codeUntil: until, codeTries: 0 })
    await log(ctx, { document: doc.id, kind: 'code_sent', signer })
    return { sent: true, until }
  },
)

export const mailLink = defineAction(
  app,
  {
    description: 'Mails a member the personal link of a document they are to sign, to their own address only; for earlier links that open only after signing in',
    effect: 'write',
    public: true,
    input: { signer: f.string({ required: true, maxLength: 40 }) },
  },
  async (input, ctx) => {
    const signer = await ctx.db.collection('signers').get(input.signer)
    const doc = signer?.person ? await ctx.db.collection('documents').get(signer.document) : null
    if (!signer || !doc || doc.kind !== 'document') throw notFound('Signature request')
    const reason = blocked(doc, signer, await signersOf(ctx, doc.id))
    if (reason) refuse(reason)
    const now = Date.now()
    let state = signer.mailState
    if (!signer.remindAt || now - new Date(signer.remindAt).getTime() >= MAIL_LINK_WAIT_MS) {
      await ctx.db.collection('signers').update(signer.id, { remindAt: new Date(now).toISOString() })
      const mailed = (await syncMail(ctx, doc.id)).get(signer.id)
      state = mailed === 'busy' ? 'sent' : (mailed ?? (await ctx.db.collection('signers').get(signer.id))?.mailState)
    }
    if (state !== 'sent') throw conflict('The link could not be mailed; try again later', 'mail_failed')
    return { sent: true }
  },
)

export const sign = defineAction(
  app,
  {
    description: 'Signs through the link of a signer with the values for their fields; needs their consent and, when the document asks for it, the code mailed to a signer outside the workspace',
    effect: 'write',
    public: true,
    input: {
      ...TOKEN_INPUT,
      values: f.json<Record<string, FieldValue>>({ required: true, description: 'What the signer enters, by field id: {"<field id>": {"text": "…"}}, {"checked": true} or {"drawing": {"d": "M10 40 L60 12", "w": 600, "h": 200}}.' }),
      consent: f.boolean({ required: true }),
      code: f.string({ maxLength: 12 }),
    },
  },
  async (input, ctx) => {
    if (!input.consent) throw invalid('Agree to sign electronically first')
    const { signer, doc } = await guest(ctx, input.token)
    const reason = blocked(doc, signer, await signersOf(ctx, doc.id))
    if (reason) refuse(reason)
    if (signer.submission) throw conflict('Your signature is being written into the document', 'waiting')
    if (asksCode(doc, signer)) {
      const valid = !!signer.codeHash && !!signer.codeUntil && new Date(signer.codeUntil).getTime() > Date.now() && (signer.codeTries ?? 0) < CODE_TRIES
      if (!valid || !input.code || (await codeHash(signer.id, input.code.trim())) !== signer.codeHash) {
        if (valid) {
          const tries = (signer.codeTries ?? 0) + 1
          await ctx.db.collection('signers').update(signer.id, { codeTries: tries })
        }
        throw conflict('The code is wrong or no longer valid', 'wrong_code')
      }
    }
    const signed = await applySignature(ctx, signer.id, input.values ?? {}, { byLink: true })
    if (asksCode(doc, signer)) await ctx.db.collection('signers').update(signed.id, { codeHash: null, codeUntil: null })
    return { status: signed.status }
  },
)

export const decline = defineAction(
  app,
  { description: 'Declines to sign through the link of a signer, with a reason; the document ends for everyone', effect: 'write', public: true, input: { ...TOKEN_INPUT, reason: f.string({ maxLength: 500 }) } },
  async (input, ctx) => {
    const { signer } = await guest(ctx, input.token)
    await applyDecline(ctx, signer.id, input.reason ?? '', { byLink: true })
    return { status: 'declined' }
  },
)
