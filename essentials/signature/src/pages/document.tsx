import { useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  List,
  ListItem,
  Menu,
  Page,
  Properties,
  Property,
  Section,
  Stack,
  Text,
  TextField,
  notify,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { publicStrings } from '../../shared/strings'
import { LOCALES } from '../../shared/types'
import { fill, useFormat, useStrings } from '../i18n'
import { DOC_COLLECTIONS, problem, type DocumentView, type SignerRow } from '../model'
import { SignersDialog } from './signers'
import { PreviewDialog } from './preview'
import { UseTemplateDialog } from './template'

const LANGUAGES: Record<string, string> = { en: 'English', de: 'Deutsch', pl: 'Polski', nb: 'Norsk bokmål' }

type Ask = null | 'send' | 'withdraw' | 'delete' | 'forward' | 'signers' | 'template' | { link: string; name: string } | { renew: SignerRow }

export function DocumentPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const f = useFormat()
  const navigate = useNavigate()
  const id = params.id!
  const { data, error, refresh } = useReadAction<DocumentView>(app, 'readDocument', { document: id }, { collections: DOC_COLLECTIONS })
  const update = useAction(app, 'updateDocument')
  const send = useAction<{ status: string; signNow: string | null }>(app, 'sendDocument')
  const cancel = useAction(app, 'cancelDocument')
  const remind = useAction<{ reminded: number }>(app, 'remindSigners')
  const finish = useAction(app, 'finishDocument')
  const remove = useAction(app, 'deleteDocument')
  const asTemplate = useAction<{ id: string }>(app, 'saveAsTemplate')
  const forward = useAction(app, 'forwardDocument')
  const toDrive = useAction<{ status: string }>(app, 'saveToDrive')
  const linkOf = useAction<{ link: string }>(app, 'signingLink')
  const renew = useAction<{ link: string }>(app, 'renewLink')
  const verify = useAction<{ verdict: keyof typeof t.verify.verdicts }>(app, 'verifyPdf')
  const [ask, setAsk] = useState<Ask>(null)
  const [reason, setReason] = useState('')
  const [address, setAddress] = useState('')
  const [addFields, setAddFields] = useState(true)
  const [renewName, setRenewName] = useState('')
  const [preview, setPreview] = useState<{ file: FileRef; label: string } | null>(null)

  if (error) return <Page title={t.titles.document}><EmptyState title={t.common.error} icon="document" /></Page>
  if (!data) return <Page title={t.titles.document} />
  const { document: doc, signers, activity } = data
  const template = doc.kind === 'template'
  const draft = doc.status === 'draft'
  const editable = doc.mine && draft
  const allSigned = doc.status === 'sent' && signers.length > 0 && signers.every((s) => s.status === 'signed')
  const activityText = publicStrings(f.locale).activity as Record<string, string>
  const files = [
    doc.signedFile ? { file: doc.signedFile, label: t.doc.signedPdf } : { file: doc.file, label: t.doc.currentPdf },
    ...(doc.certificate ? [{ file: doc.certificate, label: t.doc.certificate }] : []),
  ]

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn()
      if (done) void notify(done)
      void refresh()
      return true
    } catch (err) {
      void notify(problem(err, t.common.error))
      return false
    }
  }
  const patch = (p: Record<string, unknown>) => void run(() => update.run({ document: id, ...p }))
  const close = () => setAsk(null)

  const onMenu = async (choice: string) => {
    if (choice === 'delete') setAsk('delete')
    else if (choice === 'saveTemplate') await run(async () => navigate(`/documents/${(await asTemplate.run({ document: id })).id}`), t.doc.templateSaved)
    else if (choice === 'forward') setAsk('forward')
    else if (choice === 'driveSigned' || choice === 'driveCertificate') await run(() => toDrive.run({ document: id, file: choice === 'driveSigned' ? 'signed' : 'certificate' }), t.doc.savedDrive)
    else if (choice === 'verify') await run(async () => notify(t.verify.verdicts[(await verify.run({ document: id })).verdict]))
  }

  const without = signers.filter((s) => !s.fields).length
  const menu = [
    ...(editable ? [{ id: 'delete', label: t.doc.delete, icon: 'trash', tone: 'danger' as const }] : []),
    ...(doc.mine && !template && doc.status !== 'sent' ? [{ id: 'saveTemplate', label: t.doc.saveTemplate, icon: 'copy' }] : []),
    ...(doc.status === 'completed'
      ? [
          { id: 'forward', label: t.doc.forward, icon: 'send' },
          { id: 'driveSigned', label: `${t.doc.toDrive}: ${t.doc.signedPdf}`, icon: 'folder' },
          { id: 'driveCertificate', label: `${t.doc.toDrive}: ${t.doc.certificate}`, icon: 'folder' },
          { id: 'verify', label: t.doc.verify, icon: 'check' },
        ]
      : []),
  ]

  const actions = (
    <Stack direction="horizontal" gap="sm">
      {doc.myTurn ? (
        <Button variant="primary" icon="pen" onPress={() => navigate(`/sign/${doc.myTurn}`)}>
          {t.doc.signNow}
        </Button>
      ) : null}
      {editable ? (
        <Button variant="secondary" icon="edit" onPress={() => navigate(`/documents/${id}/prepare`)}>
          {t.doc.prepare}
        </Button>
      ) : null}
      {editable && !template ? (
        <Button variant="primary" icon="send" onPress={() => setAsk('send')} disabled={!signers.length}>
          {t.doc.send}
        </Button>
      ) : null}
      {template ? (
        <Button variant="primary" icon="add" onPress={() => setAsk('template')}>
          {t.doc.useTemplate}
        </Button>
      ) : null}
      {doc.mine && doc.status === 'sent' ? (
        <>
          {allSigned ? (
            <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void run(() => finish.run({ document: id }), t.doc.finishing)}>
              {t.doc.finish}
            </Button>
          ) : (
            <Button variant="secondary" icon="bell" loading={remind.loading} onPress={() => void run(async () => notify(fill(t.doc.reminded, { n: (await remind.run({ document: id })).reminded })))}>
              {t.doc.remind}
            </Button>
          )}
          <Button variant="danger" onPress={() => setAsk('withdraw')}>
            {t.doc.withdraw}
          </Button>
        </>
      ) : null}
      {menu.length ? <Menu items={menu} onSelect={(c) => void onMenu(c)} /> : null}
    </Stack>
  )

  const signerMenu = (s: SignerRow) =>
    doc.mine && doc.status === 'sent' && !s.person && s.status === 'pending'
      ? [
          { id: 'link', label: t.doc.copyLink, icon: 'link' },
          { id: 'renew', label: t.doc.renew, icon: 'refresh' },
        ]
      : undefined

  const onSigner = async (s: SignerRow, choice: string) => {
    if (choice === 'link') {
      try {
        const { link } = await linkOf.run({ document: id, signer: s.id })
        setAsk({ link, name: s.name })
      } catch (err) {
        void notify(problem(err, t.common.error))
      }
    } else if (choice === 'renew') {
      setAddress(s.address ?? '')
      setRenewName(s.name)
      setAsk({ renew: s })
    }
  }

  const signerState = (s: SignerRow) => {
    const state = s.status === 'pending' ? (doc.status === 'sent' && s.current ? t.signer.current : t.signer.pending) : t.signer[s.status]
    const mail = s.mailState && doc.status === 'sent' && s.status === 'pending' ? t.mailState[s.mailState] : null
    return [s.role, s.person ? null : s.address, state, mail, editable ? fill(t.doc.fields, { n: s.fields }) : null].filter(Boolean).join(' · ')
  }

  return (
    <Page title={doc.title} subtitle={template ? t.status.template : t.status[doc.status]} icon={template ? 'copy' : 'document'} actions={actions}>
      <Stack gap="xl">
        {doc.status === 'declined' ? <Banner tone="danger" title={t.status.declined}>{doc.reason}</Banner> : null}
        {doc.status === 'cancelled' ? <Banner tone="warning" title={t.status.cancelled}>{doc.reason}</Banner> : null}
        {doc.status === 'expired' ? <Banner tone="danger">{t.status.expired}</Banner> : null}
        {doc.status === 'sent' && signers.some((s) => s.mailState && s.mailState !== 'sent' && s.mailState !== 'notified' && s.status === 'pending') ? (
          <Banner tone="warning">{signers.filter((s) => s.mailState && !['sent', 'notified'].includes(s.mailState)).map((s) => `${s.name}: ${t.mailState[s.mailState!]}`).join(' · ')}</Banner>
        ) : null}

        {allSigned ? <Banner tone="info">{t.doc.allSigned}</Banner> : null}

        <Section
          title={t.doc.signers}
          actions={
            editable ? (
              <Button size="sm" variant="secondary" icon="users" onPress={() => setAsk('signers')}>
                {t.doc.editSigners}
              </Button>
            ) : undefined
          }
        >
          {signers.length ? (
            <List>
              {signers.map((s) => (
                <ListItem
                  key={s.id}
                  title={`${s.position}. ${s.name}`}
                  subtitle={signerState(s)}
                  meta={s.signedAt ? f.date(s.signedAt) : s.viewedAt && s.status === 'pending' ? f.date(s.viewedAt) : undefined}
                  {...(s.person ? { person: s.person } : { avatar: { name: s.name } })}
                  marker={s.status === 'signed' ? 'check' : undefined}
                  menu={signerMenu(s)}
                  onMenuSelect={(c) => void onSigner(s, c)}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.doc.noSigners}</Text>
          )}
        </Section>

        <Section title={t.doc.files}>
          <List>
            {files.map((x) => (
              <ListItem key={x.file.id} title={x.label} subtitle={x.file.name} icon="file" onPress={() => setPreview(x)} />
            ))}
          </List>
        </Section>

        <Section title={t.doc.settings}>
          <Properties>
            <Property label={t.doc.title} value={doc.title} readOnly={!editable} onChange={editable ? (v) => patch({ title: String(v) }) : undefined} />
            <Property label={t.doc.message} value={doc.message ?? ''} readOnly={!editable} onChange={editable ? (v) => patch({ message: String(v) || null }) : undefined} />
            {template ? null : <Property label={t.doc.owner} type="person" value={doc.owner} readOnly />}
            <Property
              label={t.doc.order}
              type="select"
              value={doc.order}
              options={[
                { value: 'sequential', label: t.doc.sequential },
                { value: 'parallel', label: t.doc.parallel },
              ]}
              readOnly={!editable}
              onChange={editable ? (v) => patch({ order: v }) : undefined}
            />
            <Property label={t.doc.language} type="select" value={doc.language} options={LOCALES.map((l) => ({ value: l, label: LANGUAGES[l]! }))} readOnly={!editable} onChange={editable ? (v) => patch({ language: v }) : undefined} />
            <Property label={t.doc.remindEvery} value={String(doc.remindEvery)} readOnly={!editable} onChange={editable ? (v) => patch({ remindEvery: Math.max(0, Math.min(30, Number(v) || 0)) }) : undefined} />
            <Property label={t.doc.expiresIn} value={String(doc.expiresIn ?? '')} readOnly={!editable} onChange={editable ? (v) => patch({ expiresIn: Math.max(1, Math.min(365, Number(v) || 30)) }) : undefined} />
            <Property
              label={t.doc.verifyEmail}
              type="select"
              value={doc.verifyEmail ? 'yes' : 'no'}
              options={[
                { value: 'no', label: '–' },
                { value: 'yes', label: '✓' },
              ]}
              readOnly={!editable}
              onChange={editable ? (v) => patch({ verifyEmail: v === 'yes' }) : undefined}
            />
            {template && doc.mine ? (
              <Property
                label={t.doc.public}
                type="select"
                value={doc.public ? 'yes' : 'no'}
                options={[
                  { value: 'no', label: '–' },
                  { value: 'yes', label: '✓' },
                ]}
                onChange={(v) => patch({ public: v === 'yes' })}
              />
            ) : null}
            {doc.mine ? <Property label={t.doc.viewers} type="people" value={doc.viewers} onChange={(v) => patch({ viewers: v })} /> : null}
            {doc.sentAt ? <Property label={t.doc.sentAt} value={f.date(doc.sentAt)} readOnly /> : null}
            {doc.status === 'sent' && doc.expiresAt ? <Property label={t.doc.expiresAt} value={f.date(doc.expiresAt)} readOnly /> : null}
            {doc.completedAt ? <Property label={t.doc.completedAt} value={f.date(doc.completedAt)} readOnly /> : null}
            {doc.sha256 ? <Property label={t.doc.sha} value={doc.sha256} readOnly /> : null}
          </Properties>
        </Section>

        {activity.length ? (
          <Section title={t.doc.trail}>
            <List>
              {[...activity].reverse().map((a, i) => (
                <ListItem key={i} title={activityText[a.kind] ?? a.kind} subtitle={[a.name, a.address, a.detail].filter(Boolean).join(' · ') || undefined} meta={f.date(a.at)} {...(a.actor ? { person: a.actor } : { icon: 'history' })} />
              ))}
            </List>
          </Section>
        ) : null}
      </Stack>

      <Dialog
        open={ask === 'send'}
        title={t.doc.sendTitle}
        description={signers.length === 1 && signers[0]!.person === doc.owner ? t.doc.sendSelfText : t.doc.sendText}
        size="sm"
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onPress={close}>
              {t.common.cancel}
            </Button>
            <Button
              variant="primary"
              icon="send"
              loading={send.loading}
              onPress={() =>
                void run(async () => {
                  const r = await send.run({ document: id, addSignatureFields: without > 0 && addFields })
                  close()
                  if (r.signNow) navigate(`/sign/${r.signNow}`)
                })
              }
            >
              {t.doc.send}
            </Button>
          </>
        }
      >
        {without ? <Checkbox label={t.doc.addFields} checked={addFields} onChange={setAddFields} /> : null}
      </Dialog>

      <Dialog
        open={ask === 'withdraw'}
        title={t.doc.withdrawTitle}
        description={t.doc.withdrawText}
        size="sm"
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onPress={close}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" loading={cancel.loading} onPress={() => void run(async () => (await cancel.run({ document: id, reason: reason.trim() || undefined }), close()))}>
              {t.doc.withdraw}
            </Button>
          </>
        }
      >
        <TextField label={t.doc.reason} value={reason} onChange={setReason} multiline />
      </Dialog>

      <Dialog
        open={ask === 'delete'}
        title={t.doc.deleteTitle}
        size="sm"
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onPress={close}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void run(async () => (await remove.run({ document: id }), close(), navigate(template ? '/templates' : '/')))}>
              {t.doc.delete}
            </Button>
          </>
        }
      />

      <Dialog
        open={ask === 'forward'}
        title={t.doc.forward}
        size="sm"
        onClose={close}
        actions={
          <>
            <Button variant="secondary" onPress={close}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" icon="send" loading={forward.loading} disabled={!address.includes('@')} onPress={() => void run(async () => (await forward.run({ document: id, address: address.trim() }), close()), t.doc.forwarding)}>
              {t.doc.forward}
            </Button>
          </>
        }
      >
        <TextField label={t.doc.forwardTo} type="email" value={address} onChange={setAddress} autoFocus />
      </Dialog>

      {ask && typeof ask === 'object' && 'link' in ask ? (
        <Dialog open title={ask.name} size="md" onClose={close} actions={<Button variant="primary" icon="copy" copy={ask.link} onPress={close}>{t.doc.copyLink}</Button>}>
          <TextField value={ask.link} onChange={() => undefined} />
        </Dialog>
      ) : null}

      {ask && typeof ask === 'object' && 'renew' in ask ? (
        <Dialog
          open
          title={fill(t.doc.renewTitle, { name: ask.renew.name })}
          description={t.doc.renewText}
          size="sm"
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onPress={close}>
                {t.common.cancel}
              </Button>
              <Button
                variant="primary"
                icon="refresh"
                loading={renew.loading}
                onPress={() => void run(async () => setAsk({ link: (await renew.run({ document: id, signer: ask.renew.id, address: address.trim(), name: renewName.trim() })).link, name: renewName.trim() || ask.renew.name }))}
              >
                {t.doc.renew}
              </Button>
            </>
          }
        >
          <Stack gap="sm">
            <TextField label={t.doc.name} value={renewName} onChange={setRenewName} />
            <TextField label={t.doc.email} type="email" value={address} onChange={setAddress} />
          </Stack>
        </Dialog>
      ) : null}

      <PreviewDialog file={preview?.file ?? null} title={preview ? `${doc.title} · ${preview.label}` : ''} onClose={() => setPreview(null)} />
      <SignersDialog open={ask === 'signers'} document={id} template={template} signers={signers} onClose={() => (close(), void refresh())} />
      {template ? <UseTemplateDialog open={ask === 'template'} template={doc} roles={signers} fields={data.fields} onClose={close} /> : null}
    </Page>
  )
}

