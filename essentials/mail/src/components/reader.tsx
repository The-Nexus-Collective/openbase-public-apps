import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAction, useClient } from '@openbase/app-sdk/react'
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Canvas,
  Card,
  Command,
  Dialog,
  Divider,
  FilePreview,
  Grid,
  Icon,
  Menu,
  Page,
  Properties,
  Property,
  Stack,
  Text,
  notify,
  saveFileDialog,
  saveToDevice,
  usePageOnTop,
  useShellContext,
  type MenuEntry,
} from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import appDef from '../../openbase.app'
import { formatRecipients, normalizeSubject, type Account, type Invitation, type Message, type Summary } from '../../shared/mail'
import type { T } from '../i18n'
import { fileSize, folderName, keyOf, longDate, messageDate, openCompose, personName, refreshAll, replySubject, shortDate, subjectOf, useMailActions, useMessage, useOriginal, useThread } from '../mail'
import { BookingCard } from './bookings'
import { MailBody } from './body'
import { itemMenu, useItemActions } from './mail-list'

export type Target = { mailbox: string; uid: number }

export type ThreadBlock = { type: 'open'; s: Summary } | { type: 'folded'; items: Summary[] }

/**
 * Chronological Mailflare-style thread partitioning:
 * keeps the first message open for context, folds intermediate read messages
 * into a single disclosure pill, and keeps unread + latest messages open.
 */
export function partitionThread(conversation: Summary[], openKeys: ReadonlySet<string>): ThreadBlock[] {
  if (conversation.length <= 2) return conversation.map((s) => ({ type: 'open', s }))
  const lastIndex = conversation.length - 1
  const blocks: ThreadBlock[] = []
  for (let i = 0; i < conversation.length; i++) {
    const s = conversation[i]!
    const expanded = i === 0 || i === lastIndex || !s.seen || openKeys.has(keyOf(s))
    if (expanded) {
      blocks.push({ type: 'open', s })
    } else {
      const prev = blocks[blocks.length - 1]
      if (prev?.type === 'folded') prev.items.push(s)
      else blocks.push({ type: 'folded', items: [s] })
    }
  }
  return blocks
}

