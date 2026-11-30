import { useEffect, useMemo, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useReadAction, useSearch } from '@openbase/app-sdk/react'
import { snippetMarkdown, type AppNotification } from '@openbase/app-sdk'
import { Button, Card, Dialog, EmptyState, Filter, FilterBar, Form, Grid, Icon, List, ListItem, notify, Page, PeopleField, Progress, RichText, Section, Stack, Switch, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { type BrowseRow, type ChannelRow, type MessageRecord, plainText, type Sidebar } from '../../shared/teams'
import { useT } from '../i18n'
import { useActivity } from '../activity'
import { errorText, lastActivity, lastOpen, startConversation, useSidebar, useTitle } from '../teams'

/**
 * On a computer the start is a conversation, as in the desktop program: the
 * one open last on this device, else the first channel. On a phone it is the
 * home of the iPhone app: shortcuts, what is unread, then the sections.
 */
export function HomePage() {
  const { t } = useT()
  const navigate = useNavigate()
  const phone = useShellContext().formFactor === 'phone'
  const sidebar = useSidebar().data
  const [empty, setEmpty] = useState(false)
  const loaded = Boolean(sidebar)
  useEffect(() => {
    if (phone || !sidebar) return
    let gone = false
    void lastOpen().then((last) => {
      if (gone) return
      const id = startConversation(sidebar, last)
      if (id) navigate(`/c/${id}`, { replace: true })
      else setEmpty(true)
    })
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone, loaded])

  if (!sidebar || (!phone && !empty)) return <Page title={t('appName')} icon="message"><Progress label={t('loading')} /></Page>
  const rows = [...sidebar.starred, ...sidebar.channels, ...sidebar.direct]
  if (!rows.length) {
    return (
      <Page title={t('appName')} icon="message">
        <EmptyState icon="message" title={t('welcome')} description={t('welcomeText')}>
          <Stack direction="horizontal" justify="center" gap="sm">
            <Button variant="primary" icon="add" onPress={() => navigate('/new')}>{t('newChannel')}</Button>
            <Button icon="search" onPress={() => navigate('/browse')}>{t('browse')}</Button>
          </Stack>
        </EmptyState>
      </Page>
    )
  }
  return <PhoneHome sidebar={sidebar} />
}

function PhoneHome({ sidebar }: { sidebar: Sidebar }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const title = useTitle()
  const open = (c: ChannelRow) => navigate(`/c/${c.id}`)
  const all = [...sidebar.starred, ...sidebar.channels, ...sidebar.direct]
  const unread = all.filter((c) => !c.muted && (c.unread > 0 || c.mentions > 0))
  const mentioned = all.filter((c) => c.mentions > 0)
  const mentions = mentioned.reduce((n, c) => n + c.mentions, 0)
  const moved = new Set(unread.map((c) => c.id))
  const sections: { id: string; title: string; rows: ChannelRow[]; add?: { label: string; path: string } }[] = [
    { id: 'unread', title: t('unreadSection'), rows: unread },
    { id: 'starred', title: t('starred'), rows: sidebar.starred.filter((c) => !moved.has(c.id)) },
    { id: 'channels', title: t('channels'), rows: sidebar.channels.filter((c) => !moved.has(c.id)), add: { label: t('newChannel'), path: '/new' } },
    { id: 'direct', title: t('direct'), rows: sidebar.direct.filter((c) => !moved.has(c.id)), add: { label: t('newDirect'), path: '/dm' } },
  ]
  const item = (c: ChannelRow) => {
    const count = c.mentions || (c.kind === 'direct' && !c.muted ? c.unread : 0)
    const meta = lastActivity(c.lastMessageAt, locale)
    return (
      <ListItem
        key={c.id}
        title={title(c, t)}
        {...(c.kind === 'direct' ? (c.people.length === 1 ? { person: c.people[0] } : c.people.length ? { people: c.people } : { icon: 'code' }) : { icon: c.public ? 'hash' : 'lock' })}
        {...(meta ? { meta } : {})}
        {...(count ? { badge: count } : {})}
        unread={c.unread > 0 && !c.muted}
        quiet={c.muted}
        onPress={() => open(c)}
      />
    )
  }
  return (
    <Page title={t('appName')} icon="message">
      <Stack gap="lg">
        <Grid columns={4} phoneColumns={2} gap="sm">
          <Tile icon="inbox" title={t('catchUp')} detail={unread.length ? t('newCount', { count: unread.length }) : t('allRead')} lit={unread.length > 0} onPress={() => unread[0] && open(unread[0])} />
          <Tile icon="at" title={t('mentionsTile')} detail={mentions ? t('newCount', { count: mentions }) : t('noneNew')} lit={mentions > 0} onPress={() => mentioned[0] && open(mentioned[0])} />
          <Tile icon="hash" title={t('channels')} detail={t('browseShort')} onPress={() => navigate('/browse')} />
          <Tile icon="users" title={t('people')} detail={t('newMessage')} onPress={() => navigate('/dm')} />
        </Grid>
        {sections.map((section) =>
          section.rows.length || section.add ? (
            <Section
              key={section.id}
              title={section.title}
              {...(section.add ? { actions: <Button variant="ghost" icon="add" onPress={() => navigate(section.add!.path)}>{section.add.label}</Button> } : {})}
            >
              {section.rows.length ? <List>{section.rows.map(item)}</List> : null}
            </Section>
          ) : null,
        )}
      </Stack>
    </Page>
  )
}

function Tile({ icon, title, detail, lit, onPress }: { icon: string; title: string; detail: string; lit?: boolean; onPress: () => void }) {
  return (
    <Card padding="sm" onPress={onPress} label={`${title}: ${detail}`}>
      <Stack gap="xs">
        <Icon name={icon} tone={lit ? 'primary' : 'default'} />
        <Stack gap="none">
          <Text weight="semibold" truncate>{title}</Text>
          <Text size="sm" tone="muted" truncate>{detail}</Text>
        </Stack>
      </Stack>
    </Card>
  )
}

export function BrowsePage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const found = useReadAction<{ items: BrowseRow[] }>(app, 'browse', { query, archived }, { collections: ['channels', 'memberships'] })
  const join = useAction(app, 'joinChannel')
  const items = found.data?.items ?? []
  return (
    <Page title={t('browse')} icon="search" actions={<Button variant="primary" icon="add" onPress={() => navigate('/new')}>{t('newChannel')}</Button>}>
      <FilterBar search={query} onSearchChange={setQuery} searchPlaceholder={t('jump')}>
        <Switch label={t('showArchived')} checked={archived} onChange={setArchived} />
      </FilterBar>
      {found.loading ? (
        <Progress label={t('loading')} />
      ) : items.length ? (
        <List>
          {items.map((c) => (
            <ListItem
              key={c.id}
              icon="hash"
              title={c.name}
              subtitle={[t('memberCount', { n: c.members }), c.topic].filter(Boolean).join(' · ')}
              {...(c.purpose ? { preview: c.purpose } : {})}
              {...(c.joined ? { meta: t('joined') } : {})}
              actions={
                !c.joined && !c.archived ? (
                  <Button size="sm" onPress={() => void join.run({ id: c.id }).then(() => navigate(`/c/${c.id}`), (err: unknown) => notify({ message: errorText(err, t), tone: 'danger' }))}>
                    {t('join')}
                  </Button>
                ) : undefined
              }
              onPress={() => navigate(`/c/${c.id}`)}
            />
          ))}
        </List>
      ) : (
        <EmptyState icon="hash" title={t('noChannels')} description={t('noChannelsText')} />
      )}
    </Page>
  )
}

