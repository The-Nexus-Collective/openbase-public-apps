import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Banner,
  Button,
  Command,
  EmptyState,
  Menu,
  Page,
  SelectionBar,
  Stack,
  Text,
  useNavigate,
  usePath,
  usePageOnTop,
  useShellContext,
  type MenuEntry,
  type PageView,
} from '@openbase/app-sdk/ui'
import type { Account, Summary } from '../../shared/mail'
import { useT } from '../i18n'
import { conversations, listFor, openCompose, prefetchMail, refreshAll, rememberList, useFolder, useMailActions, useSettings, type Conversation } from '../mail'
import { MailList, useItemActions } from '../components/mail-list'
import { ReaderPage } from '../components/reader'
import { Composer } from '../components/compose'

export type ScreenProps = {
  title: string
  subtitle?: string
  icon?: string
  account: Account | undefined
  accounts: Account[]
  items: (Summary & { folder?: string })[]
  loading: boolean
  error: Error | null
  next: number | null
  onLoadMore?: () => void
  empty: { title: string; description: string; icon: string }
  views?: PageView[]
  view?: string
  onViewChange?: (value: string) => void
  header?: ReactNode
}

export const mailPath = (s: { mailbox: string; uid: number }) => `/m/${encodeURIComponent(s.mailbox)}/${s.uid}`

export function NoMailbox({ loading, error }: { loading: boolean; error: Error | null }) {
  const { t } = useT()
  return (
    <Page title={t('inbox')} icon="message">
      {error ? (
        <Banner tone="danger" title={t('error')}>
          {error.message}
        </Banner>
      ) : loading ? (
        <EmptyState icon="message" title={t('loading')} />
      ) : (
        <EmptyState icon="message" title={t('noMailbox')} description={t('noMailboxText')} />
      )}
    </Page>
  )
}

export function MailScreen(props: ScreenProps) {
  const { title, subtitle, icon, account, accounts, items, loading, error, next, onLoadMore, empty, views, view, onViewChange, header } = props
  const i18n = useT()
  const { t } = i18n
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const onTop = usePageOnTop()
  const navigate = useNavigate()
  const { settings } = useSettings()
  const actions = useMailActions(t)
  const run = useItemActions(account, i18n)
  const [checked, setChecked] = useState<string[]>([])

  const path = usePath()
  const convs = useMemo(() => conversations(items), [items])
  const chosen = useMemo(() => convs.filter((c) => checked.includes(c.key)).flatMap((c) => c.members), [convs, checked])

  useEffect(() => {
    setChecked((c) => c.filter((k) => convs.some((x) => x.key === k)))
  }, [convs])

  const isDraft = (s: Summary) => s.draft || account?.folders.find((x) => x.id === s.mailbox)?.role === 'drafts'

  useEffect(() => {
    for (const c of convs.slice(0, 3)) if (!isDraft(c.lead)) prefetchMail(c.lead, true)
  }, [convs])

  function openItem(c: Conversation) {
    const s = c.lead
    if (isDraft(s)) {
      openCompose({ mode: 'new', account: account?.id, draft: { mailbox: s.mailbox, uid: s.uid } })
      return
    }
    prefetchMail(s, true)
    rememberList(path, convs)
    navigate(mailPath(s))
  }

  const bulk: MenuEntry[] = [
    { id: 'read', label: t('markRead'), icon: 'eye' },
    { id: 'unread', label: t('markUnread'), icon: 'eye-off' },
    { id: 'star', label: t('star'), icon: 'star' },
    { id: 'unstar', label: t('unstar'), icon: 'star-filled' },
    { id: 'spam', label: t('spam'), icon: 'filter' },
    ...((account?.folders ?? []).filter((x) => x.role !== 'drafts' && x.role !== 'trash').length
      ? [{ id: 'move', label: t('moveTo'), icon: 'move', items: (account?.folders ?? []).filter((x) => x.role !== 'drafts' && x.role !== 'trash').map((x) => ({ id: `move:${x.id}`, label: x.role === 'inbox' ? t('inbox') : x.name })) } as MenuEntry]
      : []),
  ]

  async function onBulk(id: string) {
    const scope = chosen
    if (id === 'archive' || id === 'delete' || id === 'spam' || id.startsWith('move:')) setChecked([])
    await run(id, scope)
  }

  const pageActions = (
    <Stack direction="horizontal" gap="xs" align="center">
      {!phone ? <Button variant="ghost" icon="refresh" label={t('refresh')} onPress={() => void refreshAll()} /> : null}
      <Button variant="ghost" icon="settings" label={t('settings')} onPress={() => navigate('/settings')} />
      <Button variant="primary" icon="edit" onPress={() => openCompose({ mode: 'new', account: account?.id })}>
        {t('compose')}
      </Button>
    </Stack>
  )

  const list = (
    <Stack gap="sm">
      {header}
      {error ? (
        <Banner tone="danger" title={t('error')}>
          {error.message}
        </Banner>
      ) : null}
      {chosen.length ? (
        <SelectionBar count={chosen.length} label={t('selected')} onClear={() => setChecked([])}>
          <Button variant="ghost" size="sm" icon="archive" label={t('archiveAction')} onPress={() => void onBulk('archive')} />
          <Button variant="ghost" size="sm" icon="trash" label={t('deleteAction')} onPress={() => void onBulk('delete')} />
          <Menu icon="more" variant="ghost" size="sm" items={bulk} onSelect={(id) => void onBulk(id)} />
        </SelectionBar>
      ) : null}
      {!items.length && loading ? <Text tone="muted">{t('loading')}</Text> : null}
      <MailList
        items={convs}
        account={account}
        selected={null}
        checked={checked}
        onCheck={setChecked}
        onOpen={openItem}
        compact={settings.density === 'compact'}
        loading={loading}
        next={next}
        onLoadMore={onLoadMore}
        empty={empty}
        i18n={i18n}
      />
    </Stack>
  )

  return (
    <Page
      title={title}
      subtitle={subtitle}
      icon={icon}
      width="full"
      actions={pageActions}
      onRefresh={() => refreshAll()}
      views={views}
      view={view}
      onViewChange={onViewChange}
    >
      {list}
      <Composer accounts={accounts} i18n={i18n} />
      {onTop ? (
        <>
          <Command label={t('compose')} shortcut="C" group={t('inbox')} icon="edit" onRun={() => openCompose({ mode: 'new', account: account?.id })} />
          <Command label={t('focusSearch')} shortcut="/" group={t('inbox')} icon="search" onRun={() => navigate('/search')} />
          <Command label={t('selectAll')} shortcut="Mod+Shift+A" group={t('inbox')} icon="check" onRun={() => setChecked(convs.map((c) => c.key))} />
          {chosen.length ? <Command label={t('markRead')} shortcut="Shift+I" group={t('inbox')} icon="eye" onRun={() => void actions.markRead(chosen, true)} /> : null}
        </>
      ) : null}
    </Page>
  )
}

