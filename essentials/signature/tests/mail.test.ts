import { OpenBaseError } from '@openbase/app-sdk/server'
import { describe, expect, it } from 'vitest'
import { mailLink } from '../server/guest'
import { compose, mailOwnerCompleted, mailOwnerDeclined, mailOwnerExpired, mailOwnerSent, mailOwnerSigned, syncMail } from '../server/mail'
import { byToken, signerToken } from '../server/model'
import type { Ctx, DocumentRecord, SignerRecord } from '../server/model'
import { applyDecline } from '../server/sign'

type SentMail = {
  account?: string
  to?: string[]
  toPeople?: string[]
  subject?: string
  text?: string
  html?: string
  attachments?: Array<{ name: string; mediaType?: string; bytes: Uint8Array }>
  idempotencyKey?: string
}

type SentNotification = {
  to: string[]
  title: string
  body: string
  path: string
  key: string
}

const OWNER = '0e5a7000-0000-4000-8000-000000000001'
const COLLEAGUE = '0e5a7000-0000-4000-8000-000000000004'

const PEOPLE: Record<string, { id: string; name: string }> = {
  [OWNER]: { id: OWNER, name: 'Alex Owner' },
  [COLLEAGUE]: { id: COLLEAGUE, name: 'Max Colleague' },
}

function makeDoc(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'doc-1',
    version: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    title: 'Salesforce-Vertrag',
    kind: 'document',
    owner: OWNER,
    language: 'de',
    file: { id: 'f-src', name: 'Salesforce-Vertrag.pdf', contentType: 'application/pdf', size: 1000 },
    signed: { id: 'f-signed', name: 'Salesforce-Vertrag - signed.pdf', contentType: 'application/pdf', size: 1200 },
    certificate: { id: 'f-cert', name: 'Salesforce-Vertrag - certificate.pdf', contentType: 'application/pdf', size: 800 },
    status: 'sent',
    order: 'sequential',
    linkKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=',
    expiresAt: '2026-12-31T10:00:00.000Z',
    ...overrides,
  } as DocumentRecord
}

function makeSigner(overrides: Partial<SignerRecord>): SignerRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    version: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    document: 'doc-1',
    position: 1,
    status: 'pending',
    nonce: 'nonce1234567',
    ...overrides,
  } as SignerRecord
}

function fakeCtx(initial: { doc: DocumentRecord; signers: SignerRecord[] }) {
  let doc = { ...initial.doc }
  const signers = new Map(initial.signers.map((s) => [s.id, { ...s }]))
  const mails: SentMail[] = []
  const notifications: SentNotification[] = []
  const activities: Array<Record<string, unknown>> = []

  const ctx = {
    db: {
      collection(name: string) {
        if (name === 'documents') {
          return {
            get: async (id: string) => (id === doc.id ? doc : null),
            transition: async (_id: string, _to: string, opts: { data: Partial<DocumentRecord> }) => (doc = { ...doc, ...opts.data, status: 'declined' }),
          }
        }
        if (name === 'signers') {
          return {
            get: async (id: string) => signers.get(id) ?? null,
            list: async () => [...signers.values()].sort((a, b) => a.position - b.position),
            update: async (id: string, patch: Partial<SignerRecord>) => {
              const cur = signers.get(id)!
              const next = { ...cur, ...patch }
              signers.set(id, next)
              return next
            },
          }
        }
        if (name === 'settings') {
          return { list: async () => [{ id: 's-1', scope: 'site', siteUrl: 'https://sign.example.com' }] }
        }
        if (name === 'activities') {
          return {
            insert: async (entry: Record<string, unknown>) => {
              activities.push(entry)
              return { id: `act-${activities.length}`, ...entry }
            },
          }
        }
        throw new Error(`unexpected collection ${name}`)
      },
    },
    people: {
      get: async (id: string) => PEOPLE[id] ?? null,
    },
    files: {
      read: async (id: string) => ({ bytes: new Uint8Array([1, 2, 3]), file: { id } }),
    },
    mailboxes: {
      accounts: async () => [],
      send: async (message: SentMail) => {
        mails.push(message)
        return { messageId: `msg-${mails.length}`, recipients: message.to ?? [], suppressed: [], suppressedPeople: [] }
      },
    },
    notify: async (n: SentNotification) => {
      notifications.push(n)
      return { id: `n-${notifications.length}` }
    },
  } as unknown as Ctx

  return {
    ctx,
    mails,
    notifications,
    activities,
    setDoc: (patch: Partial<DocumentRecord>) => {
      doc = { ...doc, ...patch }
      return doc
    },
    setSigner: (id: string, patch: Partial<SignerRecord>) => {
      const next = { ...signers.get(id)!, ...patch }
      signers.set(id, next)
      return next
    },
    getSigner: (id: string) => signers.get(id)!,
  }
}

