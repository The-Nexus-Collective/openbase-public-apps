import { useEffect, useMemo, useState } from 'react'
import { usePeople, useReadAction, useSearch } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, DropTarget, EmptyState, Form, List, ListItem, Menu, notify, Page, Section, Select, SelectionBar, Stack, Switch, Table, Text, TextField, Tree, useNavigate, useShellContext, type TreeNode } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { DeletedResult, EnterResult, PagesResult, SpacesResult, TreeResult } from '../../server/index'
import { fill, useDate, useStrings, type Strings } from '../i18n'
import { byTitle, ofType, PAGE_SORTS, PAGE_TYPES, privatePages, sharedPages, sortPages, type PageSort, type PageType } from '../library'
import { QuickFind } from '../quick-find'
import { errorText, useConfirm } from '../shared'
import { useNotionImport, type ImportProgress } from '../import-notion'
import { ImportDialogs } from '../import-dialogs'
import { ConfluenceImportDialog } from '../confluence-import'
import { localDay } from './page-header'
import { moveTargets } from './page-view'
import { SpaceSettings } from './space-settings'
import { aboutPages, treeTouches, useLiveRead } from '../live-touches'
import { usePlaceTree } from '../places'
import { enterOnce } from './start'
import { useDebounced } from '../debounced'

type View = 'recents' | 'favorites' | 'shared' | 'private' | 'spaces' | 'pages' | 'trash'
type Access = 'none' | 'view' | 'comment' | 'edit' | 'full'
type SpaceType = 'open' | 'closed' | 'private'
type Creating = { kind: 'page'; parent: string; title: string } | { kind: 'space'; title: string; access: Access; type: SpaceType; description: string }
type Space = SpacesResult['spaces'][number]
type Listed = { id: string; title: string; icon: string | null; kind?: string }

const VIEWS: View[] = ['recents', 'favorites', 'shared', 'private', 'spaces', 'pages', 'trash']
const LISTS: View[] = ['recents', 'favorites', 'shared', 'private']
const WHOLE: View[] = ['pages', 'shared', 'private']

const WATCHED = ['pages'] as const
const SHARED = 'shared-with-me'
const ALL = 'all'
const RECENT_SHOWN = 5
const TRASH_DAYS = [7, 14, 30, 60, 90, 180, 365]
type Restoring = { id: string; to: string | null }

function treeItems(data: TreeResult, t: Strings, sort: PageSort, type: PageType, locale: string): { items: TreeNode[]; open: string[] } {
  const known = new Set(data.nodes.map((n) => n.id))
  const inside = new Map<string, TreeResult['nodes']>()
  const top: TreeResult['nodes'] = []
  for (const n of data.nodes) {
    if (n.parent && known.has(n.parent)) inside.get(n.parent)?.push(n) ?? inside.set(n.parent, [n])
    else top.push(n)
  }
  const node = (n: TreeResult['nodes'][number]): TreeNode => ({
    id: n.id,
    label: n.id === data.own ? t.privateSpace : n.title,
    icon: n.kind === 'space' ? (n.private ? 'lock' : 'folder') : n.kind === 'database' ? 'sheet' : 'document',
    children: type === 'all' ? sortPages(inside.get(n.id) ?? [], sort, locale).map(node) : [],
  })
  if (type !== 'all') return { items: sortPages(ofType(data.nodes, type), sort, locale).map(node), open: [] }
  const spaces = top.filter((n) => n.kind === 'space')
  const shared = top.filter((n) => n.kind !== 'space')
  return {
    items: [...spaces.map(node), ...(shared.length ? [{ id: SHARED, label: t.sharedWithMe, icon: 'users', children: shared.map(node) }] : [])],
    open: [...spaces.map((n) => n.id), SHARED],
  }
}

export function DeletedPage({ params }: { params?: Record<string, string> }) {
  return <Pages start="trash" within={params?.in ?? null} />
}

export function HomePage() {
  return <Pages start="recents" />
}

const accessLabel = (t: Strings, access: Access) => (access === 'none' ? t.everyone_none : t[`everyone_${access}`])
const spaceAccess = (t: Strings, s: Space) => (s.type === 'open' && s.readable ? `${t.spaceType_open} · ${accessLabel(t, s.access)}` : t[`spaceType_${s.type}`])

