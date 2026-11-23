import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Command,
  Dialog,
  Divider,
  FilePreview,
  List,
  ListItem,
  Menu,
  Page,
  Stack,
  Text,
  notify,
  usePageOnTop,
  useShellContext,
  type MenuEntry,
} from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import appDef from '../../openbase.app'
import { normalizeSubject, type Account, type Invitation, type Message, type Summary } from '../../shared/mail'
import type { T } from '../i18n'
import { fileSize, keyOf, longDate, messageDate, openCompose, personName, refreshAll, replySubject, shortDate, subjectOf, useMailActions, useMessage, useThread } from '../mail'
import { BookingCard } from './bookings'
import { MailBody } from './body'
import { itemMenu, useItemActions } from './mail-list'

type Target = { mailbox: string; uid: number }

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
  const when = inv.start ? (inv.allDay ? `${new Date(inv.start).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${t('allDay')}` : `${longDate(inv.start, locale)}${inv.end ? ` – ${new Date(inv.end).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}` : ''}`) : ''
  async function reply(value: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') {
    try {
      const r = await respond.run({ mailbox: m.mailbox, uid: m.uid, answer: value })
      setAnswer(r.partstat)
      void notify({ message: t('answerSent'), tone: 'success' })
    } catch (err) {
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
  const open = useAction<{ file: FileRef; record: string }>(appDef, 'openAttachment')
  const [preview, setPreview] = useState<{ file: FileRef; record: string } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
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
  return (
    <Stack gap="xs">
      <Text size="sm" tone="muted">{`${visible.length} ${t('attachments')}`}</Text>
      <List>
        {visible.map((a) => (
          <ListItem key={a.index} icon={/^image\//.test(a.mediaType) ? 'image' : 'paperclip'} title={a.name || `#${a.index + 1}`} meta={busy === a.index ? t('loading') : fileSize(a.size)} onPress={() => void show(a.index)} />
        ))}
      </List>
      <Dialog open={preview !== null} title={preview?.file.name ?? ''} size="lg" onClose={() => setPreview(null)} actions={<Button onPress={() => setPreview(null)}>{t('close')}</Button>}>
        {preview ? <FilePreview collection="files" record={preview.record} field="file" file={preview.file} /> : null}
      </Dialog>
    </Stack>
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
  if (error) return <Banner tone="danger" title={t('error')}>{error.message}</Banner>
  if (!m) return <Text tone="muted">{t('loading')}</Text>
  const sender = m.from[0]
  const replyMenu: MenuEntry[] = [
    { id: 'replyAll', label: t('replyAll'), icon: 'reply' },
    { id: 'forward', label: t('forward'), icon: 'arrow-right' },
    { type: 'separator' },
    ...(sender ? [{ id: 'copy', label: t('copyAddress'), icon: 'copy', copy: sender.address } as MenuEntry] : []),
    { id: 'share', label: t('shareLink'), icon: 'share', share: { path: `/m/${encodeURIComponent(m.mailbox)}/${m.uid}`, title: subjectOf(m, t) } },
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
          <Menu icon="more" variant="ghost" size="sm" items={replyMenu} onSelect={(id) => (id === 'replyAll' || id === 'forward') && startReply(m, account, id)} />
        </Stack>
      </Stack>
      {details ? (
        <Stack gap="xs">
          <Text size="sm" tone="muted">{`${t('from')}: ${m.from.map((p) => (p.name ? `${p.name} <${p.address}>` : p.address)).join(', ')}`}</Text>
          <Text size="sm" tone="muted">{`${t('to')}: ${m.to.map((p) => p.address).join(', ')}`}</Text>
          {m.cc.length ? <Text size="sm" tone="muted">{`${t('cc')}: ${m.cc.map((p) => p.address).join(', ')}`}</Text> : null}
          <Text size="sm" tone="muted">{longDate(m.date, locale)}</Text>
        </Stack>
      ) : null}
      {m.invitation ? <InvitationCard m={m as Message & { invitation: Invitation }} i18n={i18n} /> : <BookingCard target={target} i18n={i18n} />}
      <MailBody html={m.html} text={m.text} i18n={i18n} onMailto={(address) => openCompose({ account: m.account, to: [{ name: '', address }], mode: 'new' })} />
      <Attachments m={m} i18n={i18n} />
    </Stack>
  )
}

export type Nav = { older?: () => void; newer?: () => void; position?: string }

export function ReaderPage({ target, account, i18n, title, nav, onClose, onDone, children }: { target: Target; account: Account | undefined; i18n: T; title: string; nav: Nav; onClose: () => void; onDone: () => void; children?: ReactNode }) {
  const { t, locale } = i18n
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const onTop = usePageOnTop()
  const { data: thread, items } = useThread(target)
  const { data: main } = useMessage(target)
  const actions = useMailActions(t)
  const run = useItemActions(account, i18n)
  const [open, setOpen] = useState<string[]>([])
  const marked = useRef<string | null>(null)

  const self: Summary | undefined = items.find((s) => s.mailbox === target.mailbox && s.uid === target.uid) ?? (main ?? undefined)

  useEffect(() => {
    setOpen([])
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

  const navButtons = (
    <Stack direction="horizontal" gap="xs" align="center">
      {nav.position ? <Text tone="muted" size="sm">{nav.position}</Text> : null}
      <Button variant="ghost" icon="chevron-left" label={t('newer')} disabled={!nav.newer} onPress={() => nav.newer?.()} />
      <Button variant="ghost" icon="chevron-right" label={t('older')} disabled={!nav.older} onPress={() => nav.older?.()} />
    </Stack>
  )

  if (!self) {
    return (
      <Page title={phone ? undefined : title} width="wide" actions={phone ? undefined : navButtons}>
        <Text tone="muted">{t('loading')}</Text>
        {children}
      </Page>
    )
  }

  const current = self
  const last = items.length ? items[items.length - 1]! : current
  const conversation = items.length ? items : [current]
  const role = account?.folders.find((x) => x.id === current.mailbox)?.role
  const canArchive = role !== 'archive' && role !== 'drafts'
  const canSpam = role !== 'junk' && role !== 'drafts' && role !== 'sent'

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

  const shown = new Set(phone ? ['archive', 'delete', 'unread', 'read'] : [])
  const menu: MenuEntry[] = [
    ...itemMenu(current, account, t).filter((e) => !('id' in e) || !shown.has(e.id)),
    ...(phone
      ? ([
          { type: 'separator' },
          { id: 'newer', label: t('newer'), icon: 'chevron-up', disabled: !nav.newer },
          { id: 'older', label: t('older'), icon: 'chevron-down', disabled: !nav.older },
        ] as MenuEntry[])
      : []),
  ]
  const tools = (
    <Stack direction="horizontal" gap="none" align="center">
      {phone ? null : <Button variant="ghost" size="sm" icon="arrow-left" label={t('back')} onPress={onClose} />}
      {canArchive ? <Button variant="ghost" size="sm" icon="archive" label={t('archiveAction')} onPress={() => void act('archive')} /> : null}
      {canSpam && !phone ? <Button variant="ghost" size="sm" icon="filter" label={t('spam')} onPress={() => void act('spam')} /> : null}
      <Button variant="ghost" size="sm" icon="trash" label={t('deleteAction')} onPress={() => void act('delete')} />
      <Button variant="ghost" size="sm" icon="eye-off" label={t('markUnread')} onPress={() => void act('unread')} />
      <Menu icon="more" variant="ghost" size="sm" items={menu} onSelect={(id) => void act(id)} />
    </Stack>
  )

  const blocks: ({ type: 'open'; s: Summary } | { type: 'folded'; items: Summary[] })[] = []
  for (const s of [...conversation].reverse()) {
    const key = keyOf(s)
    if (key === keyOf(last) || open.includes(key) || conversation.length === 1) blocks.push({ type: 'open', s })
    else {
      const prev = blocks[blocks.length - 1]
      if (prev?.type === 'folded') prev.items.push(s)
      else blocks.push({ type: 'folded', items: [s] })
    }
  }

  return (
    <Page title={phone ? undefined : title} width="wide" actions={phone ? tools : navButtons} onRefresh={() => refreshAll()}>
      <Stack gap="md">
        {phone ? null : tools}
        <Stack direction="horizontal" gap="sm" align="start" justify="between">
          <Stack direction="horizontal" gap="sm" align="center" wrap grow>
            <Text size="xl">{normalizeSubject((thread ?? current).subject) || t('noSubject')}</Text>
            {current.labels.map((l) => (
              <Badge key={l}>{l}</Badge>
            ))}
          </Stack>
          <Button variant="ghost" size="sm" icon={current.flagged ? 'star-filled' : 'star'} label={current.flagged ? t('unstar') : t('star')} onPress={() => void act(current.flagged ? 'unstar' : 'star')} />
        </Stack>
        <Card padding={phone ? 'md' : 'lg'}>
          <Stack gap={phone ? 'sm' : 'lg'}>
            {blocks.map((b, i) => (
              <Stack key={b.type === 'open' ? keyOf(b.s) : `folded-${keyOf(b.items[0]!)}`} gap={phone ? 'sm' : 'lg'}>
                {i > 0 ? <Divider /> : null}
                {b.type === 'open' ? (
                  <MessageView target={b.s} account={account} i18n={i18n} />
                ) : (
                  <List>
                    {b.items.map((s) => (
                      <ListItem
                        key={keyOf(s)}
                        avatar={{ name: personName(s.from[0]) || '?' }}
                        title={personName(s.from[0]) || t('unknownSender')}
                        preview={s.preview}
                        meta={shortDate(s.date, locale)}
                        unread={!s.seen}
                        onPress={() => setOpen([...open, keyOf(s)])}
                      />
                    ))}
                  </List>
                )}
              </Stack>
            ))}
          </Stack>
        </Card>
        {main ? (
          <Stack direction="horizontal" gap="sm" wrap>
            <Button icon="reply" onPress={() => startReply(main, account, 'reply')}>{t('reply')}</Button>
            {[...main.to, ...main.cc].length > 1 ? <Button icon="reply" onPress={() => startReply(main, account, 'replyAll')}>{t('replyAll')}</Button> : null}
            <Button icon="arrow-right" onPress={() => startReply(main, account, 'forward')}>{t('forward')}</Button>
          </Stack>
        ) : null}
      </Stack>
      {main && onTop ? (
        <>
          <Command label={t('reply')} shortcut="R" group={t('conversation')} icon="reply" onRun={() => startReply(main, account, 'reply')} />
          <Command label={t('replyAll')} shortcut="A" group={t('conversation')} icon="reply" onRun={() => startReply(main, account, 'replyAll')} />
          <Command label={t('forward')} shortcut="F" group={t('conversation')} icon="arrow-right" onRun={() => startReply(main, account, 'forward')} />
          <Command label={t('archiveAction')} shortcut="E" group={t('conversation')} icon="archive" onRun={() => void act('archive')} />
          <Command label={t('deleteAction')} shortcut="#" group={t('conversation')} icon="trash" onRun={() => void act('delete')} />
          <Command label={current.flagged ? t('unstar') : t('star')} shortcut="S" group={t('conversation')} icon="star" onRun={() => void act(current.flagged ? 'unstar' : 'star')} />
          <Command label={t('markUnread')} shortcut="Shift+U" group={t('conversation')} icon="eye-off" onRun={() => void act('unread')} />
          <Command label={t('refresh')} shortcut="Shift+R" group={t('conversation')} icon="refresh" onRun={() => void refreshAll()} />
        </>
      ) : null}
      {children}
    </Page>
  )
}
