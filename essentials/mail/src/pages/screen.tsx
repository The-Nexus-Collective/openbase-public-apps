import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Banner,
  Button,
  Card,
  Command,
  EmptyState,
  Filter,
  FilterBar,
  Menu,
  Page,
  Pane,
  SelectionBar,
  Split,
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
import { conversations, keyOf, listFor, openCompose, prefetchMail, refreshAll, rememberList, useFolder, useMailActions, useSettings, type Conversation } from '../mail'
import { MailList, useItemActions } from '../components/mail-list'
import { ReaderPage, ReaderPane, type Target } from '../components/reader'
import { Composer } from '../components/compose'

export type ScreenProps = {
  title: string
  subtitle?: string
  count?: number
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
  search?: string
  onSearchChange?: (value: string) => void
  initialTarget?: Target | null
  folderPath?: string
  header?: ReactNode
}

export const mailPath = (s: { mailbox: string; uid: number }) => `/m/${encodeURIComponent(s.mailbox)}/${s.uid}`

function matchesQuery(c: Conversation, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return c.members.some((m) => {
    const people = [...m.from, ...m.to, ...m.cc].map((p) => `${p.name} ${p.address}`).join(' ')
    return `${m.subject} ${m.preview} ${people} ${m.labels.join(' ')}`.toLowerCase().includes(needle)
  })
}

export function NoMailbox({ loading, error }: { loading: boolean; error: Error | null }) {
  const { t } = useT()
  return (
    <Page title={t('inbox')} icon="inbox">
      {error ? (
        <Banner tone="danger" title={t('error')}>
          {error.message}
        </Banner>
      ) : loading ? (
        <EmptyState icon="inbox" title={t('loading')} />
      ) : (
        <EmptyState icon="inbox" title={t('noMailbox')} description={t('noMailboxText')} />
      )}
    </Page>
  )
}

