import { createWorker, defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { parseSenders } from '../shared/settings'
import { fill, publicStrings } from '../shared/strings'
import { advance, ensureKey, finishWaiting } from './complete'
import { recordCrmActivity } from './crm'
import {
  cancelDocument,
  cancelRequest,
  createDocument,
  createFromTemplate,
  declineAsMember,
  deleteDocument,
  finishDocument,
  forwardDocument,
  listDocuments,
  listTemplates,
  markViewed,
  readDocument,
  remindSigners,
  renewLink,
  requestsForSubject,
  saveAsTemplate,
  saveFields,
  saveToDrive,
  sendDocument,
  previewFromTemplate,
  sendFromTemplate,
  setSigners,
  signAsMember,
  signingLinkAction,
  signingTask,
  updateDocument,
  sendDraft,
} from './documents'
import { decline, mailLink, sendCode, sign, signing } from './guest'
import { compose, deliver, finishedFiles, mailOwnerCompleted, mailOwnerDeclined, mailOwnerExpired, mailOwnerSent, mailOwnerSigned, syncMail } from './mail'
import { forbidden, invalid, loadSettings, log, notFound, personName, signerName, signersOf, syncProgress, turn } from './model'
import type { Ctx, DocumentRecord } from './model'
import { verifyPdf as verify } from './pdfsign'
import { wordConverted as convertedTrigger } from './word'
import { applyDecline, applySignature } from './sign'

const DAY = 86_400_000

async function requireAdmin(ctx: Ctx): Promise<void> {
  if (ctx.user.role === 'visitor' || !(await ctx.access.me()).isAdmin) throw forbidden('Only workspace admins may do this')
}

const settingsAction = defineAction(
  app,
  { description: 'The settings of the app, the shared mailboxes it found it can send from and the workspace’s signing certificate', effect: 'read' },
  async (_input, ctx) => {
    const settings = await loadSettings(ctx)
    const [key] = await ctx.db.collection('keys').list({ where: { scope: 'site' }, limit: 1 })
    return {
      settings,
      mailboxes: parseSenders(settings?.senders),
      checkedAt: settings?.checkedAt ?? null,
      certificate: key ? { fingerprint: key.fingerprint, validUntil: key.validUntil, der: key.certificate } : null,
    }
  },
)

const checkMail = defineAction(
  app,
  { description: 'Has the app check again which shared mailboxes it can send from', effect: 'write' },
  async (_input, ctx) => {
    await requireAdmin(ctx)
    const settings = await loadSettings(ctx)
    if (settings) await ctx.db.collection('settings').update(settings.id, { checkedAt: null })
    else await ctx.db.collection('settings').insert({ scope: 'site', checkedAt: null })
    return { checking: true }
  },
)

const verifyPdf = defineAction(
  app,
  {
    description: 'Checks the digital signatures of a PDF from the drive or of a signed document: whether the file is unchanged since signing and whether this workspace signed it',
    effect: 'read',
    input: { drive: f.string({ maxLength: 60 }), document: f.string({ maxLength: 40 }) },
  },
  async (input, ctx) => {
    if (!input.drive === !input.document) throw invalid('Name either a drive file or a document')
    let bytes: Uint8Array
    let name: string
    if (input.drive) {
      try {
        const file = await ctx.drive.file(input.drive)
        bytes = file.bytes
        name = file.name
      } catch {
        throw notFound('Drive file')
      }
    } else {
      const doc = await ctx.db.collection('documents').get(input.document!)
      if (!doc) throw notFound('Document')
      const ref = doc.signed ?? doc.file
      bytes = (await ctx.files.read(ref.id)).bytes
      name = ref.name
    }
    const [key] = await ctx.db.collection('keys').list({ where: { scope: 'site' }, limit: 1 })
    const signatures = (await verify(bytes)).map((s) => ({ ...s, ours: !!key && s.fingerprint === key.fingerprint }))
    const last = signatures[signatures.length - 1]
    return {
      name,
      signatures,
      verdict: !signatures.length ? 'unsigned' : signatures.every((s) => s.valid) && last?.coversWholeFile ? (signatures.some((s) => s.ours) ? 'valid' : 'valid_foreign') : 'invalid',
    }
  },
)

// ---------------------------------------------------------------------------
// What the app does on its own

/** Only the app sees the shared mailboxes it is a member of, so it looks itself when a check is due. */
async function checkSenders(ctx: Ctx, id: string): Promise<void> {
  const settings = await ctx.db.collection('settings').get(id)
  if (!settings || settings.checkedAt) return
  let senders: string[] = []
  try {
    senders = (await ctx.mailboxes.accounts()).filter((a) => a.kind === 'shared' && a.canSend).map((a) => `${a.name.replace(/[:\n]/g, ' ')}: ${a.addresses.join(', ')}`)
  } catch {
    senders = []
  }
  await ctx.db.collection('settings').update(settings.id, { senders: senders.join('\n') || null, checkedAt: new Date().toISOString() })
}

const sendersOnCreate = defineTrigger(app, { on: { collection: 'settings', event: 'created' }, as: 'app', description: 'Notes which shared mailboxes the app can send from' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

const sendersOnUpdate = defineTrigger(app, { on: { collection: 'settings', event: 'updated' }, as: 'app', description: 'Checks the shared mailboxes again when a check is due' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

async function tellOwner(ctx: Ctx, doc: DocumentRecord, key: string, body: string): Promise<void> {
  try {
    await ctx.notify({ to: [doc.owner], record: { collection: 'documents', id: doc.id }, title: doc.title, body, path: `/documents/${doc.id}`, key, group: `document:${doc.id}` })
  } catch {
    // The owner sees the state in the app either way.
  }
}

const wordConverted = convertedTrigger(
  async (ctx, doc, expiresAt) => {
    await sendDraft(ctx, doc, { addSignatureFields: true, ...(expiresAt ? { expiresAt } : {}) })
  },
  async (ctx, doc) => {
    await tellOwner(ctx, doc, `word:${doc.id}`, publicStrings(doc.language).activity.word_failed)
  },
)

async function planTimers(ctx: Ctx, doc: DocumentRecord): Promise<void> {
  const sent = new Date(doc.sentAt ?? Date.now()).getTime()
  if (doc.expiresAt) await ctx.timers.set({ trigger: 'expire', key: `expire:${doc.id}`, at: new Date(doc.expiresAt), data: { document: doc.id } })
  const every = doc.remindEvery ?? 0
  const next = sent + every * DAY
  if (every > 0 && (!doc.expiresAt || next < new Date(doc.expiresAt).getTime())) {
    await ctx.timers.set({ trigger: 'remind', key: `remind:${doc.id}`, at: new Date(next), data: { document: doc.id } })
  }
}

const documentMoved = defineTrigger(
  app,
  { on: { collection: 'documents', event: 'transition' }, as: 'app', description: 'Asks the first signers to sign once a document is sent, plans reminders and expiry, and tells everyone how it ended' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const doc = await ctx.db.collection('documents').get(event.recordId)
    if (!doc || doc.kind !== 'document') return
    const t = publicStrings(doc.language)
    if (doc.status === 'sent') {
      await ensureKey(ctx)
      await planTimers(ctx, doc)
      await mailOwnerSent(ctx, doc)
      await recordCrmActivity(ctx, doc, 'sent')
    } else {
      await ctx.timers.cancel({ trigger: 'expire', key: `expire:${doc.id}` })
      await ctx.timers.cancel({ trigger: 'remind', key: `remind:${doc.id}` })
      if (doc.status === 'completed') {
        await tellOwner(ctx, doc, `completed:${doc.id}`, t.activity.completed)
        await mailOwnerCompleted(ctx, doc)
        await recordCrmActivity(ctx, doc, 'completed')
      }
      if (doc.status === 'declined') {
        await tellOwner(ctx, doc, `declined:${doc.id}`, [t.activity.declined, doc.reason].filter(Boolean).join(': '))
        await mailOwnerDeclined(ctx, doc)
      }
      if (doc.status === 'expired') {
        await tellOwner(ctx, doc, `expired:${doc.id}`, t.activity.expired)
        await mailOwnerExpired(ctx, doc)
      }
    }
    await syncMail(ctx, doc.id)
  },
)

const signerChanged = defineTrigger(
  app,
  { on: { collection: 'signers', event: 'updated' }, as: 'app', description: 'Writes a member’s signature into the PDF, notes when a signer opened the document, asks the next signers and completes the document once everyone signed' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const s = await ctx.db.collection('signers').get(event.recordId)
    if (!s) return
    const doc = await ctx.db.collection('documents').get(s.document)
    if (!doc || doc.kind !== 'document' || doc.status === 'draft') return
    if (s.submission) {
      try {
        if (s.submission.kind === 'sign') await applySignature(ctx, s.id, s.submission.values)
        else await applyDecline(ctx, s.id, s.submission.reason)
      } catch {
        await ctx.db.collection('signers').update(s.id, { submission: null })
        if (s.person) {
          await ctx.notify({ to: [s.person], record: { collection: 'documents', id: doc.id }, title: doc.title, body: publicStrings(doc.language).activity.mail_failed, path: `/sign/${s.id}`, key: `failed:${s.id}:${s.submission.at}` }).catch(() => undefined)
        }
      }
    }
    const fresh = (await ctx.db.collection('signers').get(s.id)) ?? s
    if (fresh.viewedAt && !(await ctx.db.collection('activities').count({ signer: fresh.id, kind: 'viewed' }))) await log(ctx, { document: doc.id, kind: 'viewed', signer: fresh })
    if (fresh.status === 'signed') await tellOwner(ctx, doc, `signed:${fresh.id}`, fill('{name}: {what}', { name: await signerName(ctx, fresh), what: publicStrings(doc.language).activity.signed }))
    await syncProgress(ctx, doc.id)
    await advance(ctx, doc.id)
    if (fresh.status === 'signed') await mailOwnerSigned(ctx, doc.id, fresh)
    await syncMail(ctx, doc.id)
  },
)

const forwarded = defineTrigger(
  app,
  { on: { collection: 'activities', event: 'created' }, as: 'app', description: 'Mails the signed document to the address it was forwarded to' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const a = await ctx.db.collection('activities').get(event.recordId)
    if (!a || a.kind !== 'forwarded' || !a.address) return
    const doc = await ctx.db.collection('documents').get(a.document)
    if (!doc || doc.status !== 'completed') return
    const files = await finishedFiles(ctx, doc)
    const mail = compose('forward', doc.language, { name: null, sender: (await personName(ctx, a.actor ?? doc.owner)) ?? 'OpenSignature', title: doc.title, tooLarge: files.tooLarge })
    const state = await deliver(ctx, a.address, mail, `forward:${a.id}`, files.attachments)
    if (state !== 'sent' && state !== 'suppressed' && state !== 'busy') await log(ctx, { document: doc.id, kind: 'mail_failed', detail: `${a.address}: ${state}` })
  },
)

const remind = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Reminds the signers whose turn it is, every few days as the document says' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const id = (event.data as { document?: string } | null)?.document
  const doc = id ? await ctx.db.collection('documents').get(id) : null
  if (!doc || doc.status !== 'sent') return
  const at = new Date().toISOString()
  for (const s of turn(doc, await signersOf(ctx, doc.id))) await ctx.db.collection('signers').update(s.id, { remindAt: at })
  await syncMail(ctx, doc.id)
  const every = doc.remindEvery ?? 0
  const next = Date.now() + every * DAY
  if (every > 0 && (!doc.expiresAt || next < new Date(doc.expiresAt).getTime())) await ctx.timers.set({ trigger: 'remind', key: `remind:${doc.id}`, at: new Date(next), data: { document: doc.id } })
})

const expire = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Ends a document whose signing period ran out' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const id = (event.data as { document?: string } | null)?.document
  const doc = id ? await ctx.db.collection('documents').get(id) : null
  if (!doc || doc.status !== 'sent') return
  await ctx.db.collection('documents').transition(doc.id, 'expire', { data: { endedAt: new Date().toISOString(), waitingFor: [] } })
  await log(ctx, { document: doc.id, kind: 'expired' })
})

const finish = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Tries again to finish a document everyone signed' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { document, tried } = (event.data ?? {}) as { document?: unknown; tried?: unknown }
  if (typeof document === 'string') await advance(ctx, document, typeof tried === 'number' ? tried : 0)
})

