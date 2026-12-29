import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { parseRecipients, type Account, type Person } from '../../shared/mail'
import type { T } from '../i18n'
import { closeCompose, fileSize, openCompose, refreshAll, useCompose, useSettings, type ComposeRequest } from '../mail'

type Field = 'to' | 'cc' | 'bcc'

type DraftData = { account: string; from: string | null; to: Person[]; cc: Person[]; bcc: Person[]; subject: string; body: string }

type Outbox = ReturnType<typeof useOutbox>

const AUTOSAVE_MS = 2500
const SLOW_SAVE_MS = 1000

function signatureBlock(signature: string): string {
  return signature.trim() ? `\n\n-- \n${signature.trim()}` : ''
}

function dedupePeople(items: Person[]): Person[] {
  const seen = new Set<string>()
  const out: Person[] = []
  for (const p of items) {
    const key = p.address.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(p)
    }
  }
  return out
}

function extractTypedChips(raw: string, existing: Person[]): { chips: Person[]; remainder: string } {
  if (!/[,;\n]/.test(raw)) return { chips: existing, remainder: raw }
  const parts = raw.split(/[,;\n]/)
  const tail = parts.pop() ?? ''
  const completed = parts.join(', ')
  const parsed = parseRecipients(completed)
  if (parsed.invalid.length) {
    return { chips: dedupePeople([...existing, ...parsed.valid]), remainder: [...parsed.invalid, tail].filter(Boolean).join(', ') }
  }
  return { chips: dedupePeople([...existing, ...parsed.valid]), remainder: tail.trimStart() }
}

