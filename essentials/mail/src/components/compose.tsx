import { useEffect, useMemo, useRef, useState } from 'react'
import { useAction, useOutbox, useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Button,
  Command,
  Dialog,
  List,
  ListItem,
  RichTextField,
  Select,
  Stack,
  Switch,
  Text,
  TextField,
  UploadButton,
  notify,
  usePageOnTop,
} from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import appDef from '../../openbase.app'
import { formatRecipients, parseRecipients, type Account, type Person } from '../../shared/mail'
import type { T } from '../i18n'
import { closeCompose, fileSize, openCompose, refreshAll, useCompose, useSettings, type ComposeRequest } from '../mail'

type Field = 'to' | 'cc' | 'bcc'

type DraftData = { account: string; from: string | null; to: Person[]; cc: Person[]; subject: string; body: string }

type Outbox = ReturnType<typeof useOutbox>

const AUTOSAVE_MS = 2500

function lastToken(value: string): string {
  const parts = value.split(/[,;\n]/)
  return (parts[parts.length - 1] ?? '').trim()
}

function withSuggestion(value: string, p: Person): string {
  const parts = value.split(/[,;\n]/)
  parts.pop()
  const head = parts.map((x) => x.trim()).filter(Boolean)
  return `${[...head, formatRecipients([p])].join(', ')}, `
}

function signatureBlock(signature: string): string {
  return signature.trim() ? `\n\n-- \n${signature.trim()}` : ''
}

const unsent = new Map<string, Omit<ComposeRequest, 'id'>>()
const reported = new Set<string>()

export function Composer({ accounts, i18n }: { accounts: Account[]; i18n: T }) {
  const request = useCompose()
  const onTop = usePageOnTop()
  const outbox = useOutbox(appDef)
  const { t } = i18n

  // The outbox only reports a refused send through its entries; the mail goes back to the person instead of waiting there unseen.
  useEffect(() => {
    for (const entry of outbox.pending) {
      if (entry.action !== 'send' || entry.state !== 'failed' || reported.has(entry.key)) continue
      reported.add(entry.key)
      const back = unsent.get(entry.key)
      unsent.delete(entry.key)
      void outbox.discard(entry.key)
      void notify({ message: `${t('sendFailed')}: ${entry.error?.message ?? ''}`, tone: 'danger' })
      if (back) openCompose(back)
    }
  }, [outbox, t])

  if (!request || !onTop) return null
  return <ComposeDialog key={request.id} request={request} accounts={accounts} outbox={outbox} i18n={i18n} />
}