/** One mail and its conversation over the whole page, as in a mail program: back to the list, older and newer. */
export function MessageScreen({ account, accounts, folderId, uid, title, back }: { account: Account; accounts: Account[]; folderId: string; uid: number; title: string; back: string }) {
  const i18n = useT()
  const { t } = i18n
  const navigate = useNavigate()
  const onTop = usePageOnTop()
  const { formFactor } = useShellContext()
  const from = useMemo(() => listFor(folderId, uid), [folderId, uid])
  const list = useFolder(from ? null : folderId)
  const own = useMemo(() => conversations(list.items), [list.items])
  const convs = from?.items ?? own
  const index = convs.findIndex((c) => c.members.some((s) => s.mailbox === folderId && s.uid === uid))
  const newer = index > 0 ? convs[index - 1] : undefined
  const older = index >= 0 ? convs[index + 1] : undefined

  useEffect(() => {
    for (const c of [older, newer]) if (c) prefetchMail(c.lead, true)
  }, [older, newer])

  const go = (c: Conversation | undefined) => c && navigate(mailPath(c.lead), { replace: true })
  const leave = () => navigate(from?.path ?? back)

  const position = index >= 0 && formFactor !== 'phone' ? t('position').replace('{n}', String(index + 1)).replace('{total}', String(convs.length)) : undefined

  return (
    <ReaderPage
      target={{ mailbox: folderId, uid }}
      account={account}
      i18n={i18n}
      title={title}
      nav={{ older: older ? () => go(older) : undefined, newer: newer ? () => go(newer) : undefined, position }}
      onClose={leave}
      onDone={() => (older ? go(older) : newer ? go(newer) : leave())}
    >
      <Composer accounts={accounts} i18n={i18n} />
      {onTop ? (
        <>
          <Command label={t('older')} shortcut="J" group={t('conversation')} icon="chevron-down" onRun={() => go(older)} />
          <Command label={t('newer')} shortcut="K" group={t('conversation')} icon="chevron-up" onRun={() => go(newer)} />
          <Command label={t('back')} shortcut="U" group={t('conversation')} icon="arrow-left" onRun={leave} />
          <Command label={t('back')} shortcut="Escape" group={t('conversation')} icon="arrow-left" onRun={leave} />
        </>
      ) : null}
    </ReaderPage>
  )
}
