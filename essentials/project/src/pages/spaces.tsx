import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Avatar, Badge, Button, Card, Dialog, EmptyState, Filter, FilterBar, Form, Grid, Icon, Link, List, ListItem, Menu, notify, Page, PeopleField, Section, Select, Stack, Switch, Text, TextField, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { placeOrder, SPACE_COLORS, SPACE_ICONS, type Member, type PrivateSpace, type Space } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt, errorText, useLastView } from '../project'
import { Features } from './settings'

function keyFrom(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z ]/g, '').split(' ').filter(Boolean)
  return (words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '')).slice(0, 4)
}

const FACES = 4

const ORDERS = ['manual', 'name', 'created', 'members'] as const
type Order = (typeof ORDERS)[number]
const ORDER_KEYS: Record<Order, Key> = { manual: 'orderManual', name: 'name', created: 'createdDate', members: 'memberCount' }
type Display = { by: Order; desc: boolean; mine: string; access: string[]; lead: string[]; members: string[]; created: { from?: string; to?: string } }
const DISPLAY: Display = { by: 'created', desc: false, mine: '', access: [], lead: [], members: [], created: {} }

function SpaceCard({ space, people, starred, joined, admin, onStar, onJoin, onMenu }: { space: Space; people: string[]; starred: boolean; joined: boolean; admin: boolean; onStar: () => void; onJoin: () => void; onMenu: (entry: string) => void }) {
  const { t } = useT()
  const menu: MenuEntry[] = space.archived
    ? admin
      ? [
          { id: 'restore', label: t('restore'), icon: 'restore' },
          { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
        ]
      : []
    : [
        ...(joined ? [{ id: 'settings', label: t('settings'), icon: 'settings' }] : []),
        ...(!joined && space.open ? [{ id: 'join', label: t('joinSpace'), icon: 'add' }, { id: 'newtab', label: t('openInNewTab'), icon: 'external', openInNewTab: `/spaces/${space.id}` }] : []),
        { id: 'link', label: t('copyLink'), icon: 'link', share: { path: `/spaces/${space.id}`, title: space.name } },
      ]
  return (
    <Card label={space.name} menu={menu} onMenuSelect={onMenu}>
      <Stack gap="sm">
        <Stack direction="horizontal" gap="sm" align="center">
          <Icon name={space.icon ?? 'folder'} tone="muted" />
          {space.archived ? (
            <Text weight="semibold" truncate>
              {space.name}
            </Text>
          ) : (
            <Link to={`/spaces/${space.id}`}>{space.name}</Link>
          )}
          <Badge>{space.key}</Badge>
          {space.open ? null : <Icon name="lock" tone="muted" size="sm" />}
          {joined && !space.archived ? <Button size="sm" variant="ghost" icon={starred ? 'star-filled' : 'star'} label={t(starred ? 'unstarSpace' : 'starSpace')} onPress={onStar} /> : null}
        </Stack>
        <Text tone="muted" size="sm" truncate>
          {space.description || t('noDescription')}
        </Text>
        <Stack direction="horizontal" gap="xs" align="center">
          {space.lead ? <Avatar person={space.lead} size="sm" /> : null}
          <Text tone="muted" size="xs">
            {space.lead ? t('spaceLead') : t('noLead')}
          </Text>
        </Stack>
        <Stack direction="horizontal" gap="xs" align="center">
          {space.archived ? <Badge tone="neutral">{t('archivedMark')}</Badge> : joined ? <Badge tone="success">{t('joinedMark')}</Badge> : space.open ? <Button size="sm" onPress={onJoin}>{t('joinSpace')}</Button> : null}
          {people.slice(0, FACES).map((p) => (
            <Avatar key={p} person={p} size="sm" />
          ))}
          {people.length > FACES ? (
            <Text tone="muted" size="xs">
              +{people.length - FACES}
            </Text>
          ) : null}
        </Stack>
      </Stack>
    </Card>
  )
}

function PrivateSpaces() {
  const { t } = useT()
  const me = useMe(app)
  const navigate = useNavigate()
  const hidden = useReadAction<{ spaces: PrivateSpace[] }>(app, 'privateSpaces', me.access?.isAdmin ? {} : null, { collections: ['members', 'spaces'] })
  const join = useAction(app, 'setMember')
  const spaces = hidden.data?.spaces ?? []
  if (!spaces.length || !me.user) return null
  const user = me.user.id
  return (
    <Section title={t('privateWithoutYou')} description={t('privateWithoutYouText')}>
      <List>
        {spaces.map((s) => (
          <ListItem
            key={s.space}
            title={t('members', { n: s.members.length })}
            people={s.members.map((m) => m.person)}
            actions={
              <Button size="sm" onPress={() => void attempt(join.run({ space: s.space, person: user, role: 'admin' }), t).then((ok) => ok && navigate(`/spaces/${s.space}`))}>
                {t('join')}
              </Button>
            }
          />
        ))}
      </List>
    </Section>
  )
}

export function NewSpacePage() {
  return <SpacesPage creatingAtStart />
}

export function ArchivedSpacesPage() {
  return <SpacesPage archived />
}

export function SpacesPage({ creatingAtStart, archived }: { params?: Record<string, string>; creatingAtStart?: boolean; archived?: boolean }) {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app)
  const user = me.user?.id
  const workspaceAdmin = me.access?.isAdmin === true
  const [show, setShow] = useState<'all' | 'favorites'>('all')
  const [search, setSearch] = useState('')
  const last = useLastView<Display>('spaces')
  const [local, setLocal] = useState<Display | null>(null)
  const d: Display = local ?? { ...DISPLAY, ...(last.saved ?? {}) }
  const setDisplay = (patch: Partial<Display>) => {
    const next = { ...d, ...patch }
    setLocal(next)
    last.save(next)
  }
  const spaces = useCollection(app, 'spaces', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const create = useAction<{ id: string }>(app, 'createSpace')
  const favorite = useAction(app, 'favoriteSpace')
  const join = useAction(app, 'joinSpace')
  const restore = useAction(app, 'archiveSpace')
  const remove = useAction(app, 'deleteSpace')
  const [creating, setCreating] = useState(!!creatingAtStart)
  const close = () => (creatingAtStart ? navigate('/spaces') : setCreating(false))
  const [name, setName] = useState('')
  const [key, setKey] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [secret, setSecret] = useState(false)
  const [icon, setIcon] = useState('')
  const [color, setColor] = useState('')
  const [lead, setLead] = useState('')
  const [made, setMade] = useState<{ id: string; name: string } | null>(null)
  const [problem, setProblem] = useState('')
  const [deleting, setDeleting] = useState<Space | null>(null)
  const [confirm, setConfirm] = useState('')
  const all = (spaces.items as unknown as Space[]).filter((s) => !!s.archived === !!archived)
  const memberships = useCollection(app, 'members', { limit: 2000 }).items as unknown as Member[]
  const mine = new Map(memberships.filter((m) => m.person === user).map((m) => [m.space, m]))
  const starred = (s: Space) => !!user && !!s.favorites?.includes(user)
  const peopleOf = (s: Space) => [...new Set([...s.owners, ...memberships.filter((m) => m.space === s.id).map((m) => m.person)])]
  const adminOf = (s: Space) => !!user && (s.owners.includes(user) || mine.get(s.id)?.role === 'admin')
  const query = search.trim().toLowerCase()
  const from = d.created.from ?? ''
  const to = d.created.to ?? ''
  const filtered = !!(d.mine || d.access.length || d.lead.length || d.members.length || from || to)
  const items = all
    .filter((s) => show === 'all' || starred(s))
    .filter((s) => !query || `${s.name} ${s.key}`.toLowerCase().includes(query))
    .filter((s) => !d.mine || mine.has(s.id))
    .filter((s) => !d.access.length || d.access.includes(s.open ? 'public' : 'private'))
    .filter((s) => !d.lead.length || (!!s.lead && d.lead.includes(s.lead)))
    .filter((s) => !d.members.length || peopleOf(s).some((p) => d.members.includes(p)))
    .filter((s) => (!from || (s.createdAt ?? '').slice(0, 10) >= from) && (!to || (s.createdAt ?? '').slice(0, 10) <= to))
  const sortKey = (s: Space): string | number => (d.by === 'name' ? s.name.toLowerCase() : d.by === 'created' ? (s.createdAt ?? '') : peopleOf(s).length)
  const sorted =
    d.by === 'manual'
      ? items.map((s) => ({ s, rank: mine.get(s.id)?.rank, name: s.name })).sort(placeOrder).map((x) => x.s)
      : [...items].sort((a, b) => {
          const x = sortKey(a)
          const y = sortKey(b)
          const order = x < y ? -1 : x > y ? 1 : 0
          return d.desc ? -order : order
        })
  const orderMenu: MenuEntry[] = [
    ...ORDERS.map((o) => ({ id: o, label: t(ORDER_KEYS[o]), checked: d.by === o })),
    { type: 'separator' },
    { id: 'asc', label: t('ascending'), checked: !d.desc, disabled: d.by === 'manual' },
    { id: 'desc', label: t('descending'), checked: d.desc, disabled: d.by === 'manual' },
  ]
  const reset = () => {
    setCreating(false)
    setName('')
    setKey(null)
    setDescription('')
    setSecret(false)
    setIcon('')
    setColor('')
    setLead('')
    setProblem('')
  }
  const submit = () => {
    const title = name.trim()
    return create.run({ name, key: key ?? keyFrom(name), description: description || undefined, private: secret, ...(icon ? { icon } : {}), ...(color ? { color } : {}), ...(lead ? { lead } : {}) }).then(
      (out) => {
        reset()
        if (out) setMade({ id: out.id, name: title })
      },
      (err: unknown) => setProblem(errorText(err, t)),
    )
  }
  const onMenu = (s: Space, entry: string) => {
    if (entry === 'settings') navigate(`/spaces/${s.id}/settings`)
    else if (entry === 'join') void attempt(join.run({ id: s.id }), t)
    else if (entry === 'restore') void attempt(restore.run({ id: s.id, archived: false }), t)
    else if (entry === 'delete') {
      setConfirm('')
      setDeleting(s)
    }
  }
  const drop = () => {
    const s = deleting
    if (!s) return
    void attempt(remove.run({ id: s.id }), t).then((ok) => {
      if (!ok) return
      setDeleting(null)
      void notify({ message: t('spaceDeleted', { name: s.name }), tone: 'success' })
    })
  }
  return (
    <Page
      title={archived ? t('archivedSpaces') : t('spaces')}
      width="full"
      bar
      icon={archived ? 'archive' : 'folder'}
      count={all.length}
      breadcrumbs={archived ? [{ label: t('spaces'), path: '/spaces' }] : undefined}
      onRefresh={spaces.refresh}
      views={archived ? undefined : [{ value: 'all', label: t('all') }, { value: 'favorites', label: t('favorites') }]}
      view={show}
      onViewChange={(v) => setShow(v as 'all' | 'favorites')}
      actions={
        <>
          <Menu size="sm" variant="ghost" icon="sort" label={t(ORDER_KEYS[d.by])} items={orderMenu} onSelect={(o) => setDisplay(o === 'asc' || o === 'desc' ? { desc: o === 'desc' } : { by: o as Order })} />
          {workspaceAdmin && !archived ? <Button size="sm" variant="ghost" icon="upload" onPress={() => navigate('/import')}>{t('jiraImport')}</Button> : null}
          {archived ? null : <Button size="sm" variant="ghost" icon="archive" onPress={() => navigate('/archives')}>{t('archivedSpaces')}</Button>}
          {archived ? null : <Button size="sm" variant="primary" icon="add" onPress={() => setCreating(true)}>{t('newSpace')}</Button>}
        </>
      }
    >
      <FilterBar search={search} searchPlaceholder={t('searchSpaces')} onSearchChange={setSearch} onClear={() => setDisplay({ mine: '', access: [], lead: [], members: [], created: {} })}>
        <Filter id="mine" label={t('mySpaces')} value={d.mine} options={[{ value: 'joined', label: t('joinedMark') }]} onChange={(v) => setDisplay({ mine: String(v ?? '') })} />
        <Filter id="access" label={t('spaceAccess')} multiple value={d.access} options={[{ value: 'private', label: t('privateMark'), icon: 'lock' }, { value: 'public', label: t('publicSpace'), icon: 'globe' }]} onChange={(v) => setDisplay({ access: Array.isArray(v) ? v : [] })} />
        <Filter id="lead" label={t('spaceLead')} kind="person" multiple searchable value={d.lead} onChange={(v) => setDisplay({ lead: Array.isArray(v) ? v : [] })} />
        <Filter id="members" label={t('spaceMembers')} kind="person" multiple searchable value={d.members} onChange={(v) => setDisplay({ members: Array.isArray(v) ? v : [] })} />
        <Filter id="created" label={t('createdDate')} kind="date-range" value={d.created} onChange={(v) => setDisplay({ created: v && typeof v === 'object' && !Array.isArray(v) ? v : {} })} />
      </FilterBar>
      {filtered || query ? (
        <Text tone="muted" size="sm">
          {t('filteredOf', { n: sorted.length, total: all.length })}
        </Text>
      ) : null}
      {!spaces.loading && !all.length ? (
        archived ? (
          <EmptyState icon="archive" title={t('noArchivedSpaces')} description={t('noArchivedSpacesText')} />
        ) : (
          <Stack gap="sm" align="center">
            <EmptyState icon="folder" title={t('noSpaces')} description={t('noSpacesText')} />
            <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
              {t('startFirstSpace')}
            </Button>
          </Stack>
        )
      ) : null}
      {all.length && !sorted.length ? <EmptyState icon={show === 'favorites' ? 'star' : 'search'} title={t(show === 'favorites' && !query && !filtered ? 'noFavoriteSpaces' : 'nothingFound')} description={show === 'favorites' && !query && !filtered ? t('noFavoriteSpacesText') : undefined} /> : null}
      <Grid columns={3} gap="md">
        {sorted.map((s) => (
          <SpaceCard
            key={s.id}
            space={s}
            people={peopleOf(s)}
            starred={starred(s)}
            joined={mine.has(s.id)}
            admin={adminOf(s)}
            onStar={() => void attempt(favorite.run({ id: s.id, on: !starred(s) }), t)}
            onJoin={() => void attempt(join.run({ id: s.id }), t)}
            onMenu={(entry) => onMenu(s, entry)}
          />
        ))}
      </Grid>
      {archived ? null : <PrivateSpaces />}
      <Dialog
        open={creating}
        title={t('newSpace')}
        onClose={close}
        dismissible={false}
        actions={
          <>
            <Button onPress={close}>{t('cancel')}</Button>
            <Button variant="primary" loading={create.loading} disabled={!name.trim()} onPress={() => void submit()}>
              {t('create')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void submit()}>
          <Stack direction="horizontal" gap="sm" wrap>
            <Select label={t('spaceIcon')} value={icon || 'folder'} options={SPACE_ICONS.map((i) => ({ value: i, label: i, icon: i }))} onChange={setIcon} />
            <Select label={t('spaceColor')} value={color || 'blue'} options={SPACE_COLORS.map((c) => ({ value: c, label: c }))} onChange={setColor} />
          </Stack>
          <TextField label={t('name')} value={name} onChange={setName} autoFocus required />
          <TextField label={t('key')} value={key ?? keyFrom(name)} onChange={(v) => setKey(v.toUpperCase())} description={t('keyHelp')} error={problem || undefined} required />
          <TextField label={t('description')} value={description} onChange={setDescription} multiline />
          <Switch label={t('privateSpace')} description={t('privateHelp')} checked={secret} onChange={setSecret} />
          <PeopleField label={t('spaceLead')} value={lead ? [lead] : []} onChange={(ids: string[]) => setLead(ids[ids.length - 1] ?? '')} />
        </Form>
      </Dialog>
      <Dialog
        open={made !== null}
        title={t('features')}
        description={made ? t('spaceCreated', { name: made.name }) : undefined}
        onClose={() => (creatingAtStart ? navigate('/spaces') : setMade(null))}
        actions={
          <>
            <Button onPress={() => (creatingAtStart ? navigate('/spaces') : setMade(null))}>{t('close')}</Button>
            <Button variant="primary" onPress={() => made && navigate(`/spaces/${made.id}`)}>
              {t('openSpace')}
            </Button>
          </>
        }
      >
        {all.find((s) => s.id === made?.id) ? <Features space={all.find((s) => s.id === made?.id)!} /> : null}
      </Dialog>
      <Dialog
        open={deleting !== null}
        title={t('deleteSpaceQuestion', { name: deleting?.name ?? '' })}
        description={t('deleteSpaceText')}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button onPress={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={remove.loading} disabled={confirm.trim() !== deleting?.name} onPress={drop}>
              {t('deleteSpace')}
            </Button>
          </>
        }
      >
        <TextField label={t('name')} value={confirm} onChange={setConfirm} placeholder={deleting?.name} autoFocus />
      </Dialog>
    </Page>
  )
}
