import { useState } from 'react'
import { useCollection, useMe, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, FilterBar, Form, Grid, Heading, Icon, Link, List, ListItem, Menu, Page, RichText, RichTextField, Section, Sortable, SortableItem, Stack, Switch, Text, TextField, useNavigate, type IconName, type ListItemProperty } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { taskKey, type KeyedTask, type Member, type QuickLink, type Recent as Visit, type Space, type Sticky, type Task } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, CATEGORY_KEYS, CATEGORY_STATES, priorityLevels, useLastView } from '../project'

const RECENT = 8
const WIDGET_STICKIES = 6
const WEB = /^https?:\/\/\S+$/i
const WIDGETS = ['links', 'recents', 'stickies'] as const
type Widget = (typeof WIDGETS)[number]
type HomePrefs = { widgets?: Array<{ id: Widget; on: boolean }>; quickstart?: boolean }
type RecentFilter = 'all' | 'task' | 'space'

const WIDGET_KEYS: Record<Widget, Key> = { links: 'quickLinks', recents: 'recents', stickies: 'stickies' }
const RECENT_KEYS: Record<RecentFilter, Key> = { all: 'all', task: 'spaceTasks', space: 'spaces' }

function greeting(hour: number): Key {
  return hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening'
}

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//i, '').split('/')[0] ?? url
}

function QuickLinks({ me }: { me: string }) {
  const { t } = useT()
  const links = useCollection(app, 'quickLinks', { where: { person: me }, orderBy: { field: 'title', direction: 'asc' }, limit: 50 })
  const [draft, setDraft] = useState<{ id: string | null; title: string; url: string } | null>(null)
  const items = links.items as unknown as QuickLink[]
  const valid = !!draft && WEB.test(draft.url.trim())
  const save = () => {
    if (!valid) return
    const data = { title: draft.title.trim() || hostOf(draft.url.trim()), url: draft.url.trim() }
    void attempt(draft.id ? links.update(draft.id, data) : links.insert({ person: me, ...data }), t).then((ok) => ok && setDraft(null))
  }
  const select = (l: QuickLink, id: string) => {
    if (id === 'edit') setDraft({ id: l.id, title: l.title, url: l.url })
    else if (id === 'remove') void attempt(links.remove(l.id), t)
  }
  return (
    <Section title={t('quickLinks')} actions={<Button size="sm" variant="ghost" icon="add" onPress={() => setDraft({ id: null, title: '', url: '' })}>{t('addLink')}</Button>}>
      {items.length ? (
        <Stack direction="horizontal" gap="sm" wrap>
          {items.map((l) => (
            <Card key={l.id} padding="sm">
              <Stack direction="horizontal" gap="sm">
                <Icon name="link" tone="muted" size="sm" />
                <Link href={l.url}>{l.title}</Link>
                <Menu
                  size="sm"
                  icon="more"
                  variant="ghost"
                  tooltip={l.title}
                  items={[
                    { id: 'edit', label: t('edit'), icon: 'edit' },
                    { id: 'copy', label: t('copyLink'), icon: 'copy', copy: l.url },
                    { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                  ]}
                  onSelect={(id) => select(l, id)}
                />
              </Stack>
            </Card>
          ))}
        </Stack>
      ) : links.loading ? null : (
        <Text tone="muted">{t('noQuickLinks')}</Text>
      )}
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('edit') : t('addLink')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!valid} onPress={save}>
              {draft?.id ? t('save') : t('add')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('linkUrl')} value={draft?.url ?? ''} onChange={(url) => draft && setDraft({ ...draft, url })} placeholder="https://" autoFocus required />
          <TextField label={t('linkTitle')} value={draft?.title ?? ''} onChange={(title) => draft && setDraft({ ...draft, title })} description={t('linkTitleHelp')} />
        </Form>
      </Dialog>
    </Section>
  )
}