const tokenIn = (mail: SentMail) => /\/s\/([\w-]+)/.exec(mail.text ?? '')![1]!

describe('OpenSignature mail notifications', () => {
  it('mails the creator on send and completion (with signed PDF + certificate) even when the creator is not a signer', async () => {
    const selina = makeSigner({ id: '11111111-1111-4111-8111-111111111111', name: 'Selina', address: 'selina@example.com' })
    const env = fakeCtx({ doc: makeDoc({ status: 'sent' }), signers: [selina] })

    // Document sent: creator gets status email, Selina gets invite email.
    await mailOwnerSent(env.ctx, env.setDoc({ status: 'sent' }))
    await syncMail(env.ctx, 'doc-1')
    expect(env.mails).toHaveLength(2)
    expect(env.mails[0]).toMatchObject({
      toPeople: [OWNER],
      subject: 'Zur Unterschrift gesendet: Salesforce-Vertrag',
      idempotencyKey: 'owner:doc-1:sent',
    })
    expect(env.mails[0]!.text).toContain('Selina')
    expect(env.mails[1]).toMatchObject({
      to: ['selina@example.com'],
      subject: 'Bitte unterschreiben: Salesforce-Vertrag',
    })

    // Selina signs and document immediately completes: no redundant progress email,
    // both Selina and the creator get the completed email with PDF + certificate attached.
    env.setSigner(selina.id, { status: 'signed' })
    const completedDoc = env.setDoc({ status: 'completed' })
    await mailOwnerSigned(env.ctx, 'doc-1', env.getSigner(selina.id))
    await mailOwnerCompleted(env.ctx, completedDoc)
    await syncMail(env.ctx, 'doc-1')

    const completedMails = env.mails.slice(2)
    expect(completedMails).toHaveLength(2)
    expect(completedMails[0]).toMatchObject({
      toPeople: [OWNER],
      subject: 'Von allen unterschrieben: Salesforce-Vertrag',
      idempotencyKey: 'owner:doc-1:completed',
    })
    expect(completedMails[0]!.attachments?.map((a) => a.name)).toEqual([
      'Salesforce-Vertrag - signed.pdf',
      'Salesforce-Vertrag - certificate.pdf',
    ])
    expect(completedMails[0]!.text).toContain('https://sign.example.com/documents/doc-1')

    expect(completedMails[1]).toMatchObject({
      to: ['selina@example.com'],
      subject: 'Von allen unterschrieben: Salesforce-Vertrag',
    })
    expect(completedMails[1]!.attachments?.map((a) => a.name)).toEqual([
      'Salesforce-Vertrag - signed.pdf',
      'Salesforce-Vertrag - certificate.pdf',
    ])
  })

  it('keeps the creator updated as each signer signs and emails internal signers too', async () => {
    const selina = makeSigner({ id: '11111111-1111-4111-8111-111111111111', position: 1, name: 'Selina', address: 'selina@example.com' })
    const max = makeSigner({ id: '22222222-2222-4222-8222-222222222222', position: 2, person: COLLEAGUE })
    const env = fakeCtx({ doc: makeDoc({ status: 'sent', order: 'sequential' }), signers: [selina, max] })

    await mailOwnerSent(env.ctx, env.setDoc({ status: 'sent' }))
    await syncMail(env.ctx, 'doc-1')
    expect(env.mails.map((m) => m.subject)).toEqual([
      'Zur Unterschrift gesendet: Salesforce-Vertrag',
      'Bitte unterschreiben: Salesforce-Vertrag',
    ])

    // 1st signer (Selina) signs -> creator gets (1/2) progress email, internal 2nd signer (Max) gets notify + invite email.
    env.setSigner(selina.id, { status: 'signed' })
    await mailOwnerSigned(env.ctx, 'doc-1', env.getSigner(selina.id))
    await syncMail(env.ctx, 'doc-1')

    const progress = env.mails[2]!
    expect(progress).toMatchObject({
      toPeople: [OWNER],
      subject: 'Unterschrieben (1/2): Salesforce-Vertrag',
      idempotencyKey: `owner:doc-1:signed:${selina.id}`,
    })
    expect(progress.text).toContain('Selina')
    expect(progress.text).toContain('Max Colleague')

    const maxInvite = env.mails[3]!
    expect(maxInvite).toMatchObject({
      toPeople: [COLLEAGUE],
      subject: 'Bitte unterschreiben: Salesforce-Vertrag',
    })
    expect(maxInvite.text).toContain(`https://sign.example.com/s/${max.id}_`)
    expect(env.notifications).toHaveLength(1)
    expect(env.notifications[0]!.to).toEqual([COLLEAGUE])

    // 2nd signer (Max) signs -> completed: Selina, Max, and Alex (owner) all receive the completed email with PDF + certificate.
    env.setSigner(max.id, { status: 'signed' })
    const done = env.setDoc({ status: 'completed' })
    await mailOwnerSigned(env.ctx, 'doc-1', env.getSigner(max.id))
    await mailOwnerCompleted(env.ctx, done)
    await syncMail(env.ctx, 'doc-1')

    const finalMails = env.mails.slice(4)
    expect(finalMails).toHaveLength(3)
    expect(finalMails.map((m) => m.to?.[0] ?? m.toPeople?.[0]).sort()).toEqual([OWNER, COLLEAGUE, 'selina@example.com'].sort())
    for (const m of finalMails) {
      expect(m.subject).toBe('Von allen unterschrieben: Salesforce-Vertrag')
      expect(m.attachments).toHaveLength(2)
    }
  })

  it('[S50] the mail to a colleague carries a link that opens their signer without signing in', async () => {
    const max = makeSigner({ id: '22222222-2222-4222-8222-222222222222', person: COLLEAGUE })
    const env = fakeCtx({ doc: makeDoc(), signers: [max] })
    await syncMail(env.ctx, 'doc-1')
    const invite = tokenIn(env.mails[0]!)
    expect((await byToken(env.ctx, invite))?.signer.id).toBe(max.id)

    env.setSigner(max.id, { remindAt: '2026-12-05T10:00:00.000Z' })
    await syncMail(env.ctx, 'doc-1')
    expect(tokenIn(env.mails[1]!)).toBe(invite)
  })

  it('the mail to a creator who signs alone opens their signing page without signing in', async () => {
    const own = makeSigner({ id: '22222222-2222-4222-8222-222222222222', person: OWNER })
    const env = fakeCtx({ doc: makeDoc(), signers: [own] })
    await mailOwnerSent(env.ctx, makeDoc())
    expect((await byToken(env.ctx, tokenIn(env.mails[0]!)))?.signer.id).toBe(own.id)
  })

  it('[S51] a link built with the key the owner can read does not open a colleague’s signer', async () => {
    const max = makeSigner({ id: '22222222-2222-4222-8222-222222222222', person: COLLEAGUE })
    const env = fakeCtx({ doc: makeDoc(), signers: [max] })
    const forged = (await signerToken(makeDoc(), { ...max, person: undefined }))!
    expect(await byToken(env.ctx, forged)).toBeNull()
    await syncMail(env.ctx, 'doc-1')
    expect(await byToken(env.ctx, forged)).toBeNull()
  })

  it('a colleague who declines by link is named in the trail, but not as someone signed in', async () => {
    const max = makeSigner({ id: '22222222-2222-4222-8222-222222222222', person: COLLEAGUE })
    const env = fakeCtx({ doc: makeDoc(), signers: [max] })
    await applyDecline(env.ctx, max.id, 'Falscher Betrag', { byLink: true })
    expect(env.activities[0]).toMatchObject({ kind: 'declined', name: 'Max Colleague' })
    expect(env.activities[0]).not.toHaveProperty('actor')
  })

  it('does not double-email the creator on completion when the creator is also one of the signers', async () => {
    const selina = makeSigner({ id: '11111111-1111-4111-8111-111111111111', position: 1, name: 'Selina', address: 'selina@example.com', status: 'signed' })
    const ownerSigner = makeSigner({ id: '22222222-2222-4222-8222-222222222222', position: 2, person: OWNER, status: 'signed' })
    const env = fakeCtx({ doc: makeDoc({ status: 'completed' }), signers: [selina, ownerSigner] })

    await mailOwnerCompleted(env.ctx, env.setDoc({ status: 'completed' }))
    await syncMail(env.ctx, 'doc-1')

    const ownerMails = env.mails.filter((m) => m.toPeople?.includes(OWNER))
    expect(ownerMails).toHaveLength(1)
    expect(ownerMails[0]!.attachments).toHaveLength(2)
  })

  it('mails the creator when a document is declined or expires', async () => {
    const selina = makeSigner({ id: '11111111-1111-4111-8111-111111111111', name: 'Selina', address: 'selina@example.com', status: 'declined' })
    const env = fakeCtx({ doc: makeDoc({ status: 'declined', reason: 'Falscher Betrag' }), signers: [selina] })

    await mailOwnerDeclined(env.ctx, env.setDoc({ status: 'declined', reason: 'Falscher Betrag' }))
    expect(env.mails[0]).toMatchObject({
      toPeople: [OWNER],
      subject: 'Abgelehnt: Salesforce-Vertrag',
      idempotencyKey: 'owner:doc-1:declined',
    })
    expect(env.mails[0]!.text).toContain('Selina')
    expect(env.mails[0]!.text).toContain('Falscher Betrag')

    await mailOwnerExpired(env.ctx, env.setDoc({ status: 'expired' }))
    expect(env.mails[1]).toMatchObject({
      toPeople: [OWNER],
      subject: 'Abgelaufen: Salesforce-Vertrag',
      idempotencyKey: 'owner:doc-1:expired',
    })
  })

  it('a colleague asking again for a link that could not be mailed is not told it is on its way', async () => {
    const max = makeSigner({ person: COLLEAGUE, mailState: 'sent', mailedKey: 'invite:nonce1234567' })
    const env = fakeCtx({ doc: makeDoc({ expiresAt: '2099-12-31T10:00:00.000Z' }), signers: [max] })
    env.ctx.mailboxes.send = async () => {
      throw new Error('mail is down')
    }
    for (let i = 0; i < 2; i++) await expect(mailLink({ signer: max.id }, env.ctx)).rejects.toMatchObject({ code: 'mail_failed' })
    expect(env.notifications).toHaveLength(1)
  })

  it('a colleague asking for a link another run is mailing right now is told it is on its way', async () => {
    const max = makeSigner({ person: COLLEAGUE, mailState: 'notified', mailedKey: 'invite:nonce1234567' })
    const env = fakeCtx({ doc: makeDoc({ expiresAt: '2099-12-31T10:00:00.000Z' }), signers: [max] })
    env.ctx.mailboxes.send = async () => {
      throw new OpenBaseError(409, 'conflict', 'being sent')
    }
    await expect(mailLink({ signer: max.id }, env.ctx)).resolves.toEqual({ sent: true })
  })

  it('composes localized creator status mails in all supported locales', () => {
    for (const locale of ['en', 'de', 'pl', 'nb']) {
      for (const kind of ['sent', 'signed', 'declined', 'expired'] as const) {
        const m = compose(kind, locale, {
          name: 'Alex',
          sender: 'Alex',
          title: 'Contract',
          signer: 'Selina',
          signers: 'Selina, Max',
          waiting: 'Max',
          reason: 'Wrong date',
          signed: 1,
          total: 2,
          link: 'https://sign.example.com/documents/doc-1',
        })
        expect(m.subject).toContain('Contract')
        expect(m.subject).not.toMatch(/\{\w+\}/)
        expect(m.text).not.toMatch(/\{\w+\}/)
        expect(m.html).toContain('https://sign.example.com/documents/doc-1')
      }
    }
  })
})
