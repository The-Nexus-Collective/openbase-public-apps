import { useCallback, useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Page, RichTextField, Section, SegmentedControl, Select, Stack, Switch, Text, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import appDef from '../../openbase.app'
import type { Account, MessagePage, Summary } from '../../shared/mail'
import { useT } from '../i18n'
import { DEFAULT_SETTINGS, applyPatches, folderName, useFolder, useOverview, useSearchMail, useSettings, useStarred, useStoreVersion, FOLDER_ICON } from '../mail'
import { Composer } from '../components/compose'
import type { Target } from '../components/reader'
import { MailScreen, MessageScreen, NoMailbox } from './screen'

function useOlder(folder: string | null, first: { next: number | null }, unread: boolean, query: string) {
  const messages = useAction<MessagePage>(appDef, 'messages')
  const [older, setOlder] = useState<Summary[]>([])
  const [next, setNext] = useState<number | null>(null)
  useStoreVersion()
  useEffect(() => {
    setOlder([])
    setNext(null)
  }, [folder, unread, query])
  const cursor = older.length ? next : first.next
  const loadMore = useCallback(async () => {
    if (!folder || !cursor) return
    const page = await messages.run({ folder, before: cursor, ...(unread ? { unread: true } : {}), ...(query ? { query } : {}) })
    setOlder((o) => [...o, ...page.items.filter((s) => !o.some((x) => x.uid === s.uid))])
    setNext(page.next)
  }, [folder, cursor, unread, query, messages])
  return { older: applyPatches(older), next: cursor, loadMore, loading: messages.loading }
}

function FolderScreen({ account, accounts, folderId, initialTarget = null }: { account: Account; accounts: Account[]; folderId: string; initialTarget?: Target | null }) {
  const { t } = useT()
  const folder = account.folders.find((x) => x.id === folderId)
  const [view, setView] = useState('all')
  const [searchText, setSearchText] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(searchText.trim()), 260)
    return () => clearTimeout(id)
  }, [searchText])

  const unread = view === 'unread'
  const first = useFolder(folderId, { unread, ...(debouncedQuery ? { query: debouncedQuery } : {}) })
  const { older, next, loadMore, loading } = useOlder(folderId, first, unread, debouncedQuery)
  const items = [...first.items, ...older.filter((s) => !first.items.some((x) => x.uid === s.uid))]
  const role = folder?.role ?? 'other'
  const empty = debouncedQuery
    ? { title: t('emptySearch'), description: t('emptySearchText'), icon: 'search' }
    : role === 'inbox'
    ? { title: unread ? t('noUnread') : t('emptyInbox'), description: unread ? t('noUnreadText') : t('emptyInboxText'), icon: 'check' }
    : { title: t('emptyFolder'), description: t('emptyFolderText'), icon: FOLDER_ICON[role] }
  const title = folder ? folderName(folder, t) : t('inbox')
  const unseen = folder?.unseen ?? 0
  const subtitle = account.kind === 'shared' ? account.name : unseen && (role === 'inbox' || role === 'other') ? `${unseen} ${t('unreadCount')}` : undefined
  return (
    <MailScreen
      title={title}
      subtitle={subtitle}
      count={unseen && (role === 'inbox' || role === 'other') ? unseen : undefined}
      icon={FOLDER_ICON[role]}
      account={account}
      accounts={accounts}
      items={items}
      loading={first.loading || loading}
      error={first.error}
      next={next}
      onLoadMore={() => void loadMore()}
      empty={empty}
      views={
        role === 'inbox' || role === 'other'
          ? [
              { value: 'all', label: t('all'), icon: 'inbox' },
              { value: 'unread', label: t('unread'), icon: 'mail', count: unseen || undefined },
            ]
          : undefined
      }
      view={role === 'inbox' || role === 'other' ? view : undefined}
      onViewChange={setView}
      search={searchText}
      onSearchChange={setSearchText}
      initialTarget={initialTarget}
    />
  )
}