function Pages({ start, within = null }: { start: View; within?: string | null }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const [view, setView] = useState<View>(start)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<Creating | null>(null)
  const enter = useCall<EnterResult>('enter')
  const tree = useLiveRead<TreeResult>('tree', WHOLE.includes(view) ? {} : null, WATCHED, (data, c) => treeTouches(data.nodes, { edits: true })(c))
  const [entered, setEntered] = useState<EnterResult | null>(null)
  const createPage = useCall<{ id: string }>('createPage')
  const createSpace = useCall<{ id: string }>('createSpace')
  const importing = useNotionImport()
  const [confluence, setConfluence] = useState(false)
  const move = useCall('movePage')
  const archive = useCall('archivePage')
  const restore = useCall('restorePage')
  const [trashQuery, setTrashQuery] = useState('')
  const [trashBy, setTrashBy] = useState(ALL)
  const [trashSpace, setTrashSpace] = useState(ALL)
  const [trashIn, setTrashIn] = useState(within ?? ALL)
  const [restoring, setRestoring] = useState<Restoring | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const erase = useCall('deleteForever')
  const keep = useCall('setTrashDays')
  const people = usePeople(app)
  const recent = useLiveRead<PagesResult>('recent', {}, ['visits', 'pages'], (data, c) => c.collection === 'visits' || aboutPages(data.pages.map((p) => p.id))(c))
  const favorites = useLiveRead<PagesResult>('favorites', view === 'favorites' ? {} : null, ['favorites', 'pages'], (data, c) => c.collection === 'favorites' || aboutPages(data.pages.map((p) => p.id))(c))
  const spaces = useReadAction<SpacesResult>(app, 'spaces', {}, { collections: ['pages', 'spaceMembers', 'spaceCards', 'settings'], touches: (c) => c.collection !== 'pages' || !c.record || c.record.kind === 'space' })
  const describe = useCall('describeSpace')
  const join = useCall('joinSpace')
  const leave = useCall('leaveSpace')
  const allowCreate = useCall('setSpaceCreation')
  const [settingsOf, setSettingsOf] = useState<string | null>(null)
  const [joining, setJoining] = useState<Space | null>(null)
  const [sort, setSort] = useState<PageSort>('manual')
  const [type, setType] = useState<PageType>('all')
  const { locale } = useShellContext()
  const [filter, setFilter] = useState('')
  const [describing, setDescribing] = useState<{ id: string; text: string } | null>(null)
  const deleted = useReadAction<DeletedResult>(
    app,
    'deletedPages',
    { ...(trashQuery.trim() ? { query: trashQuery.trim() } : {}), ...(trashBy !== ALL ? { by: trashBy } : {}), ...(trashSpace !== ALL ? { space: trashSpace } : {}), ...(trashIn !== ALL ? { in: trashIn } : {}) },
    { collections: WATCHED },
  )
  const asked = useDebounced(query.trim())
  const search = useSearch(app, 'pages', asked ? { semantic: asked, where: { status: 'active' }, limit: 30 } : null)
  const { dialog, confirm } = useConfirm(t)

  useEffect(() => {
    void enterOnce(() => enter.run({ language: locale, today: localDay(new Date()) })).then(setEntered, () => {})
  }, [])

  const data = tree.data
  const searching = query.trim().length > 0
  const built = useMemo(() => (data ? treeItems(data, t, sort, type, locale) : { items: [], open: [] }), [data, t, sort, type, locale])
  const own = entered?.own ?? data?.own ?? null
  const home = entered?.company ?? data?.company ?? own
  const places = usePlaceTree(restoring !== null || creating?.kind === 'page')
  const web = [...(data?.web ?? []), ...places.web]
  const trash = deleted.data
  const filtering = trashQuery.trim() !== '' || trashBy !== ALL || trashSpace !== ALL || trashIn !== ALL
  const nodes = data?.nodes ?? []
  const listed = byTitle<Listed>(
    view === 'recents' ? (recent.data?.pages ?? []) : view === 'favorites' ? (favorites.data?.pages ?? []) : view === 'shared' ? sharedPages(nodes) : view === 'private' ? privatePages(nodes, own) : [],
    filter,
  )
  const picked = chosen.filter((id) => trash?.pages.some((p) => p.id === id && p.erasable))
  const eraseForever = (ids: string[], title: string | null) =>
    confirm({
      text: title ? fill(t.deleteForeverConfirm, { title }) : fill(t.deleteForeverSome, { count: ids.length }),
      confirm: t.deleteForever,
      danger: true,
      run: () => run(() => erase.run({ ids }), t.deletedForever).then(() => setChosen((c) => c.filter((id) => !ids.includes(id)))),
    })

  const run = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const importedSpace = async (done: ImportProgress | null) => {
    if (done?.phase !== 'done') return
    importing.clear()
    void notify(fill(t.notionImported, { count: String(done.made) }))
    if (done.skipped?.length) void notify(fill(t.notionSkipped, { names: done.skipped.join(', ') }))
    if (done.place) navigate(`/pages/${done.place}`)
  }
  const importSpace = async () => importedSpace(await importing.start({ asSpace: true }))
  const dropImportedSpace = async (id: string) => {
    try {
      await importing.discard(id)
      void notify(t.notionDiscarded)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const create = async () => {
    if (!creating || !creating.title.trim()) return
    const made = creating.kind === 'space' ? createSpace.run({ title: creating.title, access: creating.type === 'open' ? creating.access : 'none', type: creating.type, ...(creating.description.trim() ? { description: creating.description.trim() } : {}) }) : createPage.run({ parent: creating.parent, title: creating.title, ready: true })
    try {
      const { id } = await made
      setCreating(null)
      navigate(`/pages/${id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page
      title={t.library}
      subtitle={t.homeSubtitle}
      icon="layers"
      onRefresh={tree.refresh}
      views={[
        { value: 'recents', label: t.recents },
        { value: 'favorites', label: t.favorites },
        { value: 'shared', label: t.sharedWithMe },
        { value: 'private', label: t.privateSpace },
        { value: 'spaces', label: t.spaces },
        { value: 'pages', label: t.allTab },
        { value: 'trash', label: t.archived, count: trash?.total || undefined },
      ]}
      view={view}
      onViewChange={(v) => setView(VIEWS.find((x) => x === v) ?? 'pages')}
      actions={
        <Menu
          label={t.newMenu}
          icon="add"
          variant="primary"
          items={[
            { id: 'page', label: t.newPage, icon: 'document', disabled: !home },
            ...(spaces.data?.create ? [{ id: 'space', label: t.newSpace, icon: 'folder' }, { id: 'importSpace', label: t.importAsSpace, icon: 'upload' }, { id: 'importConfluence', label: t.importConfluence, icon: 'upload' }] : []),
          ]}
          onSelect={(id) => {
            if (id === 'importSpace') void importSpace()
            if (id === 'importConfluence') setConfluence(true)
            if (id === 'page' && home) setCreating({ kind: 'page', parent: home, title: '' })
            if (id === 'space') setCreating({ kind: 'space', title: '', access: 'edit', type: 'open', description: '' })
          }}
        />
      }
    >
      <QuickFind />
      {view === 'trash' ? (
        <>
          {trash ? <Banner tone="info">{fill(t.trashRetention, { days: trash.days })}</Banner> : null}
          {trash?.admin ? (
            <>
              <Select
                label={t.trashDays}
                value={String(trash.days)}
                options={[...new Set([...TRASH_DAYS, trash.days])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: fill(t.daysCount, { days: d }) }))}
                onChange={(v) => void run(() => keep.run({ days: Number(v) }).then(() => deleted.refresh()))}
              />
              <Text tone="muted">{t.trashDaysHint}</Text>
            </>
          ) : null}
          {trash?.total ? (
            <>
              <TextField label={t.searchDeleted} value={trashQuery} onChange={setTrashQuery} placeholder={t.searchDeleted} />
              <Stack direction="horizontal" gap="sm">
                <Select label={t.deletedBy} value={trashBy} options={[{ value: ALL, label: t.anyone }, ...trash.people.map((p) => ({ value: p, label: people.name(p) }))]} onChange={setTrashBy} />
                <Select label={t.deletedFrom} value={trashSpace} options={[{ value: ALL, label: t.allSpaces }, ...trash.spaces.map((s) => ({ value: s.id, label: s.id === own ? t.privateSpace : s.title }))]} onChange={setTrashSpace} />
                <Select label={t.deletedInPage} value={trashIn} options={[{ value: ALL, label: t.allPagesFilter }, ...trash.places.map((p) => ({ value: p.id, label: p.title || t.untitled }))]} onChange={setTrashIn} />
              </Stack>
            </>
          ) : null}
          {!trash || deleted.loading ? null : trash.pages.length === 0 ? (
            <EmptyState icon="trash" title={filtering ? t.noResults : t.noTrash} />
          ) : (
            <List>
              {trash.pages.map((p) => (
                <ListItem
                  key={p.id}
                  icon={p.kind === 'space' ? 'folder' : p.kind === 'database' ? 'sheet' : 'document'}
                  title={p.icon ? `${p.icon} ${p.title}` : p.title}
                  subtitle={[p.parent ? fill(t.deletedIn, { title: p.parent.id === own ? t.privateSpace : p.parent.title }) : null, p.trashedBy ? fill(t.deletedByPerson, { name: people.name(p.trashedBy) }) : null].filter(Boolean).join(' · ') || undefined}
                  meta={date(p.trashedAt)}
                  quiet
                  onPress={() => navigate(`/pages/${p.id}`)}
                  selectable={p.erasable}
                  checked={chosen.includes(p.id)}
                  onCheckChange={(on) => setChosen((c) => (on ? [...c, p.id] : c.filter((id) => id !== p.id)))}
                  menu={[
                    ...(p.restorable ? [{ id: 'restore', label: t.restore, icon: 'restore' as const }, ...(p.kind === 'space' ? [] : [{ id: 'restoreTo', label: t.restoreTo, icon: 'arrow-right' as const }])] : []),
                    ...(p.erasable ? [{ id: 'erase', label: t.deleteForever, icon: 'trash' as const, tone: 'danger' as const }] : []),
                  ]}
                  onMenuSelect={(choice) => {
                    if (choice === 'restore') void run(() => restore.run({ id: p.id }), t.restored)
                    if (choice === 'restoreTo') setRestoring({ id: p.id, to: null })
                    if (choice === 'erase') eraseForever([p.id], p.title)
                  }}
                />
              ))}
            </List>
          )}
          {picked.length ? (
            <SelectionBar count={picked.length} label={fill(t.selectedPages, { count: picked.length })} onClear={() => setChosen([])}>
              <Button variant="danger" size="sm" icon="trash" label={t.deleteForever} onPress={() => eraseForever(picked, null)} />
            </SelectionBar>
          ) : null}
        </>
      ) : view === 'spaces' ? (
        <>
          {spaces.data?.admin ? <Switch label={t.membersCreateSpaces} description={t.membersCreateSpacesHint} checked={spaces.data.membersCreate} onChange={(on) => void run(() => allowCreate.run({ members: on }))} /> : null}
          <TextField label={t.filterList} value={filter} onChange={setFilter} placeholder={t.filterList} />
          <Table
            columns={[
              { key: 'name', label: t.colName },
              { key: 'description', label: t.colDescription },
              { key: 'access', label: t.colAccess },
              { key: 'members', label: t.colMembers },
            ]}
            rows={byTitle(spaces.data?.spaces ?? [], filter).map((s) => ({
              id: s.id,
              name: [s.icon, s.title, s.company ? `· ${t.workspaceSpace}` : null].filter(Boolean).join(' '),
              description: s.description,
              access: spaceAccess(t, s),
              members: s.readable ? fill(t.membersCount, { people: s.people, teams: s.teams }) : '',
            }))}
            emptyText={spaces.loading ? t.loading : t.nothingHere}
            onRowPress={(id) => {
              const s = spaces.data?.spaces.find((x) => x.id === id)
              if (s?.readable) navigate(`/pages/${id}`)
              else if (s) setJoining(s)
            }}
            rowMenu={[
              { id: 'settings', label: t.spaceSettings, icon: 'users' as const },
              { id: 'join', label: t.joinSpace, icon: 'add' as const },
              { id: 'leave', label: t.leaveSpace, icon: 'logout' as const },
              ...(spaces.data?.spaces.some((s) => s.manage) ? [{ id: 'describe', label: t.editDescription, icon: 'edit' as const }] : []),
            ]}
            onRowAction={({ rowId, actionId }) => {
              const s = spaces.data?.spaces.find((x) => x.id === rowId)
              if (actionId === 'describe') setDescribing({ id: rowId, text: s?.description ?? '' })
              if (actionId === 'settings') setSettingsOf(rowId)
              if (actionId === 'join') void run(() => join.run({ id: rowId }), t.joinedSpace)
              if (actionId === 'leave') void run(() => leave.run({ id: rowId }), t.leftSpace)
            }}
          />
        </>
      ) : LISTS.includes(view) ? (
        <>
          <TextField label={t.filterList} value={filter} onChange={setFilter} placeholder={t.filterList} />
          {listed.length === 0 ? (
            <EmptyState icon="layers" title={filter.trim() ? t.noResults : t.nothingHere} />
          ) : (
            <List>
              {listed.map((p) => (
                <ListItem key={p.id} icon={p.icon ? undefined : p.kind === 'database' ? 'sheet' : 'document'} title={p.icon ? `${p.icon} ${p.title}` : p.title} onPress={() => navigate(`/pages/${p.id}`)} />
              ))}
            </List>
          )}
        </>
      ) : (
        <>
          {data?.truncated ? <Banner tone="warning">{t.treeTruncated}</Banner> : null}
          {!searching && recent.data?.pages.length ? (
            <Section title={t.recentlyVisited}>
              <List>
                {recent.data.pages.slice(0, RECENT_SHOWN).map((p) => (
                  <ListItem key={p.id} icon={p.icon ? undefined : 'document'} title={p.icon ? `${p.icon} ${p.title}` : p.title} onPress={() => navigate(`/pages/${p.id}`)} />
                ))}
              </List>
            </Section>
          ) : null}
          <TextField label={t.searchPages} description={t.searchHint} value={query} onChange={setQuery} placeholder={t.searchPages} />
          {searching ? null : (
            <Stack direction="horizontal" gap="sm">
              <Select label={t.sortBy} value={sort} options={PAGE_SORTS.map((v) => ({ value: v, label: t[`sort_${v}`] }))} onChange={(v) => setSort(PAGE_SORTS.find((x) => x === v) ?? 'manual')} />
              <Select label={t.typeFilter} value={type} options={PAGE_TYPES.map((v) => ({ value: v, label: t[`type_${v}`] }))} onChange={(v) => setType(PAGE_TYPES.find((x) => x === v) ?? 'all')} />
            </Stack>
          )}
          {searching ? (
            !search.loading && search.hits.length === 0 ? (
              <EmptyState icon="search" title={t.noResults} />
            ) : (
              <List>
                {search.hits.map(({ record: p }) => (
                  <ListItem key={p.id} icon="document" title={p.title} subtitle={p.summary ?? undefined} meta={date(p.updatedAt)} onPress={() => navigate(`/pages/${p.id}`)} />
                ))}
              </List>
            )
          ) : built.items.length === 0 ? (
            tree.loading ? null : (
              <EmptyState icon="layers" title={t.noPages} description={t.noPagesHint} />
            )
          ) : (
            <Tree
              label={t.pages}
              items={built.items}
              expanded={built.open}
              menu={[
                { id: 'new', label: t.newPage, icon: 'add' },
                { id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' },
              ]}
              dragType="page"
              dropAccept={['page']}
              onSelect={(id) => {
                if (id !== SHARED) navigate(`/pages/${id}`)
              }}
              onMenuSelect={({ nodeId, actionId }) => {
                if (nodeId === SHARED) return
                if (actionId === 'new') setCreating({ kind: 'page', parent: nodeId, title: '' })
                if (actionId === 'delete') confirm({ text: t.archiveConfirm, confirm: t.archive, danger: true, run: () => run(() => archive.run({ id: nodeId })) })
              }}
              onDrop={(detail) => {
                const dragged = detail.kind === 'items' ? detail.items[0]?.data : null
                if (typeof dragged !== 'string' || detail.id === SHARED || dragged === detail.id) return
                const go = () => run(() => move.run({ id: dragged, parent: detail.id }), t.moved)
                if (web.includes(detail.id)) confirm({ text: t.webPlaceMove, confirm: t.moveTo, run: go })
                else void go()
              }}
            />
          )}
          {searching ? null : (
            <DropTarget
              accept={['page']}
              label={t.dropToDelete}
              onDrop={(detail) => {
                const dragged = detail.kind === 'items' ? detail.items[0]?.data : null
                if (typeof dragged !== 'string' || dragged === SHARED || nodes.find((n) => n.id === dragged)?.kind === 'space') return
                confirm({ text: t.archiveConfirm, confirm: t.archive, danger: true, run: () => run(() => archive.run({ id: dragged }), t.deleted) })
              }}
            >
              <ListItem icon="trash" title={t.deletedPages} subtitle={t.dropToDelete} quiet onPress={() => setView('trash')} />
            </DropTarget>
          )}
        </>
      )}

      {confluence ? (
        <ConfluenceImportDialog
          onClose={() => setConfluence(false)}
          onStart={(account, space) => {
            setConfluence(false)
            void importing.startConfluence(account, space).then(importedSpace)
          }}
        />
      ) : null}

      <ImportDialogs progress={importing.progress} title={t.importAsSpace} onClear={() => importing.clear()} onResume={(id) => void importing.resume(id).then(importedSpace)} onDiscard={(id) => void dropImportedSpace(id)} />

      <Dialog
        open={creating !== null}
        title={creating?.kind === 'space' ? t.newSpace : t.newPage}
        onClose={() => setCreating(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setCreating(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={createPage.loading || createSpace.loading} onPress={() => void create()}>
              {t.create}
            </Button>
          </>
        }
      >
        {creating && creating.kind !== 'space' && web.includes(creating.parent) ? <Banner tone="warning">{t.webPlaceNew}</Banner> : null}
        {creating ? (
          <Form onSubmit={() => void create()}>
            <TextField label={t.title} value={creating.title} onChange={(title) => setCreating({ ...creating, title })} required />
            {creating.kind === 'space' ? (
              <Select
                label={t.spaceTypeLabel}
                value={creating.type}
                options={(['open', 'closed', 'private'] as const).map((v) => ({ value: v, label: t[`spaceType_${v}`], description: t[`spaceTypeHint_${v}`] }))}
                onChange={(v) => setCreating({ ...creating, type: v === 'closed' || v === 'private' ? v : 'open' })}
              />
            ) : null}
            {creating.kind === 'space' && creating.type === 'open' ? (
              <Select
                label={t.everyone}
                value={creating.access}
                options={[
                  { value: 'full', label: t.everyone_full },
                  { value: 'edit', label: t.everyone_edit },
                  { value: 'comment', label: t.everyone_comment },
                  { value: 'view', label: t.everyone_view },
                  { value: 'none', label: t.everyone_none },
                ]}
                onChange={(access) => setCreating({ ...creating, access: access === 'view' || access === 'comment' || access === 'full' || access === 'none' ? access : 'edit' })}
              />
            ) : null}
            {creating.kind === 'space' ? <TextField label={t.spaceDescription} value={creating.description} onChange={(description) => setCreating({ ...creating, description })} /> : null}
          </Form>
        ) : null}
      </Dialog>
      <Dialog
        open={describing !== null}
        title={t.editDescription}
        onClose={() => setDescribing(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setDescribing(null)}>
              {t.cancel}
            </Button>
            <Button
              variant="primary"
              loading={describe.loading}
              onPress={() => {
                if (!describing) return
                void run(() => describe.run({ id: describing.id, description: describing.text }).then(() => spaces.refresh()), t.descriptionSaved).then(() => setDescribing(null))
              }}
            >
              {t.save}
            </Button>
          </>
        }
      >
        {describing ? <TextField label={t.spaceDescription} value={describing.text} onChange={(text) => setDescribing({ ...describing, text })} /> : null}
      </Dialog>
      <Dialog
        open={restoring !== null}
        title={t.restoreTo}
        onClose={() => setRestoring(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRestoring(null)}>
              {t.cancel}
            </Button>
            <Button
              variant="primary"
              disabled={!restoring?.to}
              loading={restore.loading}
              onPress={() => {
                const to = restoring?.to
                if (!restoring || !to) return
                void run(() => restore.run({ id: restoring.id, parent: to }), t.restored).then(() => setRestoring(null))
              }}
            >
              {t.restore}
            </Button>
          </>
        }
      >
        {restoring ? <Tree label={t.restoreTo} items={moveTargets(places.nodes, restoring.id, t, places.own)} selected={restoring.to ?? undefined} onToggle={places.toggle} onSelect={(to) => setRestoring({ ...restoring, to })} /> : null}
      </Dialog>
      <SpaceSettings t={t} space={settingsOf} onClose={() => setSettingsOf(null)} />
      <Dialog
        open={joining !== null}
        title={joining?.title ?? ''}
        onClose={() => setJoining(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setJoining(null)}>
              {t.cancel}
            </Button>
            {joining?.type === 'open' ? (
              <Button
                variant="primary"
                loading={join.loading}
                onPress={() => {
                  const id = joining.id
                  void run(() => join.run({ id }), t.joinedSpace).then(() => {
                    setJoining(null)
                    navigate(`/pages/${id}`)
                  })
                }}
              >
                {t.joinSpace}
              </Button>
            ) : null}
          </>
        }
      >
        {joining ? (
          <Stack gap="sm">
            {joining.description ? <Text>{joining.description}</Text> : null}
            <Text tone="muted">{joining.type === 'open' ? t.spaceTypeHint_open : t.joinByInvitation}</Text>
          </Stack>
        ) : null}
      </Dialog>
      {dialog}
    </Page>
  )
}
