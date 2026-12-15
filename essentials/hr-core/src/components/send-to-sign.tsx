import { useEffect, useRef, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import type { FileRef } from '@openbase/app-sdk'
import { Banner, Button, Dialog, Disclosure, FilePreview, Form, List, ListItem, notify, PeopleField, Section, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { SigningState } from '../../shared/signing'
import { attempt, formatDate } from '../hr'
import { useT, type Key, type T } from '../i18n'

type TemplateView = { id: string; title: string; language?: string | null; roles: string[]; values: { key: string; required: boolean; label?: string | null; value: string | null }[] }
type Templates = { available: boolean; templates: TemplateView[]; keys?: { key: string; label: string | null }[] }
type SigningView = { id: string; title: string; state: SigningState; note?: string | null; createdAt: string; sentBy?: string | null }
type Category = { id: string; name: string }
type SignerForm = { kind: 'member' | 'outside'; person: string; name: string; address: string }

/** Why a send to sign was refused, in the person's language by its code (OPEN-311); the server's English text is for agents. */
export function signRefusalText(t: T, refusal: { code?: string | null; missing?: string[] | null }, otherwise: Key = 'signRefused'): string {
  if (refusal.missing?.length) return t('signMissing', { keys: refusal.missing.join(', ') })
  switch (refusal.code) {
    case 'forbidden':
      return t('signNotAllowed')
    case 'not_found':
      return t('signGone')
    case 'noSigner':
      return t('signNoSigner')
    case 'templateNoSigner':
      return t('signTemplateNoSigner')
    case 'noSigningApp':
      return t('noSigningApp')
    case 'categoryArchived':
      return t('signCategoryArchived')
    case 'signerUnreachable':
      return t('signNoAddress')
    case 'valuesMissing':
      return t('signValuesMissing')
    default:
      return t(otherwise)
  }
}

/** Runs a send to sign, or its preview, and shows a refusal by its code; true when it went through. */
export async function attemptSign(t: T, run: () => Promise<unknown>, otherwise: Key = 'signRefused'): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : null
    void notify({ message: signRefusalText(t, { code }, otherwise), tone: 'danger' })
    return false
  }
}

/**
 * "Send to sign" on a person's file (ADR 0015): HR picks a template of the
 * signing app, sees the values HR Core fills in and adds the missing ones,
 * names who signs each role and where the signed PDF is filed. The signing
 * app shows and sends the document; HR Core files it once everyone signed.
 */
export function SendToSign({ employee, personName, account, categories, contractCategory }: { employee: string; personName: string; account: string | null; categories: Category[]; contractCategory: string | null }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button icon="edit" onPress={() => setOpen(true)}>
        {t('sendToSign')}
      </Button>
      <SendDialog open={open} employee={employee} personName={personName} account={account} categories={categories} contractCategory={contractCategory} onClose={() => setOpen(false)} />
    </>
  )
}

/** What was sent to sign for the person, newest first, with where it stands; whoever sent one withdraws it while it is out. */
export function SentToSign({ employee }: { employee: string }) {
  const { t, locale } = useT()
  const list = useReadAction<{ signings: SigningView[] }>(app, 'personSignings', { employee }, { collections: ['signings'] })
  const cancel = useAction(app, 'cancelSigning')
  const signings = list.data?.signings ?? []
  if (!signings.length) return null
  return (
    <Section title={t('sentToSign')} description={t('sentToSignHint')}>
      <List>
        {signings.map((s) => (
          <ListItem
            key={s.id}
            icon={s.state === 'sent' ? 'clock' : 'history'}
            title={s.title}
            subtitle={[formatDate(s.createdAt.slice(0, 10), locale), s.note].filter(Boolean).join(' · ')}
            meta={t(`signing_${s.state}`)}
            menu={s.state === 'sent' ? [{ id: 'cancel', label: t('withdrawSigning'), icon: 'undo', tone: 'danger' }] : undefined}
            onMenuSelect={() => void attempt(() => cancel.run({ signing: s.id }))}
          />
        ))}
      </List>
    </Section>
  )
}