export function InboxPage() {
  const { primary, accounts, loading, error } = useOverview()
  const inbox = primary?.folders.find((x) => x.role === 'inbox')
  if (!primary || !inbox) return <NoMailbox loading={loading} error={error} />
  return <FolderScreen account={primary} accounts={accounts} folderId={inbox.id} />
}

export function FolderPage({ params }: { params: Record<string, string> }) {
  const { accounts, loading, error } = useOverview()
  const id = decodeURIComponent(params.folder ?? '')
  const account = accounts.find((a) => a.folders.some((x) => x.id === id))
  if (!account) return <NoMailbox loading={loading} error={error} />
  return <FolderScreen account={account} accounts={accounts} folderId={id} />
}

export function MessageLinkPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { formFactor } = useShellContext()
  const { settings } = useSettings()
  const { accounts, primary, loading, error } = useOverview()
  const id = decodeURIComponent(params.folder ?? '')
  const uid = Number(params.uid)
  const account = accounts.find((a) => a.folders.some((x) => x.id === id))
  const folder = account?.folders.find((x) => x.id === id)
  if (!account || !folder || !Number.isInteger(uid)) return <NoMailbox loading={loading} error={error} />
  if (formFactor !== 'phone' && settings.readingPane === 'split') {
    return <FolderScreen account={account} accounts={accounts} folderId={id} initialTarget={{ mailbox: id, uid }} />
  }
  const back = account.id === primary?.id && folder.role === 'inbox' ? '/' : `/f/${encodeURIComponent(id)}`
  return <MessageScreen key={`${id}:${uid}`} account={account} accounts={accounts} folderId={id} uid={uid} title={folderName(folder, t)} back={back} />
}

export function StarredPage() {
  const { t } = useT()
  const { primary, accounts, loading: overviewLoading, error: overviewError } = useOverview()
  const [accountId, setAccountId] = useState<string | null>(null)
  const account = accounts.find((a) => a.id === accountId) ?? primary ?? undefined
  const starred = useStarred(account?.id ?? null)
  if (!account) return <NoMailbox loading={overviewLoading} error={overviewError} />
  const items = starred.items.map((s) => ({ ...s, folder: folderLabel(account, s.mailbox, t) }))
  return (
    <MailScreen
      title={t('starred')}
      subtitle={accounts.length > 1 ? account.name : undefined}
      icon="star"
      account={account}
      accounts={accounts}
      items={items}
      loading={starred.loading}
      error={starred.error}
      next={null}
      empty={{ title: t('emptyStarred'), description: t('emptyStarredText'), icon: 'star' }}
      header={<AccountPicker accounts={accounts} value={account.id} onChange={setAccountId} />}
    />
  )
}

function folderLabel(account: Account, mailbox: string, t: ReturnType<typeof useT>['t']): string {
  const f = account.folders.find((x) => x.id === mailbox)
  return f ? folderName(f, t) : ''
}

function AccountPicker({ accounts, value, onChange }: { accounts: Account[]; value: string; onChange: (id: string) => void }) {
  const { t } = useT()
  if (accounts.length < 2) return null
  return <Select label={t('account')} value={value} options={accounts.map((a) => ({ value: a.id, label: a.kind === 'shared' ? a.name : a.primary ?? a.name }))} onChange={onChange} />
}

export function SearchPage() {
  const { t } = useT()
  const { primary, accounts, loading: overviewLoading, error: overviewError } = useOverview()
  const [accountId, setAccountId] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setQuery(text), 300)
    return () => clearTimeout(id)
  }, [text])
  const account = accounts.find((a) => a.id === accountId) ?? primary ?? undefined
  const found = useSearchMail(account?.id ?? null, query)
  if (!account) return <NoMailbox loading={overviewLoading} error={overviewError} />
  const items = found.items.map((s) => ({ ...s, folder: folderLabel(account, s.mailbox, t) }))
  const searching = Boolean(query.trim())
  return (
    <MailScreen
      title={t('search')}
      icon="search"
      account={account}
      accounts={accounts}
      items={searching ? items : []}
      loading={found.loading}
      error={found.error}
      next={null}
      search={text}
      onSearchChange={setText}
      empty={searching ? { title: t('emptySearch'), description: t('emptySearchText'), icon: 'search' } : { title: t('search'), description: t('searchHint'), icon: 'search' }}
      header={<AccountPicker accounts={accounts} value={account.id} onChange={setAccountId} />}
    />
  )
}