const finishOverdue = defineTrigger(app, { on: { schedule: 'hourly', minute: 10 }, as: 'app', description: 'Finishes documents that are still out although everyone signed' }, async (_event, ctx) => {
  await finishWaiting(ctx)
})

const dropPreview = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Deletes a preview an hour after it was made' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const id = (event.data as { preview?: unknown } | null)?.preview
  if (typeof id === 'string') await ctx.db.collection('previews').delete(id).catch(() => undefined)
})

export default createWorker(app, {
  actions: {
    signing,
    markViewed,
    sendCode,
    mailLink,
    sign,
    decline,
    createDocument,
    updateDocument,
    setSigners,
    saveFields,
    sendDocument,
    deleteDocument,
    cancelDocument,
    remindSigners,
    finishDocument,
    renewLink,
    signingLink: signingLinkAction,
    signingTask,
    signAsMember,
    declineAsMember,
    createFromTemplate,
    saveAsTemplate,
    listTemplates,
    sendFromTemplate,
    previewFromTemplate,
    cancelRequest,
    forwardDocument,
    saveToDrive,
    listDocuments,
    readDocument,
    requestsForSubject,
    verifyPdf,
    settings: settingsAction,
    checkMail,
  },
  triggers: { sendersOnCreate, sendersOnUpdate, documentMoved, signerChanged, forwarded, remind, expire, finish, finishOverdue, wordConverted, dropPreview },
})