function ComposeDialog({ request, accounts, outbox, i18n }: { request: ComposeRequest; accounts: Account[]; outbox: Outbox; i18n: T }) {
  const { t } = i18n
  const { settings, loading: settingsLoading } = useSettings()
  const save = useAction<{ mailbox: string; uid: number }>(appDef, 'saveDraft')
  const discard = useAction(appDef, 'discardDraft')
  const stored = useReadAction<DraftData>(appDef, 'draft', request.draft && request.body === undefined ? request.draft : null, { collections: [] })

  const senders = useMemo(
    () =>
      accounts
        .filter((a) => a.canSend)
        .flatMap((a) => a.addresses.map((address) => ({ value: `${a.id}|${address}`, label: a.kind === 'shared' ? `${a.name} <${address}>` : address, account: a.id, address }))),
    [accounts],
  )
  const initialSender =
    senders.find((s) => s.account === request.account && s.address === request.from) ??
    senders.find((s) => s.account === request.account && accounts.find((a) => a.id === s.account)?.primary === s.address) ??
    senders.find((s) => s.account === request.account) ??
    senders[0]

  const [sender, setSender] = useState(initialSender?.value ?? '')
  const [to, setTo] = useState(formatRecipients(request.to ?? []))
  const [cc, setCc] = useState(formatRecipients(request.cc ?? []))
  const [bcc, setBcc] = useState(formatRecipients(request.bcc ?? []))
  const [showCopies, setShowCopies] = useState(Boolean(request.cc?.length || request.bcc?.length))
  const [subject, setSubject] = useState(request.subject ?? '')
  const [body, setBody] = useState(request.body ?? '')
  const [files, setFiles] = useState<FileRef[]>(request.attachments ?? [])
  const [forwardFiles, setForwardFiles] = useState(request.forwardAttachments ?? true)
  const [editing, setEditing] = useState<Field>('to')
  const [problem, setProblem] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const draft = useRef(request.draft ?? null)
  const dirty = useRef(false)
  const bodyReady = useRef(request.body !== undefined || Boolean(request.draft))
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const closed = useRef(false)

  useEffect(() => {
    if (bodyReady.current || settingsLoading) return
    bodyReady.current = true
    setBody(signatureBlock(settings.signature))
  }, [settingsLoading, settings.signature])

  useEffect(() => {
    const d = stored.data
    if (!d) return
    const s = senders.find((x) => x.account === d.account && x.address === d.from) ?? senders.find((x) => x.account === d.account)
    if (s) setSender(s.value)
    setTo(formatRecipients(d.to))
    setCc(formatRecipients(d.cc))
    if (d.cc.length) setShowCopies(true)
    setSubject(d.subject)
    setBody(d.body)
  }, [stored.data, senders])

  const query = lastToken(editing === 'to' ? to : editing === 'cc' ? cc : bcc)
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.length >= 2 ? query : ''), 180)
    return () => clearTimeout(id)
  }, [query])
  const suggestions = useReadAction<{ items: (Person & { org: string })[] }>(appDef, 'suggest', debounced ? { query: debounced } : null, { collections: [] })
  const current = editing === 'to' ? to : editing === 'cc' ? cc : bcc
  const taken = new Set(parseRecipients(`${to},${cc},${bcc}`).valid.map((p) => p.address))
  const offered = debounced && debounced === query ? (suggestions.data?.items ?? []).filter((p) => !taken.has(p.address)).slice(0, 6) : []

  function input() {
    const chosen = senders.find((s) => s.value === sender)
    return {
      account: chosen?.account ?? request.account ?? accounts[0]?.id ?? '',
      ...(chosen ? { from: chosen.address } : {}),
      to: parseRecipients(to).valid.map((p) => p.address),
      cc: parseRecipients(cc).valid.map((p) => p.address),
      bcc: parseRecipients(bcc).valid.map((p) => p.address),
      subject,
      body,
      mode: request.mode,
      ...(request.reply ? { replyMailbox: request.reply.mailbox, replyUid: request.reply.uid } : {}),
      ...(files.length ? { attachments: files } : {}),
      ...(request.mode === 'forward' && request.hasOriginalAttachments ? { forwardAttachments: forwardFiles } : {}),
      ...(draft.current ? { draftMailbox: draft.current.mailbox, draftUid: draft.current.uid } : {}),
    }
  }

  function saveNow(): Promise<unknown> {
    if (!dirty.current) return chain.current
    dirty.current = false
    const payload = input()
    chain.current = chain.current
      .then(() => save.run({ ...payload, ...(draft.current ? { draftMailbox: draft.current.mailbox, draftUid: draft.current.uid } : {}) }))
      .then((r) => {
        draft.current = r as { mailbox: string; uid: number }
        setSavedAt(new Date().toISOString())
      })
      .catch(() => {
        dirty.current = true
      })
    return chain.current
  }

  useEffect(() => {
    if (!dirty.current || closed.current) return
    const id = setTimeout(() => void saveNow(), AUTOSAVE_MS)
    return () => clearTimeout(id)
  })

  function change<V>(set: (v: V) => void) {
    return (v: V) => {
      dirty.current = true
      setSavedAt(null)
      set(v)
    }
  }

  function snapshot(): Omit<ComposeRequest, 'id'> {
    const chosen = senders.find((s) => s.value === sender)
    return {
      account: chosen?.account,
      from: chosen?.address,
      to: parseRecipients(to).valid,
      cc: parseRecipients(cc).valid,
      bcc: parseRecipients(bcc).valid,
      subject,
      body,
      mode: request.mode,
      reply: request.reply,
      draft: draft.current ?? undefined,
      attachments: files,
      forwardAttachments: forwardFiles,
      hasOriginalAttachments: request.hasOriginalAttachments,
    }
  }

  async function send() {
    const all = [to, cc, bcc].map((v) => parseRecipients(v))
    const invalid = all.flatMap((r) => r.invalid)
    if (invalid.length) return setProblem(`${t('invalidAddress')}: ${invalid.slice(0, 3).join(', ')}`)
    if (!all.some((r) => r.valid.length)) return setProblem(t('noRecipient'))
    closed.current = true
    dirty.current = true
    await saveNow()
    const payload = input()
    const back = snapshot()
    closeCompose()
    const key = `send:${request.id}`
    if (settings.undoSeconds > 0) {
      const answer = await notify({ message: t('sent_'), action: t('undo'), duration: settings.undoSeconds })
      if (answer === 'action') {
        openCompose(back)
        return
      }
    }
    unsent.set(key, back)
    try {
      await outbox.send('send', { ...payload, key }, { key })
      if (!settings.undoSeconds) void notify({ message: t('sent_'), tone: 'success' })
    } catch (err) {
      unsent.delete(key)
      void notify({ message: `${t('sendFailed')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
      openCompose(back)
      return
    }
    setTimeout(() => void refreshAll(), 1500)
  }

  async function close() {
    closed.current = true
    const wasDirty = dirty.current
    closeCompose()
    if (!wasDirty) return
    await saveNow()
    if (draft.current) void notify({ message: t('draftSaved') })
    void refreshAll()
  }

  async function drop() {
    closed.current = true
    dirty.current = false
    closeCompose()
    await chain.current
    if (draft.current) await discard.run(draft.current).catch(() => undefined)
    void notify({ message: t('draftDiscarded') })
    void refreshAll()
  }

  const title = request.mode === 'new' ? t('newMessage') : subject.trim() || t('newMessage')
  const field = (name: Field, label: string, value: string, set: (v: string) => void) => (
    <Stack gap="xs">
      <TextField
        label={label}
        type="email"
        value={value}
        placeholder={t('recipientsHint')}
        onChange={(v) => {
          setEditing(name)
          setProblem(null)
          change(set)(v)
        }}
      />
      {editing === name && offered.length ? (
        <List>
          {offered.map((p) => (
            <ListItem
              key={p.address}
              icon="user"
              title={p.name || p.address}
              subtitle={p.name ? p.address : undefined}
              meta={p.org || undefined}
              onPress={() => change(set)(withSuggestion(current, p))}
            />
          ))}
        </List>
      ) : null}
    </Stack>
  )

  return (
    <Dialog
      open
      title={title}
      size="lg"
      onClose={() => void close()}
      actions={
        <Stack direction="horizontal" gap="sm" align="center" justify="between" grow>
          <Stack direction="horizontal" gap="sm" align="center">
            <Button variant="primary" icon="send" onPress={() => void send()} disabled={stored.loading}>
              {t('send')}
            </Button>
            <UploadButton collection="files" field="file" multiple onUpload={(added) => change(setFiles)([...files, ...added])}>
              {t('attach')}
            </UploadButton>
            {savedAt ? <Text size="sm" tone="muted">{t('draftSaved')}</Text> : save.loading ? <Text size="sm" tone="muted">{t('saving')}</Text> : null}
          </Stack>
          <Button variant="ghost" icon="trash" label={t('discardDraft')} onPress={() => void drop()} />
        </Stack>
      }
    >
      <Stack gap="md">
        {outbox.status === 'offline' ? <Banner tone="warning">{t('offline')}</Banner> : null}
        {problem ? <Banner tone="danger">{problem}</Banner> : null}
        {senders.length > 1 ? <Select label={t('from')} value={sender} options={senders.map((s) => ({ value: s.value, label: s.label }))} onChange={change(setSender)} /> : null}
        {field('to', t('to'), to, setTo)}
        {showCopies ? (
          <>
            {field('cc', t('cc'), cc, setCc)}
            {field('bcc', t('bcc'), bcc, setBcc)}
          </>
        ) : (
          <Stack direction="horizontal">
            <Button variant="ghost" size="sm" onPress={() => setShowCopies(true)}>
              {t('showCcBcc')}
            </Button>
          </Stack>
        )}
        <TextField label={t('subject')} value={subject} onChange={change(setSubject)} />
        <RichTextField label={t('message')} value={body} placeholder={t('writeHere')} minRows={10} onChange={change(setBody)} />
        {files.length ? (
          <List>
            {files.map((file) => (
              <ListItem
                key={file.id}
                icon={/^image\//.test(file.contentType) ? 'image' : 'paperclip'}
                title={file.name}
                meta={fileSize(file.size)}
                actions={<Button variant="ghost" size="sm" icon="x" label={t('removeAttachment')} onPress={() => change(setFiles)(files.filter((x) => x.id !== file.id))} />}
              />
            ))}
          </List>
        ) : null}
        {request.mode === 'forward' && request.hasOriginalAttachments ? (
          <Switch label={t('includeAttachments')} checked={forwardFiles} onChange={change(setForwardFiles)} />
        ) : null}
      </Stack>
      <Command label={t('send')} shortcut="Mod+Enter" group={t('compose')} icon="send" onRun={() => void send()} />
    </Dialog>
  )
}