export function SettingsPage() {
  const i18n = useT()
  const { t } = i18n
  const navigate = useNavigate()
  const { accounts } = useOverview()
  const { settings, save, loading, userId } = useSettings()
  const [signature, setSignature] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const value = signature ?? settings.signature

  async function apply(patch: Partial<typeof DEFAULT_SETTINGS>) {
    setError(null)
    try {
      await save(patch)
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Page title={t('settings')} icon="settings" actions={<Button variant="ghost" icon="arrow-left" onPress={() => navigate('/')}>{t('inbox')}</Button>}>
      {error ? <Banner tone="danger" title={t('error')}>{error}</Banner> : null}
      <Section title={t('readingLayout')} description={t('readingLayoutHint')}>
        <SegmentedControl
          label={t('readingLayout')}
          value={settings.readingPane}
          options={[
            { value: 'split', label: t('splitReading') },
            { value: 'list', label: t('fullWidthList') },
          ]}
          onChange={(v) => void apply({ readingPane: v === 'list' ? 'list' : 'split' })}
        />
      </Section>
      <Section title={t('density')}>
        <Switch label={t('compact')} checked={settings.density === 'compact'} onChange={(on) => void apply({ density: on ? 'compact' : 'comfortable' })} />
      </Section>
      <Section title={t('signature')} description={t('signatureHint')}>
        <Stack gap="sm">
          <RichTextFieldWithSave
            label={t('signature')}
            value={value}
            disabled={loading || !userId}
            canSave={Boolean(!loading && userId && signature !== null && signature !== settings.signature)}
            saveLabel={t('save')}
            savedLabel={saved && signature === null ? t('saved') : null}
            onChange={(v) => {
              setSignature(v)
              setSaved(false)
            }}
            onSave={() => void apply({ signature: value }).then(() => setSignature(null))}
          />
        </Stack>
      </Section>
      <Section title={t('undoSend')} description={t('undoSendHint')}>
        <SegmentedControl
          label={t('undoSend')}
          value={String(settings.undoSeconds)}
          options={[0, 5, 10, 20, 30].map((n) => ({ value: String(n), label: n ? `${n} s` : t('off') }))}
          onChange={(v) => void apply({ undoSeconds: Number(v) })}
        />
      </Section>
      <Section title={t('bookingsSetting')} description={t('bookingsSettingHint')}>
        <Switch label={t('bookingsSwitch')} checked={settings.detectBookings} onChange={(on) => void apply({ detectBookings: on })} />
      </Section>
      <Section title={t('accounts')} description={t('accountsHint')}>
        <Stack gap="xs">
          {accounts.map((a) => (
            <Text key={a.id}>{`${a.kind === 'shared' ? a.name : t('personalAccount')} · ${a.addresses.join(', ')}${a.canSend ? '' : ` · ${t('readOnly')}`}`}</Text>
          ))}
        </Stack>
      </Section>
      <Composer accounts={accounts} i18n={i18n} />
    </Page>
  )
}

function RichTextFieldWithSave({
  label,
  value,
  disabled,
  canSave,
  saveLabel,
  savedLabel,
  onChange,
  onSave,
}: {
  label: string
  value: string
  disabled: boolean
  canSave: boolean
  saveLabel: string
  savedLabel: string | null
  onChange: (v: string) => void
  onSave: () => void
}) {
  return (
    <Stack gap="sm">
      <RichTextField label={label} value={value} minRows={4} disabled={disabled} onChange={onChange} />
      <Stack direction="horizontal" gap="sm" align="center">
        <Button variant="primary" disabled={!canSave} onPress={onSave}>
          {saveLabel}
        </Button>
        {savedLabel ? <Text size="sm" tone="muted">{savedLabel}</Text> : null}
      </Stack>
    </Stack>
  )
}