function SendDialog({ open, employee, personName, account, categories, contractCategory, onClose }: { open: boolean; employee: string; personName: string; account: string | null; categories: Category[]; contractCategory: string | null; onClose: () => void }) {
  const { t, locale } = useT()
  const send = useAction(app, 'sendToSign')
  const employments = useCollection(app, 'employments', { where: { employee }, orderBy: { field: 'startDate', direction: 'desc' }, limit: 20 })
  const [employment, setEmployment] = useState('')
  const templates = useReadAction<Templates>(app, 'signingTemplates', open && employment ? { employment } : null, { collections: ['employments'] })
  const [template, setTemplate] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [signers, setSigners] = useState<Record<string, SignerForm>>({})
  const [message, setMessage] = useState('')
  const chosen = templates.data?.templates.find((x) => x.id === template) ?? null

  useEffect(() => {
    if (!open) return
    const running = employments.items.find((e) => e.state !== 'left') ?? employments.items[0]
    setEmployment(running?.id ?? '')
    setTemplate('')
    setCategory(contractCategory ?? categories[0]?.id ?? '')
    setMessage('')
    // Filled when the dialog opens, not on every live update.
  }, [open, employments.items.length])

  useEffect(() => {
    if (!chosen) return
    setTitle(chosen.title)
    setValues(Object.fromEntries(chosen.values.map((v) => [v.key, v.value ?? ''])))
    // The first role is usually the person; the others are members HR picks.
    setSigners(Object.fromEntries(chosen.roles.map((role, i) => [role, i === 0 ? (account ? { kind: 'member', person: account, name: '', address: '' } : { kind: 'outside', person: '', name: personName, address: '' }) : { kind: 'member', person: '', name: '', address: '' }])))
  }, [chosen?.id])

  const missing = chosen ? chosen.values.filter((v) => v.required && !values[v.key]?.trim()) : []
  const signerReady = (s: SignerForm | undefined) => Boolean(s && (s.kind === 'member' ? s.person : s.name.trim() && s.address.trim()))
  const ready = Boolean(chosen && chosen.roles.length && category && title.trim() && !missing.length && chosen.roles.every((r) => signerReady(signers[r])))

  async function submit() {
    if (!chosen) return
    const ok = await attemptSign(t, () =>
      send.run({
        employment,
        template: chosen.id,
        category,
        title: title.trim(),
        values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())),
        signers: chosen.roles.map((role) => {
          const s = signers[role]!
          return s.kind === 'member' ? { role, person: s.person } : { role, name: s.name.trim(), address: s.address.trim() }
        }),
        ...(message.trim() ? { message: message.trim() } : {}),
      }),
    )
    if (ok) onClose()
  }

  const setSigner = (role: string, patch: Partial<SignerForm>) => setSigners((all) => ({ ...all, [role]: { ...(all[role] ?? { kind: 'member', person: '', name: '', address: '' }), ...patch } }))

  return (
    <Dialog
      open={open}
      title={t('sendToSign')}
      description={t('sendToSignHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!ready} loading={send.loading}>
            {t('sendSigning')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {employments.items.length > 1 ? (
            <Select label={t('employment')} value={employment} options={employments.items.map((e) => ({ value: e.id, label: formatDate(e.startDate, locale) }))} onChange={setEmployment} />
          ) : null}
          {templates.data && !templates.data.available ? <Banner tone="info">{t('noSigningApp')}</Banner> : null}
          {templates.data?.available && !templates.data.templates.length ? <Banner tone="info">{t('noSigningTemplates')}</Banner> : null}
          {templates.data?.templates.length ? <Select label={t('signingTemplate')} value={template} placeholder={t('chooseTemplate')} options={templates.data.templates.map((x) => ({ value: x.id, label: x.title }))} onChange={setTemplate} /> : null}
          {chosen && !chosen.roles.length ? <Banner tone="warning">{t('signTemplateNoSigner')}</Banner> : null}
          {chosen?.roles.length ? (
            <>
              <TextField label={t('title')} value={title} onChange={setTitle} required />
              <Select label={t('filesInto')} value={category} options={categories.map((c) => ({ value: c.id, label: c.name }))} onChange={setCategory} />
              <Text weight="medium">{t('signers')}</Text>
              {chosen.roles.map((role) => {
                const s = signers[role]
                return (
                  <Stack key={role} gap="sm">
                    <Select
                      label={role}
                      value={s?.kind ?? 'member'}
                      options={[
                        { value: 'member', label: t('signerMember') },
                        { value: 'outside', label: t('signerOutside') },
                      ]}
                      onChange={(v) => setSigner(role, { kind: v as SignerForm['kind'] })}
                    />
                    {s?.kind === 'outside' ? (
                      <>
                        <TextField label={t('name')} value={s.name} onChange={(v) => setSigner(role, { name: v })} required />
                        <TextField label={t('signerEmail')} type="email" value={s.address} onChange={(v) => setSigner(role, { address: v })} required />
                      </>
                    ) : (
                      <PeopleField label={t('signerWho')} value={s?.person ? [s.person] : []} onChange={(ids: string[]) => setSigner(role, { person: ids[ids.length - 1] ?? '' })} />
                    )}
                  </Stack>
                )
              })}
              {chosen.values.length ? <Text weight="medium">{t('signingValues')}</Text> : null}
              {chosen.values.map((v) => (
                <TextField key={v.key} label={v.label || v.key} value={values[v.key] ?? ''} required={v.required} description={v.label ? v.key : undefined} onChange={(x) => setValues((all) => ({ ...all, [v.key]: x }))} />
              ))}
              <TextField label={t('signingMessage')} multiline value={message} onChange={setMessage} />
              <SigningPreview key={`${employment}:${chosen.id}`} input={{ employment, template: chosen.id, ...(category ? { category } : {}), values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) }} />
            </>
          ) : null}
          {templates.data?.keys?.length ? <PlaceholderHelp keys={templates.data.keys} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The keys HR Core fills, for whoever writes a template of the signing app: fields the workspace added by their name, and how gender variants read. */
export function PlaceholderHelp({ keys }: { keys: { key: string; label: string | null }[] }) {
  const { t } = useT()
  const added = keys.filter((k) => k.label)
  return (
    <Disclosure title={t('signPlaceholders')} count={keys.length}>
      <Stack gap="sm">
        <Text tone="muted">{t('signPlaceholdersHint')}</Text>
        <Text tone="muted">{t('signGenderHint')}</Text>
        {added.length ? <Text>{added.map((k) => `${k.label}: {{${k.key}}}`).join(' · ')}</Text> : null}
        <Text tone="muted">{keys.filter((k) => !k.label).map((k) => `{{${k.key}}}`).join(' ')}</Text>
      </Stack>
    </Disclosure>
  )
}

type PreviewView = { id: string; state: 'converting' | 'ready' | 'failed'; file?: FileRef | null }
export type PreviewInput = { employment: string; template: string; category?: string; values?: Record<string, string>; defaults?: Record<string, string> }

/** Waits between asking the signing app again while a Word template's PDF is made, and how often at most. */
const POLL_MS = 2_000
const POLL_TIMES = 45

/**
 * The document as it would go out to one person, made by the signing app
 * with the values the sender may read. HR Core keeps a copy only the sender
 * reads; the shell opens it full screen in the app that opens PDFs.
 */
export function SigningPreview({ input, title, autoStart = false }: { input: PreviewInput; title?: string; autoStart?: boolean }) {
  const { t } = useT()
  const make = useAction(app, 'previewSigning')
  const again = useAction(app, 'refreshSigningPreview')
  const [preview, setPreview] = useState<PreviewView | null>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => () => void (alive.current = false), [])

  async function start() {
    setBusy(true)
    await attemptSign(t, async () => {
      let p = (await make.run(input)) as PreviewView
      for (let i = 0; p.state === 'converting' && i < POLL_TIMES && alive.current; i++) {
        setPreview(p)
        await new Promise((done) => setTimeout(done, POLL_MS))
        p = (await again.run({ preview: p.id })) as PreviewView
      }
      if (alive.current) setPreview(p)
    }, 'signPreviewFailed')
    if (alive.current) setBusy(false)
  }

  useEffect(() => {
    if (autoStart) void start()
    // Once per person shown; the parent keys this component by person and template.
  }, [])

  return (
    <Stack gap="sm">
      {title ? <Text weight="medium">{title}</Text> : null}
      <Text tone="muted">{t('signPreviewHint')}</Text>
      {preview?.state === 'ready' && preview.file ? <FilePreview collection="signingPreviews" record={preview.id} field="file" file={preview.file} label={t('signPreview')} /> : null}
      {preview?.state === 'failed' ? <Banner tone="warning">{t('signPreviewFailed')}</Banner> : null}
      {busy && preview?.state === 'converting' ? <Text tone="muted">{t('signPreviewMaking')}</Text> : null}
      <Button icon="eye" loading={busy} onPress={() => void start()}>
        {preview ? t('signPreviewAgain') : t('signPreview')}
      </Button>
    </Stack>
  )
}