function attachmentIcon(mediaType: string, name: string): string {
  const lower = `${mediaType} ${name}`.toLowerCase()
  if (/^image\//.test(mediaType) || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(lower)) return 'image'
  if (/^video\//.test(mediaType) || /\.(mp4|mov|webm|mkv)$/.test(lower)) return 'video'
  if (/spreadsheet|excel|csv|\.(xlsx?|csv|ods)$/.test(lower)) return 'sheet'
  if (/presentation|powerpoint|\.(pptx?|odp|key)$/.test(lower)) return 'presentation'
  if (/pdf|word|document|\.(pdf|docx?|odt|rtf|txt|md)$/.test(lower)) return 'document'
  if (/json|xml|javascript|typescript|html|\.(json|xml|yaml|yml|ts|js|py|sql)$/.test(lower)) return 'code'
  return 'paperclip'
}

function replyRecipients(m: Message, account: Account | undefined, all: boolean) {
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const fromMe = m.from.some((p) => mine.has(p.address.toLowerCase()))
  const primary = fromMe ? m.to : m.replyTo.length ? m.replyTo : m.from
  const to = primary.filter((p) => !mine.has(p.address.toLowerCase()) || fromMe)
  if (!all) return { to, cc: [] }
  const seen = new Set(to.map((p) => p.address.toLowerCase()))
  const cc = [...m.to, ...m.cc].filter((p) => {
    const a = p.address.toLowerCase()
    if (mine.has(a) || seen.has(a)) return false
    seen.add(a)
    return true
  })
  return { to, cc }
}

export function startReply(m: Message, account: Account | undefined, mode: 'reply' | 'replyAll' | 'forward') {
  const r = mode === 'forward' ? { to: [], cc: [] } : replyRecipients(m, account, mode === 'replyAll')
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const addressed = [...m.to, ...m.cc].find((p) => mine.has(p.address.toLowerCase()))
  openCompose({
    account: m.account,
    from: addressed?.address,
    to: r.to,
    cc: r.cc,
    subject: replySubject(m.subject, mode === 'forward' ? 'Fwd' : 'Re'),
    mode,
    reply: { mailbox: m.mailbox, uid: m.uid },
    hasOriginalAttachments: m.attachments.length > 0,
  })
}

function InvitationCard({ m, i18n }: { m: Message & { invitation: Invitation }; i18n: T }) {
  const { t, locale } = i18n
  const respond = useAction<{ partstat: string }>(appDef, 'respond')
  const inv = m.invitation
  const [answer, setAnswer] = useState(inv.partstat)
  const when = inv.start
    ? inv.allDay
      ? `${new Date(inv.start).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${t('allDay')}`
      : `${longDate(inv.start, locale)}${inv.end ? ` – ${new Date(inv.end).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}` : ''}`
    : ''

  async function reply(value: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') {
    const prev = answer
    setAnswer(value)
    try {
      const r = await respond.run({ mailbox: m.mailbox, uid: m.uid, answer: value })
      setAnswer(r.partstat)
      const previousAnswer = prev === 'ACCEPTED' || prev === 'TENTATIVE' || prev === 'DECLINED' ? prev : null
      const res = await notify({
        message: t('answerSent'),
        tone: 'success',
        ...(previousAnswer && previousAnswer !== value ? { action: t('undo') } : {}),
      })
      if (res === 'action' && previousAnswer) {
        setAnswer(previousAnswer)
        await respond.run({ mailbox: m.mailbox, uid: m.uid, answer: previousAnswer }).catch(() => undefined)
      }
    } catch (err) {
      setAnswer(prev)
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    }
  }

  const said = answer === 'ACCEPTED' ? t('youAccepted') : answer === 'TENTATIVE' ? t('youTentative') : answer === 'DECLINED' ? t('youDeclined') : null
  return (
    <Card padding="md">
      <Stack gap="sm">
        <Stack direction="horizontal" gap="sm" align="center">
          <Badge tone={inv.cancelled ? 'danger' : 'info'}>{inv.cancelled ? t('cancelledInvitation') : t('invitation')}</Badge>
          <Text weight="semibold">{inv.summary || subjectOf(m, t)}</Text>
        </Stack>
        {when ? <Text>{when}</Text> : null}
        {inv.location ? <Text tone="muted">{`${t('where')}: ${inv.location}`}</Text> : null}
        {inv.organizer ? <Text tone="muted" size="sm">{`${t('organizer')}: ${inv.organizer}`}</Text> : null}
        {!inv.cancelled && inv.method === 'REQUEST' ? (
          <Stack direction="horizontal" gap="sm" wrap>
            <Button size="sm" variant={answer === 'ACCEPTED' ? 'primary' : 'secondary'} icon="check" onPress={() => void reply('ACCEPTED')} disabled={respond.loading}>
              {t('accept')}
            </Button>
            <Button size="sm" variant={answer === 'TENTATIVE' ? 'primary' : 'secondary'} onPress={() => void reply('TENTATIVE')} disabled={respond.loading}>
              {t('tentative')}
            </Button>
            <Button size="sm" variant={answer === 'DECLINED' ? 'primary' : 'secondary'} icon="x" onPress={() => void reply('DECLINED')} disabled={respond.loading}>
              {t('decline')}
            </Button>
          </Stack>
        ) : null}
        {said ? <Text tone="muted" size="sm">{said}</Text> : null}
      </Stack>
    </Card>
  )
}

function Attachments({ m, i18n }: { m: Message; i18n: T }) {
  const { t } = i18n
  const client = useClient(appDef)
  const open = useAction<{ file: FileRef; record: string }>(appDef, 'openAttachment')
  const [preview, setPreview] = useState<{ file: FileRef; record: string } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [saving, setSaving] = useState<number | null>(null)
  const { deviceSave } = useShellContext()
  const visible = m.attachments.filter((a) => !(m.invitation && /calendar|ics/i.test(`${a.mediaType} ${a.name}`)))
  if (!visible.length) return null

  async function show(index: number) {
    setBusy(index)
    try {
      const r = await open.run({ mailbox: m.mailbox, uid: m.uid, index })
      setPreview(r)
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function download(index: number) {
    setSaving(index)
    let file: FileRef
    try {
      file = (await open.run({ mailbox: m.mailbox, uid: m.uid, index })).file
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
      return
    } finally {
      setSaving(null)
    }
    if (await saveToDevice(file)) return
    // Fetching a large attachment can outlast the press the download counts on; pressing the notice starts it.
    if ((await notify({ message: t('attachmentReady'), action: t('download') })) === 'action') await saveToDevice(file)
  }

  async function saveAttachment(index: number, fallbackName: string, fallbackType: string) {
    const target = await saveFileDialog({ name: fallbackName })
    if (!target) return
    setSaving(index)
    try {
      const r = await open.run({ mailbox: m.mailbox, uid: m.uid, index })
      const bytes = await client.files.download(r.file.id)
      await client.files.save(new Blob([bytes], { type: r.file.contentType || fallbackType || 'application/octet-stream' }), target)
      void notify({ message: t('savedToDrive'), tone: 'success' })
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <Stack gap="xs">
      <Text size="xs" weight="medium" tone="muted">{`${visible.length} ${t('attachments')}`}</Text>
      <Grid columns={2} phoneColumns={1} gap="sm">
        {visible.map((a) => {
          const name = a.name || `#${a.index + 1}`
          const icon = attachmentIcon(a.mediaType, name)
          return (
            <Card key={a.index} padding="sm">
              <Stack direction="horizontal" gap="sm" align="center" justify="between">
                <Stack direction="horizontal" gap="sm" align="center" grow>
                  <Icon name={icon} tone="muted" />
                  <Stack gap="none" grow>
                    <Text size="sm" weight="medium" truncate>{name}</Text>
                    <Text size="xs" tone="muted">{busy === a.index || saving === a.index ? t('loading') : fileSize(a.size)}</Text>
                  </Stack>
                </Stack>
                <Stack direction="horizontal" gap="none" align="center">
                  <Button variant="ghost" size="sm" icon="eye" label={t('open')} disabled={busy === a.index} onPress={() => void show(a.index)} />
                  {deviceSave ? (
                    <Button variant="ghost" size="sm" icon="download" label={t('download')} disabled={saving === a.index} onPress={() => void download(a.index)} />
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="folder"
                    label={t('saveToDrive')}
                    disabled={saving === a.index}
                    onPress={() => void saveAttachment(a.index, name, a.mediaType)}
                  />
                </Stack>
              </Stack>
            </Card>
          )
        })}
      </Grid>
      <Dialog
        open={preview !== null}
        title={preview?.file.name ?? ''}
        size="lg"
        onClose={() => setPreview(null)}
        actions={
          <Stack direction="horizontal" gap="sm">
            {preview && deviceSave ? (
              <Button variant="secondary" icon="download" onPress={() => void saveToDevice(preview.file)}>
                {t('download')}
              </Button>
            ) : null}
            {preview ? (
              <Button
                variant="secondary"
                icon="folder"
                onPress={() => {
                  const current = preview
                  void (async () => {
                    const target = await saveFileDialog({ name: current.file.name })
                    if (!target) return
                    const bytes = await client.files.download(current.file.id)
                    await client.files.save(new Blob([bytes], { type: current.file.contentType || 'application/octet-stream' }), target)
                    void notify({ message: t('savedToDrive'), tone: 'success' })
                  })()
                }}
              >
                {t('saveToDrive')}
              </Button>
            ) : null}
            <Button onPress={() => setPreview(null)}>{t('close')}</Button>
          </Stack>
        }
      >
        {preview ? <FilePreview collection="files" record={preview.record} field="file" file={preview.file} /> : null}
      </Dialog>
    </Stack>
  )
}

/** A name for the saved `.eml` that every file system takes. */
export function emlName(subject: string): string {
  const base = subject.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100).trim()
  return `${base || 'mail'}.eml`
}

/** The mail as it came, as mail programs show it: the facts on top, then every header and part. */
function OriginalDialog({ m, i18n, onClose }: { m: Message; i18n: T; onClose: () => void }) {
  const { t } = i18n
  const client = useClient(appDef)
  const { data, error } = useOriginal(m)
  const source = data?.source ?? null

  async function save(text: string) {
    const target = await saveFileDialog({ name: emlName(m.subject) })
    if (!target) return
    try {
      await client.files.save(new Blob([text], { type: 'message/rfc822' }), target)
      void notify({ message: t('savedToDrive'), tone: 'success' })
    } catch (err) {
      void notify({ message: `${t('error')}: ${err instanceof Error ? err.message : String(err)}`, tone: 'danger' })
    }
  }

  return (
    <Dialog
      open
      title={t('originalMessage')}
      size="xl"
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm">
          {source !== null ? (
            <>
              <Button variant="secondary" icon="copy" copy={source}>{t('copyToClipboard')}</Button>
              <Button variant="secondary" icon="folder" onPress={() => void save(source)}>{t('saveToDrive')}</Button>
            </>
          ) : null}
          <Button onPress={onClose}>{t('close')}</Button>
        </Stack>
      }
    >
      <Stack gap="md">
        <Properties>
          <Property label={t('messageId')} value={m.messageId ?? '—'} />
          <Property label={t('createdAt')} type="datetime" value={m.date} />
          <Property label={t('from')} value={formatRecipients(m.from)} />
          <Property label={t('to')} value={formatRecipients(m.to)} />
          {m.cc.length ? <Property label={t('cc')} value={formatRecipients(m.cc)} /> : null}
          <Property label={t('subject')} value={m.subject} />
          {(data?.checks ?? []).map((c) => (
            <Property key={c.method} label={c.method.toUpperCase()} value={c.domain ? `${c.result.toUpperCase()} · ${c.domain}` : c.result.toUpperCase()} />
          ))}
        </Properties>
        {error ? (
          <Banner tone="danger" title={t('error')}>{error.message}</Banner>
        ) : !data ? (
          <Text tone="muted">{t('loading')}</Text>
        ) : source === null ? (
          <Banner tone="warning">{t('originalTooLarge')}</Banner>
        ) : (
          <Canvas entry="source" label={t('originalMessage')} props={{ text: source }} height={440} />
        )}
      </Stack>
    </Dialog>
  )
}

export function recipientsLine(m: Message, account: Account | undefined, t: T['t']) {
  const mine = new Set((account?.addresses ?? []).map((a) => a.toLowerCase()))
  const names = [...m.to, ...m.cc].map((p) => (mine.has(p.address.toLowerCase()) ? t('toMe') : personName(p).split(/[\s@]/)[0] || p.address))
  return t('toWho').replace('{who}', () => [...new Set(names)].join(', ') || '—')
}

function MessageView({ target, account, i18n }: { target: Target; account: Account | undefined; i18n: T }) {
  const { t, locale } = i18n
  const { formFactor } = useShellContext()
  const { data: m, error } = useMessage(target)
  const [details, setDetails] = useState(false)
  const [original, setOriginal] = useState(false)
  if (error) return <Banner tone="danger" title={t('error')}>{error.message}</Banner>
  if (!m) return <Text tone="muted">{t('loading')}</Text>
  const sender = m.from[0]
  const replyMenu: MenuEntry[] = [
    { id: 'replyAll', label: t('replyAll'), icon: 'reply' },
    { id: 'forward', label: t('forward'), icon: 'arrow-right' },
    { type: 'separator' },
    ...(sender ? [{ id: 'copy', label: t('copyAddress'), icon: 'copy', copy: sender.address } as MenuEntry] : []),
    { id: 'share', label: t('shareLink'), icon: 'share', share: { path: `/m/${encodeURIComponent(m.mailbox)}/${m.uid}`, title: subjectOf(m, t) } },
    { id: 'original', label: t('showOriginal'), icon: 'code' },
  ]
  const phone = formFactor === 'phone'
  const name = personName(sender) || t('unknownSender')
  const when = phone ? shortDate(m.date, locale) : messageDate(m.date, locale)
  return (
    <Stack gap="md">
      <Stack direction="horizontal" gap="md" align="start">
        <Avatar name={personName(sender) || '?'} size="md" />
        <Stack gap="none" grow>
          {phone ? (
            <Stack direction="horizontal" gap="sm" align="baseline">
              <Text weight="semibold" truncate>{name}</Text>
              <Text tone="muted" size="xs" numeric>{shortDate(m.date, locale)}</Text>
            </Stack>
          ) : (
            <Stack direction="horizontal" gap="xs" align="baseline" wrap>
              <Text weight="semibold">{name}</Text>
              {sender?.name ? <Text tone="muted" size="sm">{`<${sender.address}>`}</Text> : null}
            </Stack>
          )}
          <Stack direction="horizontal" gap="none" align="center">
            <Text tone="muted" size="sm" truncate>{recipientsLine(m, account, t)}</Text>
            <Button variant="ghost" size="sm" icon={details ? 'chevron-up' : 'chevron-down'} label={details ? t('hideDetails') : t('showDetails')} onPress={() => setDetails(!details)} />
          </Stack>
        </Stack>
        <Stack direction="horizontal" gap="none" align="center">
          {phone ? null : <Text tone="muted" size="sm" numeric>{when}</Text>}
          <Button variant="ghost" size="sm" icon="reply" label={t('reply')} onPress={() => startReply(m, account, 'reply')} />
          <Menu
            icon="more"
            variant="ghost"
            size="sm"
            items={replyMenu}
            onSelect={(id) => {
              if (id === 'replyAll' || id === 'forward') startReply(m, account, id)
              else if (id === 'original') setOriginal(true)
            }}
          />
        </Stack>
      </Stack>
      {details ? (
        <Card padding="sm">
          <Stack gap="xs">
            <Text size="sm" tone="muted">{`${t('from')}: ${m.from.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')}`}</Text>
            <Text size="sm" tone="muted">{`${t('to')}: ${m.to.map((p) => p.address).join(', ')}`}</Text>
            {m.cc.length ? <Text size="sm" tone="muted">{`${t('cc')}: ${m.cc.map((p) => p.address).join(', ')}`}</Text> : null}
            <Text size="sm" tone="muted">{longDate(m.date, locale)}</Text>
          </Stack>
        </Card>
      ) : null}
      {m.invitation ? <InvitationCard m={m as Message & { invitation: Invitation }} i18n={i18n} /> : <BookingCard target={target} i18n={i18n} />}
      <MailBody html={m.html} text={m.text} i18n={i18n} onMailto={(address) => openCompose({ account: m.account, to: [{ name: '', address }], mode: 'new' })} />
      <Attachments m={m} i18n={i18n} />
      {original ? <OriginalDialog m={m} i18n={i18n} onClose={() => setOriginal(false)} /> : null}
    </Stack>
  )
}

export type Nav = { older?: () => void; newer?: () => void; position?: string }

type ReaderCoreProps = {
  target: Target
  account: Account | undefined
  i18n: T
  nav: Nav
  embedded?: boolean
  onClose: () => void
  onDone: () => void
  children?: ReactNode
}

function ReaderCore({ target, account, i18n, nav, embedded = false, onClose, onDone, children }: ReaderCoreProps) {
  const { t } = i18n
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const onTop = usePageOnTop()
  const { data: thread, items } = useThread(target)
  const { data: main } = useMessage(target)
  const actions = useMailActions(t)
  const run = useItemActions(account, i18n)
  const [openKeys, setOpenKeys] = useState<string[]>([])
  const marked = useRef<string | null>(null)

  const self: Summary | undefined = items.find((s) => s.mailbox === target.mailbox && s.uid === target.uid) ?? (main ?? undefined)

  useEffect(() => {
    setOpenKeys([])
  }, [target.mailbox, target.uid])

  useEffect(() => {
    if (!onTop || !main) return
    const key = keyOf(target)
    if (marked.current === key) return
    marked.current = key
    const unread = items.filter((s) => !s.seen)
    const mainUnread = !main.seen ? [main as Summary] : []
    const all = [...mainUnread, ...unread.filter((s) => keyOf(s) !== keyOf(main))]
    if (all.length) void actions.markRead(all, true)
  }, [onTop, main, target, items, actions])

  if (!self) {
    return (
      <Card padding="lg">
        <Stack gap="sm">
          <Text tone="muted">{t('loading')}</Text>
          {children}
        </Stack>
      </Card>
    )
  }

  const current = self
  const conversation = items.length ? items : [current]
  const latestTarget = conversation[conversation.length - 1] ?? current
  const role = account?.folders.find((x) => x.id === current.mailbox)?.role
  const canArchive = role !== 'archive' && role !== 'drafts'
  const canSpam = role !== 'junk' && role !== 'drafts' && role !== 'sent'
  const moveTargets = (account?.folders ?? []).filter((x) => x.id !== current.mailbox && x.role !== 'drafts' && x.role !== 'trash')

  async function act(id: string) {
    if (id === 'older') return nav.older?.()
    if (id === 'newer') return nav.newer?.()
    if (id === 'unread') {
      await actions.markRead([current], false)
      return onClose()
    }
    const all = conversation.filter((s) => s.mailbox === current.mailbox)
    const scope = id === 'star' || id === 'unstar' ? [current] : all.length ? all : [current]
    if (id === 'archive' || id === 'delete' || id === 'spam' || id.startsWith('move:') || id === 'inbox') onDone()
    await run(id, scope)
  }

  const shown = new Set(['archive', 'delete', 'unread', 'read', 'star', 'unstar', 'spam', 'move'])
  const overflow: MenuEntry[] = [
    ...itemMenu(current, account, t).filter((e) => !('id' in e) || !shown.has(e.id)),
    ...(phone
      ? ([
          { type: 'separator' },
          { id: 'newer', label: t('newer'), icon: 'chevron-up', disabled: !nav.newer },
          { id: 'older', label: t('older'), icon: 'chevron-down', disabled: !nav.older },
        ] as MenuEntry[])
      : []),
  ]

  const toolbar = (
    <Stack direction="horizontal" gap="xs" align="center" justify="between" wrap>
      <Stack direction="horizontal" gap="none" align="center">
        {!phone && !embedded ? <Button variant="ghost" size="sm" icon="arrow-left" label={t('back')} onPress={onClose} /> : null}
        {canArchive ? <Button variant="ghost" size="sm" icon="archive" label={t('archiveAction')} onPress={() => void act('archive')} /> : null}
        {canSpam && !phone ? <Button variant="ghost" size="sm" icon="filter" label={t('spam')} onPress={() => void act('spam')} /> : null}
        <Button variant="ghost" size="sm" icon="trash" label={t('deleteAction')} onPress={() => void act('delete')} />
        <Button variant="ghost" size="sm" icon="eye-off" label={t('markUnread')} onPress={() => void act('unread')} />
        <Button
          variant="ghost"
          size="sm"
          icon={current.flagged ? 'star-filled' : 'star'}
          label={current.flagged ? t('unstar') : t('star')}
          onPress={() => void act(current.flagged ? 'unstar' : 'star')}
        />
        {moveTargets.length && !phone ? (
          <Menu
            icon="folder"
            tooltip={t('moveTo')}
            variant="ghost"
            size="sm"
            items={moveTargets.map((x) => ({ id: `move:${x.id}`, label: folderName(x, t), icon: 'folder' }))}
            onSelect={(id) => void act(id)}
          />
        ) : null}
        {overflow.some((e) => 'id' in e) ? <Menu icon="more" variant="ghost" size="sm" items={overflow} onSelect={(id) => void act(id)} /> : null}
      </Stack>
      {!phone ? (
        <Stack direction="horizontal" gap="none" align="center">
          {nav.position ? <Text tone="muted" size="xs" numeric>{nav.position}</Text> : null}
          <Button variant="ghost" size="sm" icon="chevron-left" label={t('newer')} disabled={!nav.newer} onPress={() => nav.newer?.()} />
          <Button variant="ghost" size="sm" icon="chevron-right" label={t('older')} disabled={!nav.older} onPress={() => nav.older?.()} />
          {embedded ? <Button variant="ghost" size="sm" icon="x" label={t('close')} onPress={onClose} /> : null}
        </Stack>
      ) : null}
    </Stack>
  )

  const blocks = partitionThread(conversation, new Set(openKeys))
  const replyMessage = main && keyOf(main) === keyOf(latestTarget) ? main : main

  return (
    <Stack gap="md">
      {phone ? null : (
        <>
          {toolbar}
          <Divider />
        </>
      )}
      <Stack direction="horizontal" gap="sm" align="start" justify="between">
        <Stack direction="horizontal" gap="sm" align="center" wrap grow>
          <Text size="xl" weight="semibold">{normalizeSubject((thread ?? current).subject) || t('noSubject')}</Text>
          {conversation.length > 1 ? <Badge>{String(conversation.length)}</Badge> : null}
          {current.labels.map((l) => (
            <Badge key={l} tone="info">{l}</Badge>
          ))}
        </Stack>
      </Stack>
      <Stack gap={phone ? 'md' : 'lg'}>
        {blocks.map((b, i) => (
          <Stack key={b.type === 'open' ? keyOf(b.s) : `folded-${keyOf(b.items[0]!)}`} gap={phone ? 'md' : 'lg'}>
            {i > 0 ? <Divider /> : null}
            {b.type === 'open' ? (
              <MessageView target={b.s} account={account} i18n={i18n} />
            ) : (
              <Stack direction="horizontal" align="center">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="chevron-down"
                  onPress={() => setOpenKeys((prev) => [...prev, ...b.items.map((x) => keyOf(x))])}
                >
                  {b.items.length === 1 ? t('olderMessage1') : t('olderMessages').replace('{n}', String(b.items.length))}
                </Button>
              </Stack>
            )}
          </Stack>
        ))}
      </Stack>
      {replyMessage ? (
        <>
          <Divider />
          <Stack direction="horizontal" gap="sm" wrap>
            <Button variant="secondary" icon="reply" onPress={() => startReply(replyMessage, account, 'reply')}>{t('reply')}</Button>
            {[...replyMessage.to, ...replyMessage.cc].length > 1 ? (
              <Button variant="secondary" icon="reply" onPress={() => startReply(replyMessage, account, 'replyAll')}>{t('replyAll')}</Button>
            ) : null}
            <Button variant="ghost" icon="arrow-right" onPress={() => startReply(replyMessage, account, 'forward')}>{t('forward')}</Button>
          </Stack>
        </>
      ) : null}
      {replyMessage && onTop ? (
        <>
          <Command label={t('reply')} shortcut="R" group={t('conversation')} icon="reply" onRun={() => startReply(replyMessage, account, 'reply')} />
          <Command label={t('replyAll')} shortcut="A" group={t('conversation')} icon="reply" onRun={() => startReply(replyMessage, account, 'replyAll')} />
          <Command label={t('forward')} shortcut="F" group={t('conversation')} icon="arrow-right" onRun={() => startReply(replyMessage, account, 'forward')} />
          <Command label={t('archiveAction')} shortcut="E" group={t('conversation')} icon="archive" onRun={() => void act('archive')} />
          <Command label={t('deleteAction')} shortcut="#" group={t('conversation')} icon="trash" onRun={() => void act('delete')} />
          <Command label={current.flagged ? t('unstar') : t('star')} shortcut="S" group={t('conversation')} icon="star" onRun={() => void act(current.flagged ? 'unstar' : 'star')} />
          <Command label={t('markUnread')} shortcut="Shift+U" group={t('conversation')} icon="eye-off" onRun={() => void act('unread')} />
          <Command label={t('refresh')} shortcut="Shift+R" group={t('conversation')} icon="refresh" onRun={() => void refreshAll()} />
        </>
      ) : null}
      {children}
    </Stack>
  )
}

/** Embedded thread reader inside Pane 2 of the 3-pane desktop split view. */
export function ReaderPane(props: Omit<ReaderCoreProps, 'embedded'>) {
  return (
    <Card padding="lg">
      <ReaderCore {...props} embedded />
    </Card>
  )
}

export function ReaderPage({ target, account, i18n, title, nav, onClose, onDone, children }: { target: Target; account: Account | undefined; i18n: T; title: string; nav: Nav; onClose: () => void; onDone: () => void; children?: ReactNode }) {
  const { t } = i18n
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const run = useItemActions(account, i18n)
  const { data: main } = useMessage(target)

  const phoneTools = phone && main ? (
    <Stack direction="horizontal" gap="none" align="center">
      <Button variant="ghost" size="sm" icon="archive" label={t('archiveAction')} onPress={() => { onDone(); void run('archive', [main]) }} />
      <Button variant="ghost" size="sm" icon="trash" label={t('deleteAction')} onPress={() => { onDone(); void run('delete', [main]) }} />
      <Menu icon="more" variant="ghost" size="sm" items={itemMenu(main, account, t)} onSelect={(id) => void run(id, [main])} />
    </Stack>
  ) : undefined

  return (
    <Page title={phone ? undefined : title} width="wide" actions={phoneTools} onRefresh={() => refreshAll()}>
      <ReaderCore target={target} account={account} i18n={i18n} nav={nav} onClose={onClose} onDone={onDone}>
        {children}
      </ReaderCore>
    </Page>
  )
}
