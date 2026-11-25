import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction, useSearch } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, List, ListItem, Menu, notify, Page, Select, TextField, Tree, useNavigate, type TreeNode } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { TreeResult } from '../../server/index'
import { fill, useDate, useStrings, type Strings } from '../i18n'
import { QuickFind } from '../quick-find'
import { errorText, useConfirm } from '../shared'

type View = 'pages' | 'trash'
type Access = 'none' | 'view' | 'comment' | 'edit' | 'full'
type Creating = { kind: 'page'; parent: string; title: string } | { kind: 'space'; title: string; access: Access }

const WATCHED = ['pages'] as const
const SHARED = 'shared-with-me'

function treeItems(data: TreeResult, t: Strings): { items: TreeNode[]; open: string[] } {
  const known = new Set(data.nodes.map((n) => n.id))
  const inside = new Map<string, TreeResult['nodes']>()
  const top: TreeResult['nodes'] = []
  for (const n of data.nodes) {
    if (n.parent && known.has(n.parent)) inside.set(n.parent, [...(inside.get(n.parent) ?? []), n])
    else top.push(n)
  }
  const node = (n: TreeResult['nodes'][number]): TreeNode => ({
    id: n.id,
    label: n.id === data.own ? t.privateSpace : n.title,
    icon: n.kind === 'space' ? (n.private ? 'lock' : 'folder') : n.kind === 'database' ? 'sheet' : 'document',
    children: (inside.get(n.id) ?? []).map(node),
  })
  const spaces = top.filter((n) => n.kind === 'space')
  const shared = top.filter((n) => n.kind !== 'space')
  return {
    items: [...spaces.map(node), ...(shared.length ? [{ id: SHARED, label: t.sharedWithMe, icon: 'users', children: shared.map(node) }] : [])],
    open: [...spaces.map((n) => n.id), SHARED],
  }
}

export function DeletedPage() {
  return <Pages start="trash" />
}

export function HomePage() {
  return <Pages start="pages" />
}

function Pages({ start }: { start: View }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const [view, setView] = useState<View>(start)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<Creating | null>(null)
  const enter = useAction(app, 'enter')
  const tree = useReadAction<TreeResult>(app, 'tree', {}, { collections: WATCHED })
  const createPage = useAction<{ id: string }>(app, 'createPage')
  const createSpace = useAction<{ id: string }>(app, 'createSpace')
  const move = useAction(app, 'movePage')
  const archive = useAction(app, 'archivePage')
  const restore = useAction(app, 'restorePage')
  const deleted = useCollection(app, 'pages', { where: { status: 'archived' }, orderBy: { field: 'trashedAt', direction: 'desc' }, limit: 200 })
  const search = useSearch(app, 'pages', query.trim() ? { semantic: query.trim(), where: { status: 'active' }, limit: 30 } : null)
  const { dialog, confirm } = useConfirm(t)

  useEffect(() => {
    void enter.run({}).catch(() => {})
  }, [])

  const data = tree.data
  const searching = query.trim().length > 0
  const built = data ? treeItems(data, t) : { items: [], open: [] }
  const home = data?.company ?? data?.own ?? null
  const gone = new Set(deleted.items.map((p) => p.id))
  const roots = deleted.items.filter((p) => !p.trashRoot || p.trashRoot === p.id || !gone.has(p.trashRoot))

  const run = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const create = async () => {
    if (!creating || !creating.title.trim()) return
    const made = creating.kind === 'space' ? createSpace.run({ title: creating.title, access: creating.access }) : createPage.run({ parent: creating.parent, title: creating.title })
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
      title={t.allPages}
      subtitle={t.homeSubtitle}
      icon="layers"
      onRefresh={tree.refresh}
      views={[
        { value: 'pages', label: t.pages },
        { value: 'trash', label: t.archived, count: roots.length || undefined },
      ]}
      view={view}
      onViewChange={(v) => setView(v === 'trash' ? 'trash' : 'pages')}
      actions={
        <Menu
          label={t.newMenu}
          icon="add"
          variant="primary"
          items={[
            { id: 'page', label: t.newPage, icon: 'document', disabled: !home },
            ...(data?.admin ? [{ id: 'space', label: t.newSpace, icon: 'folder' }] : []),
          ]}
          onSelect={(id) => {
            if (id === 'page' && home) setCreating({ kind: 'page', parent: home, title: '' })
            if (id === 'space') setCreating({ kind: 'space', title: '', access: 'edit' })
          }}
        />
      }
    >
      <QuickFind />
      {view === 'trash' ? (
        roots.length === 0 ? (
          <EmptyState icon="trash" title={t.noTrash} />
        ) : (
          <List>
            {roots.map((p) => (
              <ListItem
                key={p.id}
                icon="document"
                title={p.title}
                subtitle={p.summary ?? undefined}
                meta={date(p.trashedAt ?? p.updatedAt)}
                quiet
                onPress={() => navigate(`/pages/${p.id}`)}
                menu={[{ id: 'restore', label: t.restore, icon: 'restore' }]}
                onMenuSelect={() => void run(() => restore.run({ id: p.id }), t.restored)}
              />
            ))}
          </List>
        )
      ) : (
        <>
          {data?.truncated ? <Banner tone="warning">{t.treeTruncated}</Banner> : null}
          <TextField label={t.searchPages} description={t.searchHint} value={query} onChange={setQuery} placeholder={t.searchPages} />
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
                if (tree.data?.web?.includes(detail.id)) confirm({ text: t.webPlaceMove, confirm: t.moveTo, run: go })
                else void go()
              }}
            />
          )}
        </>
      )}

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
        {creating && creating.kind !== 'space' && tree.data?.web?.includes(creating.parent) ? <Banner tone="warning">{t.webPlaceNew}</Banner> : null}
        {creating ? (
          <Form onSubmit={() => void create()}>
            <TextField label={t.title} value={creating.title} onChange={(title) => setCreating({ ...creating, title })} required />
            {creating.kind === 'space' ? (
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
          </Form>
        ) : null}
      </Dialog>
      {dialog}
    </Page>
  )
}