export function MailScreen(props: ScreenProps) {
  const {
    title,
    subtitle,
    count,
    icon,
    account,
    accounts,
    items,
    loading,
    error,
    next,
    onLoadMore,
    empty,
    views,
    view,
    onViewChange,
    search,
    onSearchChange,
    initialTarget = null,
    folderPath,
    header,
  } = props
  const i18n = useT()
  const { t } = i18n
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const onTop = usePageOnTop()
  const navigate = useNavigate()
  const { settings, save: saveSettings } = useSettings()
  const actions = useMailActions(t)
  const run = useItemActions(account, i18n)
  const [checked, setChecked] = useState<string[]>([])
  const [localSearch, setLocalSearch] = useState('')
  const [quickFilters, setQuickFilters] = useState<string[]>([])
  const [localTarget, setLocalTarget] = useState<Target | null>(initialTarget)
  const [paneSizes, setPaneSizes] = useState<number[]>([36, 64])
  const activeTarget = folderPath ? (initialTarget ?? null) : localTarget
  const selectTarget = (target: Target | null, replace = false) => {
    if (folderPath) navigate(target ? mailPath(target) : folderPath, { replace: replace || Boolean(activeTarget) })
    else setLocalTarget(target)
  }

  const splitMode = !phone && settings.readingPane === 'split'
  const searchValue = search !== undefined ? search : localSearch
  const setSearchValue = onSearchChange ?? setLocalSearch

  const path = usePath()
  const allConvs = useMemo(() => conversations(items), [items])
  const convs = useMemo(() => {
    return allConvs.filter((c) => {
      if (search === undefined && searchValue && !matchesQuery(c, searchValue)) return false
      if (quickFilters.includes('unread') && !c.members.some((m) => !m.seen)) return false
      if (quickFilters.includes('starred') && !c.members.some((m) => m.flagged)) return false
      if (quickFilters.includes('attachments') && !c.members.some((m) => m.hasAttachments)) return false
      return true
    })
  }, [allConvs, search, searchValue, quickFilters])

  const chosen = useMemo(() => convs.filter((c) => checked.includes(c.key)).flatMap((c) => c.members), [convs, checked])

  useEffect(() => {
    setChecked((c) => c.filter((k) => convs.some((x) => x.key === k)))
  }, [convs])

  const isDraft = (s: Summary) => s.draft || account?.folders.find((x) => x.id === s.mailbox)?.role === 'drafts'

  useEffect(() => {
    for (const c of convs.slice(0, 4)) if (!isDraft(c.lead)) prefetchMail(c.lead, true)
  }, [convs])

  const activeIndex = activeTarget
    ? convs.findIndex((c) => c.members.some((s) => s.mailbox === activeTarget.mailbox && s.uid === activeTarget.uid))
    : -1
  const newerConv = activeIndex > 0 ? convs[activeIndex - 1] : undefined
  const olderConv = activeIndex >= 0 ? convs[activeIndex + 1] : undefined

  useEffect(() => {
    if (!splitMode) return
    for (const c of [olderConv, newerConv]) if (c && !isDraft(c.lead)) prefetchMail(c.lead, true)
  }, [splitMode, olderConv, newerConv])

  function openItem(c: Conversation) {
    const s = c.lead
    if (isDraft(s)) {
      openCompose({ mode: 'new', account: account?.id, draft: { mailbox: s.mailbox, uid: s.uid } })
      return
    }
    prefetchMail(s, true)
    rememberList(path, convs)
    if (splitMode) {
      selectTarget({ mailbox: s.mailbox, uid: s.uid })
    } else {
      navigate(mailPath(s))
    }
  }

  function stepTo(c: Conversation | undefined) {
    if (!c) return
    prefetchMail(c.lead, true)
    selectTarget({ mailbox: c.lead.mailbox, uid: c.lead.uid }, true)
  }

  const bulk: MenuEntry[] = [
    { id: 'read', label: t('markRead'), icon: 'eye' },
    { id: 'unread', label: t('markUnread'), icon: 'eye-off' },
    { id: 'star', label: t('star'), icon: 'star' },
    { id: 'unstar', label: t('unstar'), icon: 'star-filled' },
    { id: 'spam', label: t('spam'), icon: 'filter' },
    ...((account?.folders ?? []).filter((x) => x.role !== 'drafts' && x.role !== 'trash').length
      ? [
          {
            id: 'move',
            label: t('moveTo'),
            icon: 'move',
            items: (account?.folders ?? [])
              .filter((x) => x.role !== 'drafts' && x.role !== 'trash')
              .map((x) => ({ id: `move:${x.id}`, label: x.role === 'inbox' ? t('inbox') : x.name })),
          } as MenuEntry,
        ]
      : []),
  ]

  async function onBulk(id: string) {
    const scope = chosen
    if (id === 'archive' || id === 'delete' || id === 'spam' || id.startsWith('move:')) setChecked([])
    await run(id, scope)
  }

  const pageActions = (
    <Stack direction="horizontal" gap="xs" align="center">
      {!phone ? (
        <Button
          variant="ghost"
          size="sm"
          icon={splitMode ? 'list' : 'layout'}
          label={splitMode ? t('fullWidthList') : t('splitReading')}
          onPress={() => void saveSettings({ readingPane: splitMode ? 'list' : 'split' })}
        />
      ) : null}
      {!phone ? <Button variant="ghost" size="sm" icon="refresh" label={t('refresh')} onPress={() => void refreshAll()} /> : null}
      <Button variant="ghost" size="sm" icon="settings" label={t('settings')} onPress={() => navigate('/settings')} />
      <Button variant="primary" size="sm" icon="edit" onPress={() => openCompose({ mode: 'new', account: account?.id })}>
        {t('compose')}
      </Button>
    </Stack>
  )

  const hasFilters = Boolean(searchValue.trim() || quickFilters.length)
  const filterControls = (
    <FilterBar
      search={searchValue}
      searchPlaceholder={t('searchPlaceholder')}
      onSearchChange={setSearchValue}
      onClear={
        hasFilters
          ? () => {
              setSearchValue('')
              setQuickFilters([])
            }
          : undefined
      }
      collapseAfter={3}
    >
      <Filter
        id="quick"
        label={t('quickFilters')}
        multiple
        value={quickFilters}
        options={[
          { value: 'unread', label: t('unread') },
          { value: 'starred', label: t('starred') },
          { value: 'attachments', label: t('hasAttachments') },
        ]}
        onChange={(v) => setQuickFilters(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : [])}
      />
    </FilterBar>
  )

  const listHeader = (
    <Stack gap="xs">
      {header}
      {filterControls}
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
      {!items.length && loading ? <Text size="sm" tone="muted">{t('loading')}</Text> : null}
    </Stack>
  )

  const activeKey = activeTarget ? keyOf(activeTarget) : null
  const position =
    activeIndex >= 0 ? t('position').replace('{n}', String(activeIndex + 1)).replace('{total}', String(convs.length)) : undefined

  const emptyState = hasFilters && !convs.length ? { title: t('emptySearch'), description: t('emptySearchText'), icon: 'search' } : empty

  const listView = (
    <MailList
      items={convs}
      account={account}
      selected={splitMode ? activeKey : null}
      checked={checked}
      onCheck={setChecked}
      onOpen={openItem}
      compact={settings.density === 'compact'}
      loading={loading}
      next={next}
      onLoadMore={onLoadMore}
      empty={emptyState}
      i18n={i18n}
    />
  )

  return (
    <Page
      title={title}
      subtitle={subtitle}
      count={count}
      icon={icon}
      width="full"
      bar={!phone}
      actions={pageActions}
      onRefresh={() => refreshAll()}
      views={views}
      view={view}
      onViewChange={onViewChange}
    >
      {splitMode ? (
        <Split resizable fill flush sizes={paneSizes} onResize={setPaneSizes}>
          <Pane flush minSize={26} label={title}>
            <Card padding="sm">
              {listHeader}
            </Card>
            {listView}
          </Pane>
          <Pane minSize={38} label={t('conversation')}>
            {activeTarget ? (
              <ReaderPane
                key={keyOf(activeTarget)}
                target={activeTarget}
                account={account}
                i18n={i18n}
                nav={{
                  older: olderConv ? () => stepTo(olderConv) : undefined,
                  newer: newerConv ? () => stepTo(newerConv) : undefined,
                  position,
                }}
                onClose={() => selectTarget(null, true)}
                onDone={() => {
                  if (olderConv) stepTo(olderConv)
                  else if (newerConv) stepTo(newerConv)
                  else selectTarget(null, true)
                }}
              />
            ) : (
              <EmptyState icon="mail" title={t('selectMail')} description={t('selectMailText')} />
            )}
          </Pane>
        </Split>
      ) : (
        <Stack gap="sm">
          {listHeader}
          {listView}
        </Stack>
      )}
      <Composer accounts={accounts} i18n={i18n} />
      {onTop ? (
        <>
          <Command label={t('compose')} shortcut="C" group={t('inbox')} icon="edit" onRun={() => openCompose({ mode: 'new', account: account?.id })} />
          <Command label={t('focusSearch')} shortcut="/" group={t('inbox')} icon="search" onRun={() => navigate('/search')} />
          <Command label={t('selectAll')} shortcut="Mod+Shift+A" group={t('inbox')} icon="check" onRun={() => setChecked(convs.map((c) => c.key))} />
          {chosen.length ? <Command label={t('markRead')} shortcut="Shift+I" group={t('inbox')} icon="eye" onRun={() => void actions.markRead(chosen, true)} /> : null}
          {splitMode ? (
            <>
              <Command
                label={t('older')}
                shortcut="J"
                group={t('conversation')}
                icon="chevron-down"
                onRun={() => (activeIndex < 0 ? convs[0] && stepTo(convs[0]) : stepTo(olderConv))}
              />
              <Command
                label={t('newer')}
                shortcut="K"
                group={t('conversation')}
                icon="chevron-up"
                onRun={() => stepTo(newerConv)}
              />
              {activeTarget ? (
                <Command label={t('close')} shortcut="Escape" group={t('conversation')} icon="x" onRun={() => selectTarget(null, true)} />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  )
}

/** One mail and its conversation over the whole page, used on phones and in full-width list mode. */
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