function collectField(chips: Person[], draftText: string): { valid: Person[]; invalid: string[] } {
  const trailing = parseRecipients(draftText)
  return {
    valid: dedupePeople([...chips, ...trailing.valid]),
    invalid: trailing.invalid,
  }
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

  const [expanded, setExpanded] = useState(false)
  const [sender, setSender] = useState(initialSender?.value ?? '')
  const [toChips, setToChips] = useState<Person[]>(() => dedupePeople(request.to ?? []))
  const [ccChips, setCcChips] = useState<Person[]>(() => dedupePeople(request.cc ?? []))
  const [bccChips, setBccChips] = useState<Person[]>(() => dedupePeople(request.bcc ?? []))
  const [toText, setToText] = useState('')
  const [ccText, setCcText] = useState('')
  const [bccText, setBccText] = useState('')
  const [showCc, setShowCc] = useState(Boolean(request.cc?.length))
  const [showBcc, setShowBcc] = useState(Boolean(request.bcc?.length))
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
    setToChips(dedupePeople(d.to))
    setCcChips(dedupePeople(d.cc))
    setBccChips(dedupePeople(d.bcc))
    setToText('')
    setCcText('')
    setBccText('')
    if (d.cc.length) setShowCc(true)
    if (d.bcc.length) setShowBcc(true)
    setSubject(d.subject)
    setBody(d.body)
  }, [stored.data, senders])

  const query = (editing === 'to' ? toText : editing === 'cc' ? ccText : bccText).trim()
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.length >= 2 ? query : ''), 160)
    return () => clearTimeout(id)
  }, [query])
  const suggestions = useReadAction<{ items: (Person & { org: string })[] }>(appDef, 'suggest', debounced ? { query: debounced } : null, { collections: [] })
  const taken = new Set([...toChips, ...ccChips, ...bccChips].map((p) => p.address.toLowerCase()))
  const offered = debounced && debounced === query ? (suggestions.data?.items ?? []).filter((p) => !taken.has(p.address.toLowerCase())).slice(0, 6) : []

  function touch() {
    dirty.current = true
    setSavedAt(null)
  }

  function input() {
    const chosen = senders.find((s) => s.value === sender)
    const toAll = collectField(toChips, toText).valid
    const ccAll = collectField(ccChips, ccText).valid
    const bccAll = collectField(bccChips, bccText).valid
    return {
      account: chosen?.account ?? request.account ?? accounts[0]?.id ?? '',
      ...(chosen ? { from: chosen.address } : {}),
      to: toAll.map((p) => p.address),
      cc: ccAll.map((p) => p.address),
      bcc: bccAll.map((p) => p.address),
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
      touch()
      set(v)
    }
  }

  function snapshot(): Omit<ComposeRequest, 'id'> {
    const chosen = senders.find((s) => s.value === sender)
    return {
      account: chosen?.account,
      from: chosen?.address,
      to: collectField(toChips, toText).valid,
      cc: collectField(ccChips, ccText).valid,
      bcc: collectField(bccChips, bccText).valid,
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
    const parsed = [collectField(toChips, toText), collectField(ccChips, ccText), collectField(bccChips, bccText)]
    const invalid = parsed.flatMap((r) => r.invalid)
    if (invalid.length) return setProblem(`${t('invalidAddress')}: ${invalid.slice(0, 3).join(', ')}`)
    if (!parsed.some((r) => r.valid.length)) return setProblem(t('noRecipient'))
    closed.current = true
    dirty.current = true
    closeCompose()
    const slow = setTimeout(() => void notify({ message: t('saving') }), SLOW_SAVE_MS)
    await saveNow()
    clearTimeout(slow)
    const payload = input()
    const back = snapshot()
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

  const title = subject.trim() || t('newMessage')

  function renderRecipientField(
    name: Field,
    label: string,
    chips: Person[],
    setChips: (v: Person[]) => void,
    textValue: string,
    setTextValue: (v: string) => void,
    trailing?: ReactNode,
  ) {
    return (
      <Stack gap="xs">
        {chips.length ? (
          <Stack direction="horizontal" gap="xs" align="center" wrap>
            <Text size="xs" weight="medium" tone="muted">{label}</Text>
            {chips.map((p) => (
              <Button
                key={p.address}
                variant="secondary"
                size="sm"
                icon="x"
                label={`${t('removeRecipient')}: ${p.name || p.address}`}
                onPress={() => {
                  touch()
                  setChips(chips.filter((x) => x.address.toLowerCase() !== p.address.toLowerCase()))
                }}
              >
                {p.name || p.address}
              </Button>
            ))}
          </Stack>
        ) : null}
        <Stack direction="horizontal" gap="xs" align="end">
          <Stack grow gap="none">
            <TextField
              label={chips.length ? undefined : label}
              type="email"
              value={textValue}
              placeholder={t('recipientsHint')}
              onChange={(v) => {
                setEditing(name)
                setProblem(null)
                touch()
                const next = extractTypedChips(v, chips)
                if (next.chips !== chips) setChips(next.chips)
                setTextValue(next.remainder)
              }}
            />
          </Stack>
          {trailing}
        </Stack>
        {editing === name && offered.length ? (
          <List>
            {offered.map((p) => (
              <ListItem
                key={p.address}
                avatar={{ name: p.name || p.address }}
                title={p.name || p.address}
                subtitle={p.name ? p.address : undefined}
                meta={p.org || undefined}
                onPress={() => {
                  touch()
                  setChips(dedupePeople([...chips, p]))
                  setTextValue('')
                }}
              />
            ))}
          </List>
        ) : null}
      </Stack>
    )
  }

  const copyToggles = !showCc || !showBcc ? (
    <Stack direction="horizontal" gap="none" align="center">
      {!showCc ? <Button variant="ghost" size="sm" onPress={() => setShowCc(true)}>{t('showCc')}</Button> : null}
      {!showBcc ? <Button variant="ghost" size="sm" onPress={() => setShowBcc(true)}>{t('showBcc')}</Button> : null}
    </Stack>
  ) : null

  return (
    <Dialog
      open
      title={title}
      side="bottom-right"
      size="md"
      modal={false}
      expanded={expanded}
      onExpandChange={setExpanded}
      onClose={() => void close()}
      actions={
        <Stack direction="horizontal" gap="sm" align="center" justify="between" grow>
          <Stack direction="horizontal" gap="xs" align="center">
            <Button variant="primary" icon="send" onPress={() => void send()} disabled={stored.loading}>
              {t('send')}
            </Button>
            <UploadButton variant="ghost" size="sm" icon="paperclip" label={t('attach')} collection="files" field="file" multiple onUpload={(added) => change(setFiles)([...files, ...added])} />
            {savedAt ? <Text size="xs" tone="muted">{t('draftSaved')}</Text> : save.loading ? <Text size="xs" tone="muted">{t('saving')}</Text> : null}
          </Stack>
          <Button variant="ghost" size="sm" icon="trash" label={t('discardDraft')} onPress={() => void drop()} />
        </Stack>
      }
    >
      <Stack gap="sm">
        {outbox.status === 'offline' ? <Banner tone="warning">{t('offline')}</Banner> : null}
        {problem ? <Banner tone="danger">{problem}</Banner> : null}
        {senders.length > 1 ? <Select label={t('from')} value={sender} options={senders.map((s) => ({ value: s.value, label: s.label }))} onChange={change(setSender)} /> : null}
        {renderRecipientField('to', t('to'), toChips, setToChips, toText, setToText, copyToggles)}
        {showCc ? renderRecipientField('cc', t('cc'), ccChips, setCcChips, ccText, setCcText) : null}
        {showBcc ? renderRecipientField('bcc', t('bcc'), bccChips, setBccChips, bccText, setBccText) : null}
        <TextField label={t('subject')} value={subject} onChange={change(setSubject)} />
        <RichTextField label={t('message')} value={body} placeholder={t('writeHere')} minRows={expanded ? 14 : 8} onChange={change(setBody)} />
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
