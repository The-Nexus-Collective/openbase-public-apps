import { useEffect, useMemo, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction, useSearch } from '@openbase/app-sdk/react'
import { snippetMarkdown } from '@openbase/app-sdk'
import { Button, Dialog, EmptyState, FilterBar, Form, List, ListItem, notify, Page, PeopleField, Progress, RichText, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { BrowseRow, MessageRecord } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText, useSidebar, useTitle } from '../teams'

export function HomePage() {
  const { t } = useT()
  const navigate = useNavigate()
  const sidebar = useSidebar().data
  const title = useTitle()
  const recent = sidebar ? [...sidebar.starred, ...sidebar.channels, ...sidebar.direct].sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')).slice(0, 12) : []
  return (
    <Page title={t('appName')} icon="message">
      {!sidebar ? (
        <Progress label={t('loading')} />
      ) : recent.length ? (
        <List>
          {recent.map((c) => (
            <ListItem
              key={c.id}
              title={title(c, t)}
              {...(c.topic ? { subtitle: c.topic } : {})}
              {...(c.kind === 'direct' ? (c.people.length === 1 ? { person: c.people[0] } : { people: c.people }) : { icon: c.public ? 'hash' : 'lock' })}
              {...(c.mentions || (c.kind === 'direct' && c.unread) ? { badge: c.kind === 'direct' ? c.unread : c.mentions } : {})}
              unread={c.unread > 0}
              quiet={c.muted}
              onPress={() => navigate(`/c/${c.id}`)}
            />
          ))}
        </List>
      ) : (
        <EmptyState icon="message" title={t('welcome')} description={t('welcomeText')}>
          <Stack direction="horizontal" justify="center" gap="sm">
            <Button variant="primary" icon="add" onPress={() => navigate('/new')}>{t('newChannel')}</Button>
            <Button icon="search" onPress={() => navigate('/browse')}>{t('browse')}</Button>
          </Stack>
        </EmptyState>
      )}
    </Page>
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
            <Button variant="primary" type="submit" disabled={!people.length} loading={open.loading}>{t('open')}</Button>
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

export function SearchPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const sidebar = useSidebar().data
  const title = useTitle()
  const byId = new Map(sidebar ? [...sidebar.starred, ...sidebar.channels, ...sidebar.direct].map((c) => [c.id, c]) : [])
  const search = useSearch(app, 'messages', query.trim() ? { query, order: 'relevance', limit: 30 } : null)
  return (
    <Page title={t('search')} icon="search">
      <FilterBar search={query} onSearchChange={setQuery} searchPlaceholder={t('searchPlaceholder')} />
      {query.trim() && search.loading ? (
        <Progress label={t('loading')} />
      ) : query.trim() && !search.hits.length ? (
        <EmptyState icon="search" title={t('noHits')} description={t('noHitsText')} />
      ) : (
        <>
          {query.trim() && <Text tone="muted">{t('hits', { n: search.total })}</Text>}
          <List>
            {search.hits.map((h) => {
              const m = h.record as unknown as MessageRecord
              const c = byId.get(m.channel)
              return (
                <ListItem
                  key={m.id}
                  person={m.author}
                  title={c ? title(c, t) : '…'}
                  meta={new Date(m.createdAt).toLocaleDateString()}
                  onPress={() => navigate(m.parent ? `/t/${m.parent}/m/${m.id}` : `/c/${m.channel}/m/${m.id}`)}
                >
                  {h.snippets[0] && <RichText value={snippetMarkdown(h.snippets[0])} />}
                </ListItem>
              )
            })}
          </List>
          {search.hasMore && <Button onPress={search.loadMore}>{t('search')}</Button>}
        </>
      )}
    </Page>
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
                title={c ? title(c, t) : '…'}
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