export function NewChannelPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const create = useAction<{ id: string }>(app, 'createChannel')
  const [form, setForm] = useState({ name: '', topic: '', public: true, members: [] as string[] })
  const submit = async () => {
    try {
      const c = await create.run({ name: form.name, topic: form.topic, public: form.public, members: form.members })
      if (c) navigate(`/c/${c.id}`, { replace: true })
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  return (
    <Page title={t('newChannel')} icon="add">
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} prefix="#" size="lg" autoFocus required placeholder={t('namePlaceholder')} value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
        <TextField label={t('topic')} value={form.topic} onChange={(v) => setForm({ ...form, topic: v })} />
        <Switch label={t('isPublic')} checked={form.public} onChange={(v) => setForm({ ...form, public: v })} />
        <PeopleField label={t('addPeople')} value={form.members} onChange={(v) => setForm({ ...form, members: v })} />
        <Stack direction="horizontal" justify="end" gap="sm">
          <Button onPress={() => navigate('/')}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={create.loading} disabled={!form.name.trim()}>
            {t('create')}
          </Button>
        </Stack>
      </Form>
    </Page>
  )
}

/** Opens the direct message with the people in the path (`/dm/` and the person ids, comma separated), or lets the person pick them. */
export function DirectPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const open = useAction<{ id: string }>(app, 'openDirect')
  const [people, setPeople] = useState<string[]>([])
  const given = useMemo(() => (params.people ?? '').split(',').filter(Boolean), [params.people])
  const go = async (ids: string[]) => {
    try {
      const d = await open.run({ people: ids })
      if (d) navigate(`/c/${d.id}`, { replace: true })
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  useEffect(() => {
    if (given.length) void go(given)
    // Opening is a one-off per path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given])
  if (given.length) return <Page title={t('newDirect')} icon="message"><Progress label={t('loading')} /></Page>
  return (
    <Page title={t('newDirect')} icon="message">
      <Dialog
        open
        title={t('newDirect')}
        onClose={() => navigate('/')}
        actions={
          <>
            <Button onPress={() => navigate('/')}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!people.length} loading={open.loading} onPress={() => void go(people)}>{t('open')}</Button>
          </>
        }
      >
        <Form onSubmit={() => void go(people)}>
          <PeopleField label={t('people')} value={people} onChange={setPeople} />
        </Form>
      </Dialog>
    </Page>
  )
}

type SearchFilters = { from: string; in: string; mentionsMe: boolean; files: boolean; links: boolean; threads: boolean }
const NO_FILTERS: SearchFilters = { from: '', in: '', mentionsMe: false, files: false, links: false, threads: false }
type Hit = { m: MessageRecord; snippet: string }

export function SearchPage() {
  const { t } = useT()
  const { user } = useMe(app)
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS)
  const sidebar = useSidebar().data
  const title = useTitle()
  const rows = sidebar ? [...sidebar.starred, ...sidebar.channels, ...sidebar.direct] : []
  const where: Record<string, string | boolean> = {
    ...(filters.from ? { author: filters.from } : {}),
    ...(filters.in ? { channel: filters.in } : {}),
    ...(filters.mentionsMe && user ? { mentions: user.id } : {}),
    ...(filters.files ? { hasFiles: true } : {}),
    ...(filters.links ? { hasLink: true } : {}),
    ...(filters.threads ? { inThread: true } : {}),
  }
  const filtered = Object.keys(where).length > 0
  const words = query.trim()
  const set = (patch: Partial<SearchFilters>) => setFilters({ ...filters, ...patch })
  const on = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v === 'yes')
  const flag = (id: 'mentionsMe' | 'files' | 'links' | 'threads', label: string) => (
    <Filter id={id} label={label} value={filters[id] ? 'yes' : ''} options={[{ value: 'yes', label }]} onChange={(v) => set({ [id]: on(v) })} />
  )
  return (
    <Page title={t('search')} icon="search">
      <FilterBar search={query} onSearchChange={setQuery} searchPlaceholder={t('searchPlaceholder')} onClear={() => setFilters(NO_FILTERS)} collapseAfter={6}>
        <Filter id="from" kind="person" label={t('filterFrom')} value={filters.from} onChange={(v) => set({ from: typeof v === 'string' ? v : '' })} />
        <Filter
          id="in"
          label={t('filterIn')}
          searchable
          value={filters.in}
          options={rows.map((c) => ({ value: c.id, label: title(c, t), icon: c.kind === 'direct' ? 'user' : c.public ? 'hash' : 'lock' }))}
          onChange={(v) => set({ in: typeof v === 'string' ? v : '' })}
        />
        {flag('mentionsMe', t('filterMentionsMe'))}
        {flag('files', t('filterFiles'))}
        {flag('links', t('filterLinks'))}
        {flag('threads', t('filterThreads'))}
      </FilterBar>
      {words ? <WordHits query={query} where={filtered ? where : null} /> : filtered ? <LatestHits where={where} /> : null}
    </Page>
  )
}