function Recent({ me }: { me: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<RecentFilter>('all')
  const levels = priorityLevels(t)
  const spaces = new Map((useCollection(app, 'spaces', { limit: 500 }).items as unknown as Space[]).map((s) => [s.id, s]))
  const visits = useCollection(app, 'recents', { where: { person: me, ...(filter === 'all' ? {} : { kind: filter }) }, orderBy: { field: 'at', direction: 'desc' }, limit: RECENT * 2 })
  const items = visits.items as unknown as Visit[]
  const taskIds = items.filter((r) => r.kind === 'task').map((r) => r.target)
  const spaceIds = items.filter((r) => r.kind === 'space').map((r) => r.target)
  const opened = new Map((useCollection(app, 'tasks', taskIds.length ? { where: { id: { in: taskIds } }, limit: taskIds.length } : { where: { id: '' }, limit: 1 }).items as unknown as Task[]).map((x) => [x.id, x]))
  const members = useCollection(app, 'members', spaceIds.length ? { where: { space: { in: spaceIds } }, limit: 500 } : { where: { space: '' }, limit: 1 }).items as unknown as Member[]
  const updated = useReadAction<{ tasks: KeyedTask[] }>(app, 'findTasks', !visits.loading && !items.length && filter !== 'space' ? { mine: 'subscribed', group: 'all', orderBy: 'updatedAt', limit: RECENT } : null, { collections: ['tasks'] })
  const chips = (task: Task, at: string): ListItemProperty[] => [
    { type: 'state', name: t('stage'), state: { group: CATEGORY_STATES[task.state], label: t(CATEGORY_KEYS[task.state]) } },
    ...(task.priority > 0 ? [{ type: 'level' as const, name: t('priority'), level: levels[String(task.priority)]! }] : []),
    ...(task.assignees?.length ? [{ type: 'people' as const, name: t('assignees'), people: task.assignees }] : []),
    { type: 'date', name: t('openedAt'), date: at.slice(0, 10) },
  ]
  const shown = items
    .map((r) => {
      if (r.kind === 'space') {
        const space = spaces.get(r.target)
        const people = space ? [...new Set([...space.owners, ...members.filter((m) => m.space === space.id).map((m) => m.person)])] : []
        return space ? { id: r.id, icon: (space.icon ?? 'folder') as IconName, title: space.name, caption: space.key, properties: [{ type: 'people' as const, name: t('people'), people }], path: `/spaces/${space.id}` } : null
      }
      const task = opened.get(r.target)
      const space = task ? spaces.get(task.space) : undefined
      return task ? { id: r.id, icon: 'check' as IconName, title: task.title, caption: space ? taskKey(space.key, task.number) : undefined, properties: chips(task, r.at), path: `/tasks/${task.id}` } : null
    })
    .filter((x) => x !== null)
    .slice(0, RECENT)
  const picker = (
    <Menu
      size="sm"
      variant="ghost"
      icon="filter"
      label={t(RECENT_KEYS[filter])}
      items={(['all', 'task', 'space'] as const).map((f) => ({ id: f, label: t(RECENT_KEYS[f]), checked: f === filter }))}
      onSelect={(f) => setFilter(f as RecentFilter)}
    />
  )
  if (visits.loading) return null
  if (!shown.length) {
    if (filter === 'all' && !updated.data) return null
    return (
      <Section title={filter === 'all' ? t('recentWork') : t('recents')} actions={picker}>
        {filter === 'all' && updated.data?.tasks.length ? (
          <List>
            {updated.data.tasks.map(({ task, key }) => (
              <ListItem key={task.id} caption={key} title={task.title} properties={spaces.get(task.space) ? [{ type: 'text', name: t('space'), icon: 'folder', label: spaces.get(task.space)!.name }] : []} onPress={() => navigate(`/tasks/${task.id}`)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t('noRecentWork')}</Text>
        )}
      </Section>
    )
  }
  return (
    <Section title={t('recents')} actions={picker}>
      <List>
        {shown.map((r) => (
          <ListItem key={r.id} icon={r.icon} caption={r.caption} title={r.title} properties={r.properties} onPress={() => navigate(r.path)} />
        ))}
      </List>
    </Section>
  )
}

function useStickies(me: string, limit: number) {
  const notes = useCollection(app, 'stickies', { where: { person: me }, orderBy: { field: 'updatedAt', direction: 'desc' }, limit })
  return { notes, items: notes.items as unknown as Sticky[] }
}

function StickyGrid({ me, search, limit }: { me: string; search: string; limit: number }) {
  const { t } = useT()
  const { notes, items } = useStickies(me, limit)
  const [editing, setEditing] = useState<{ id: string | null; text: string } | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const query = search.trim().toLowerCase()
  const shown = items.filter((n) => !query || (n.text ?? '').toLowerCase().includes(query))
  const close = () => {
    const e = editing
    setEditing(null)
    if (!e || !e.text.trim()) return
    void attempt(e.id ? notes.update(e.id, { text: e.text }) : notes.insert({ person: me, text: e.text }), t)
  }
  return (
    <>
      {shown.length ? (
        <Grid columns={3} phoneColumns={2}>
          {shown.map((n) => (
            <Card key={n.id} padding="md" label={t('editSticky')} onPress={() => setEditing({ id: n.id, text: n.text ?? '' })}>
              <RichText value={n.text ?? ''} size="sm" />
            </Card>
          ))}
        </Grid>
      ) : notes.loading ? null : items.length ? (
        <EmptyState icon="search" title={t('nothingFound')} />
      ) : (
        <EmptyState icon="edit" title={t('noStickies')} description={t('noStickiesText')} />
      )}
      <Button size="sm" variant="ghost" icon="add" onPress={() => setEditing({ id: null, text: '' })}>
        {t('addSticky')}
      </Button>
      <Dialog
        open={editing !== null}
        title={t(editing?.id ? 'editSticky' : 'addSticky')}
        onClose={close}
        actions={
          <>
            {editing?.id ? (
              <Button variant="danger" onPress={() => setDeleting(editing.id)}>
                {t('delete')}
              </Button>
            ) : null}
            <Button variant="primary" onPress={close}>
              {t('done')}
            </Button>
          </>
        }
      >
        <RichTextField label={t('stickies')} value={editing?.text ?? ''} placeholder={t('stickyPlaceholder')} onChange={(text) => editing && setEditing({ ...editing, text })} autoFocus />
      </Dialog>
      <Dialog
        open={deleting !== null}
        title={t('deleteSticky')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button onPress={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button
              variant="danger"
              onPress={() => {
                const id = deleting
                setDeleting(null)
                setEditing(null)
                if (id) void attempt(notes.remove(id), t)
              }}
            >
              {t('delete')}
            </Button>
          </>
        }
      >
        <Text>{t('deleteStickyText')}</Text>
      </Dialog>
    </>
  )
}

function Stickies({ me }: { me: string }) {
  const { t } = useT()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  return (
    <Section title={t('stickies')} actions={<Button size="sm" variant="ghost" icon="arrow-right" onPress={() => navigate('/stickies')}>{t('showAll')}</Button>}>
      <FilterBar search={search} searchPlaceholder={t('searchStickies')} onSearchChange={setSearch} />
      <StickyGrid me={me} search={search} limit={search.trim() ? 60 : WIDGET_STICKIES} />
    </Section>
  )
}

export function StickiesPage() {
  const { t } = useT()
  const me = useMe(app).user?.id
  const [search, setSearch] = useState('')
  return (
    <Page title={t('stickies')} width="full" bar icon="edit" breadcrumbs={[{ label: t('home'), path: '/' }]}>
      <FilterBar search={search} searchPlaceholder={t('searchStickies')} onSearchChange={setSearch} />
      {me ? <StickyGrid me={me} search={search} limit={200} /> : null}
    </Page>
  )
}

function Quickstart({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  return (
    <Section title={t('quickstart')} description={t('quickstartText')} actions={<Button size="sm" variant="ghost" onPress={onDismiss}>{t('notRightNow')}</Button>}>
      <Card padding="md">
        <Stack direction="horizontal" gap="md" align="center" justify="between" wrap>
          <Stack gap="xs">
            <Text weight="semibold">{t('quickstartSpace')}</Text>
            <Text tone="muted" size="sm">{t('noSpacesText')}</Text>
          </Stack>
          <Button variant="primary" icon="add" onPress={() => navigate('/new-space')}>
            {t('newSpace')}
          </Button>
        </Stack>
      </Card>
    </Section>
  )
}

function widgetsOf(prefs: HomePrefs | null): Array<{ id: Widget; on: boolean }> {
  const saved = (prefs?.widgets ?? []).filter((w) => WIDGETS.includes(w.id))
  return [...saved, ...WIDGETS.filter((id) => !saved.some((w) => w.id === id)).map((id) => ({ id, on: true }))]
}

function ManageWidgets({ open, widgets, onChange, onClose }: { open: boolean; widgets: Array<{ id: Widget; on: boolean }>; onChange: (w: Array<{ id: Widget; on: boolean }>) => void; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog open={open} title={t('manageWidgets')} onClose={onClose} actions={<Button variant="primary" onPress={onClose}>{t('done')}</Button>}>
      <Sortable label={t('manageWidgets')} onReorder={({ order }) => onChange(order.map((id) => widgets.find((w) => w.id === id)!))}>
        {widgets.map((w) => (
          <SortableItem key={w.id} id={w.id}>
            <Switch label={t(WIDGET_KEYS[w.id])} checked={w.on} onChange={(on) => onChange(widgets.map((x) => (x.id === w.id ? { ...x, on } : x)))} />
          </SortableItem>
        ))}
      </Sortable>
    </Dialog>
  )
}

export function HomePage() {
  const { t, locale } = useT()
  const me = useMe(app).user?.id
  const name = usePeople(app, { ids: me ? [me] : [] }).name(me ?? '')
  const prefs = useLastView<HomePrefs>('home')
  const spaces = useCollection(app, 'spaces', { limit: 1 })
  const [managing, setManaging] = useState(false)
  const widgets = widgetsOf(prefs.saved)
  const now = new Date()
  const first = name.split(' ')[0]
  const quickstart = prefs.ready && !prefs.saved?.quickstart && !spaces.loading && !spaces.items.length
  const save = (patch: HomePrefs) => prefs.save({ ...(prefs.saved ?? {}), ...patch })
  return (
    <Page title={t('home')} width="full" bar icon="home" actions={<Button size="sm" variant="ghost" icon="sliders" onPress={() => setManaging(true)}>{t('manageWidgets')}</Button>}>
      {me ? (
        <Stack gap="lg">
          <Stack gap="xs" align="center">
            <Heading>{first ? `${t(greeting(now.getHours()))}, ${first}` : t(greeting(now.getHours()))}</Heading>
            <Text tone="muted">{now.toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</Text>
          </Stack>
          {quickstart ? <Quickstart onDismiss={() => save({ quickstart: true })} /> : null}
          {widgets.some((w) => w.on) ? widgets.filter((w) => w.on).map((w) => (w.id === 'links' ? <QuickLinks key={w.id} me={me} /> : w.id === 'recents' ? <Recent key={w.id} me={me} /> : <Stickies key={w.id} me={me} />)) : <EmptyState icon="sliders" title={t('noWidgets')} description={t('noWidgetsText')} />}
        </Stack>
      ) : null}
      <ManageWidgets open={managing} widgets={widgets} onChange={(next) => save({ widgets: next })} onClose={() => setManaging(false)} />
    </Page>
  )
}