function WordHits({ query, where }: { query: string; where: Record<string, string | boolean> | null }) {
  const { t } = useT()
  const search = useSearch(app, 'messages', { query, order: 'relevance', limit: 30, ...(where ? { where } : {}) })
  const hits = search.hits.map((h) => ({ m: h.record as unknown as MessageRecord, snippet: h.snippets[0] ? snippetMarkdown(h.snippets[0]) : '' }))
  return (
    <>
      {!search.loading && search.hits.length > 0 && <Text tone="muted">{t('hits', { n: search.total })}</Text>}
      <Hits loading={search.loading} hits={hits} />
      {search.hasMore && <Button onPress={search.loadMore}>{t('search')}</Button>}
    </>
  )
}

function LatestHits({ where }: { where: Record<string, string | boolean> }) {
  const latest = useCollection(app, 'messages', { where: { ...where, kind: 'message' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const hits = (latest.items as unknown as MessageRecord[]).map((m) => ({ m, snippet: plainText(m.text ?? '', 200) }))
  return <Hits loading={latest.loading} hits={hits} />
}

function Hits({ loading, hits }: { loading: boolean; hits: Hit[] }) {
  const { t } = useT()
  const navigate = useNavigate()
  const sidebar = useSidebar().data
  const title = useTitle()
  const byId = new Map(sidebar ? [...sidebar.starred, ...sidebar.channels, ...sidebar.direct].map((c) => [c.id, c]) : [])
  const shown = hits.filter(({ m }) => !m.echo && !m.deleted)
  if (loading && !shown.length) return <Progress label={t('loading')} />
  if (!shown.length) return <EmptyState icon="search" title={t('noHits')} description={t('noHitsText')} />
  return (
    <List>
      {shown.map(({ m, snippet }) => {
        const c = byId.get(m.channel)
        return (
          <ListItem
            key={m.id}
            {...(m.bot ? { icon: 'grid' } : { person: m.author })}
            title={c ? title(c, t, { hash: true }) : '…'}
            meta={new Date(m.createdAt).toLocaleDateString()}
            onPress={() => navigate(m.parent ? `/t/${m.parent}/m/${m.id}` : `/c/${m.channel}/m/${m.id}`)}
          >
            {snippet && <RichText value={snippet} />}
          </ListItem>
        )
      })}
    </List>
  )
}

export function SavedPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const { user } = useMe(app)
  const saved = useCollection(app, 'saved', { where: { person: user?.id ?? '' }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const ids = saved.items.map((s) => s.message as string | null).filter((x): x is string => Boolean(x))
  const sidebar = useSidebar().data
  const title = useTitle()
  const byId = new Map(sidebar ? [...sidebar.starred, ...sidebar.channels, ...sidebar.direct].map((c) => [c.id, c]) : [])
  const unsave = useAction(app, 'saveMessage')
  return (
    <Page title={t('saved')} icon="save">
      {saved.loading ? (
        <Progress label={t('loading')} />
      ) : !ids.length ? (
        <EmptyState icon="save" title={t('noSaved')} description={t('noSavedText')} />
      ) : (
        <List>
          {saved.items.map((s) => {
            const message = s.message as string | null
            const channel = s.channel as string | null
            if (!message || !channel) return null
            const c = byId.get(channel)
            return (
              <ListItem
                key={s.id}
                icon="save"
                title={c ? title(c, t, { hash: true }) : '…'}
                meta={new Date(s.createdAt).toLocaleDateString()}
                menu={[{ id: 'unsave', label: t('unsave'), icon: 'trash' }]}
                onMenuSelect={() => void unsave.run({ id: message, saved: false }).catch(() => undefined)}
                onPress={() => navigate(`/c/${channel}/m/${message}`)}
              />
            )
          })}
        </List>
      )}
    </Page>
  )
}

export function ActivityPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const client = useClient(app)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const activity = useActivity({ unread: unreadOnly, limit: 100 })
  const open = (n: AppNotification) => {
    if (!n.readAt) void client.notifications.read({ ids: [n.id] }).then(activity.refresh, () => undefined)
    navigate(n.path)
  }
  return (
    <Page
      title={t('activity')}
      icon="bell"
      actions={
        activity.unread ? (
          <Button icon="check" onPress={() => void client.notifications.read({ all: true }).then(activity.refresh, () => undefined)}>
            {t('markAllRead')}
          </Button>
        ) : undefined
      }
    >
      <FilterBar>
        <Switch label={t('unreadOnly')} checked={unreadOnly} onChange={setUnreadOnly} />
      </FilterBar>
      {activity.loading ? (
        <Progress label={t('loading')} />
      ) : !activity.items.length ? (
        <EmptyState icon="bell" title={t('noActivity')} description={t('noActivityText')} />
      ) : (
        <List>
          {activity.items.map((n) => (
            <ListItem
              key={n.id}
              {...(n.sender ? { person: n.sender } : { icon: 'bell' })}
              title={n.title}
              {...(n.body ? { preview: n.body } : {})}
              meta={new Date(n.createdAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
              unread={!n.readAt}
              onPress={() => open(n)}
            />
          ))}
        </List>
      )}
    </Page>
  )
}
