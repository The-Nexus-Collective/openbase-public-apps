import { useEffect, useMemo, useState } from 'react'
import {
  Banner,
  Button,
  Command,
  EmptyState,
  List,
  ListItem,
  Menu,
  Page,
  Pane,
  Progress,
  SelectionBar,
  Split,
  Stack,
  Text,
  TextField,
  notify,
  saveFileDialog,
  useNavigate,
  usePageOnTop,
  useShellContext,
  type MenuEntry,
} from '@openbase/app-sdk/ui'
import type { Detail, Row } from '../../shared/contacts'
import { ContactDetail } from '../components/detail'
import { ContactEditor, type EditorTarget } from '../components/editor'
import { errorText, matches, deleteLabelWithUndo, refreshAll, rowKey, useDebounced, shownName, sortKey, subtitleOf, useBooks, useContactList, useDelete, useMarks, usePrefs, useVcfExport } from '../contacts'
import { useT } from '../i18n'
import { LabelDialog } from './settings'

type Mode = { kind: 'all' } | { kind: 'label'; id: string } | { kind: 'book'; id: string } | { kind: 'directory' }

const PAGE = 300

export function ContactsScreen({ params }: { params: Record<string, string> }) {
  const mode: Mode = params.label ? { kind: 'label', id: params.label } : params.book && !params.uid ? { kind: 'book', id: params.book } : params.directory ? { kind: 'directory' } : { kind: 'all' }
  return <Screen mode={mode} initial={params.uid && params.book ? { book: params.book, uid: params.uid } : null} />
}

export function DirectoryScreen() {
  return <Screen mode={{ kind: 'directory' }} initial={null} />
}

function Screen({ mode, initial }: { mode: Mode; initial: { book: string; uid: string } | null }) {
  const { t, locale } = useT()
  const { formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const navigate = useNavigate()
  const onTop = usePageOnTop()
  const { prefs } = usePrefs()
  const booksR = useBooks()
  const { books, primary, directory } = booksR
  const marks = useMarks()
  const remove = useDelete(t)
  const exportVcf = useVcfExport()
  const [query, setQuery] = useState('')
  const q = query.trim()
  const wantDirectory = mode.kind === 'directory' || (Boolean(q) && prefs.directory)
  const scope = mode.kind === 'book' ? { book: mode.id } : mode.kind === 'directory' && directory ? { book: directory.id } : { directory: wantDirectory }
  const full = useContactList(scope)
  const serverQuery = useDebounced(full.truncated && q.length >= 2 ? q : '', 250)
  const searched = useContactList({ ...scope, query: serverQuery, off: !serverQuery })
  const list = serverQuery ? searched : full
  const [open, setOpen] = useState<{ book: string; uid: string } | null>(initial)
  const [checked, setChecked] = useState<string[]>([])
  const [shown, setShown] = useState(PAGE)
  const [editor, setEditor] = useState<EditorTarget | null>(null)
  const [renaming, setRenaming] = useState(false)

  useEffect(() => setOpen(initial), [initial?.book, initial?.uid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setChecked([])
    setShown(PAGE)
  }, [mode.kind, (mode as { id?: string }).id, q])

  const label = mode.kind === 'label' ? marks.labels.find((l) => l.id === mode.id) : undefined
  const book = mode.kind === 'book' ? books.find((b) => b.id === mode.id) : undefined

  const rows = useMemo(() => {
    let items = list.items
    if (mode.kind === 'label') items = items.filter((r) => marks.byContact.get(r.key)?.has(mode.id))
    if (q) items = items.filter((r) => matches(r, q))
    return [...items].sort((a, b) => sortKey(a, prefs.sortBy).localeCompare(sortKey(b, prefs.sortBy), locale))
  }, [list.items, mode, q, marks.byContact, prefs.sortBy, locale])

  const starredRows = useMemo(() => (mode.kind === 'all' && !q ? rows.filter((r) => marks.starred.has(r.key)) : []), [rows, mode.kind, q, marks.starred])
  const listed = rows.slice(0, shown)

  const chosen = rows.filter((r) => checked.includes(r.key))
  const chosenWritable = chosen.filter((r) => !r.readOnly)
  const openKey = open ? rowKey(open.book, open.uid) : null

  const title = mode.kind === 'label' ? (label?.name ?? t('labels')) : mode.kind === 'book' ? (book?.name ?? t('addressBook')) : mode.kind === 'directory' ? t('directory') : t('contacts')
  const subtitle = list.loadingFirst ? undefined : mode.kind === 'directory' ? t('directoryHint') : t('count', { n: rows.length })

  function openRow(r: Row) {
    setOpen({ book: r.book, uid: r.uid })
  }

  function step(n: number) {
    const i = rows.findIndex((r) => r.key === openKey)
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + n))]
    if (next) openRow(next)
  }

  function newContact() {
    setEditor({ mode: 'new', book: mode.kind === 'book' ? mode.id : primary?.id })
  }

  async function onBulk(id: string) {
    try {
      const refs = chosenWritable.map((r) => ({ book: r.book, uid: r.uid }))
      if (id === 'delete') {
        if (open && refs.some((r) => r.book === open.book && r.uid === open.uid)) setOpen(null)
        setChecked([])
        await remove(refs)
      }
      if (id === 'star') await marks.star(refs, true)
      if (id === 'unstar') await marks.star(refs, false)
      if (id.startsWith('label:')) await marks.label(refs, id.slice(6), true)
      if (id.startsWith('unlabel:')) await marks.label(refs, id.slice(8), false)
      if (id === 'export') {
        const n = await exportVcf({ items: chosen.map((r) => ({ book: r.book, uid: r.uid })) }, `${t('contacts')}.vcf`, saveFileDialog)
        if (n != null) void notify(t('exported', { n }))
      }
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  async function onPageMenu(id: string) {
    try {
      if (id === 'import') navigate('/import')
      if (id === 'merge') navigate('/merge')
      if (id === 'settings') navigate('/settings')
      if (id === 'refresh') await refreshAll()
      if (id === 'rename') setRenaming(true)
      if (id === 'export') {
        const n = await exportVcf(mode.kind === 'book' ? { book: mode.id } : mode.kind === 'label' ? { items: rows.map((r) => ({ book: r.book, uid: r.uid })) } : {}, `${title}.vcf`, saveFileDialog)
        if (n != null) void notify(t('exported', { n }))
      }
      if (id === 'delete-label' && label) {
        navigate('/', { replace: true })
        await deleteLabelWithUndo(marks, label, t)
      }
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  const labelEntries = marks.labels
  const bulkMenu: MenuEntry[] = [
    ...(labelEntries.length
      ? [
          { id: 'labels', label: t('manageLabels'), icon: 'tag', items: labelEntries.map((l) => ({ id: chosenWritable.every((r) => marks.byContact.get(r.key)?.has(l.id)) ? `unlabel:${l.id}` : `label:${l.id}`, label: l.name, checked: chosenWritable.length > 0 && chosenWritable.every((r) => marks.byContact.get(r.key)?.has(l.id)) })) } as MenuEntry,
        ]
      : []),
    { id: 'unstar', label: t('unstar'), icon: 'star' },
    { id: 'export', label: t('exportSelected'), icon: 'download' },
  ]

  const pageMenu: MenuEntry[] = [
    { id: 'import', label: t('importTitle'), icon: 'upload' },
    { id: 'export', label: mode.kind === 'book' ? t('exportBook') : t('exportAll'), icon: 'download' },
    { id: 'merge', label: t('merge'), icon: 'layers' },
    ...(label ? [{ type: 'separator' } as MenuEntry, { id: 'rename', label: t('renameLabel'), icon: 'edit' }, { id: 'delete-label', label: t('deleteLabel'), icon: 'trash', tone: 'danger' } as MenuEntry] : []),
    { type: 'separator' },
    ...(phone ? [] : [{ id: 'refresh', label: t('refresh'), icon: 'refresh' } as MenuEntry]),
    { id: 'settings', label: t('settings'), icon: 'settings' },
  ]

  const pageActions = (
    <Stack direction="horizontal" gap="xs" align="center">
      <Menu icon="more" label={t('more')} variant="ghost" align="end" items={pageMenu} onSelect={(id) => void onPageMenu(id)} />
      {mode.kind !== 'directory' && primary ? (
        <Button variant="primary" icon="add" onPress={newContact}>
          {t('create')}
        </Button>
      ) : null}
    </Stack>
  )

  const item = (r: Row) => {
    const star = marks.starred.has(r.key)
    const menu: MenuEntry[] = r.readOnly
      ? [
          { id: 'add', label: t('addToContacts'), icon: 'add' },
          ...(r.email ? [{ id: 'copy', label: t('copyEmail'), icon: 'copy', copy: r.email } as MenuEntry] : []),
        ]
      : [
          { id: star ? 'unstar' : 'star', label: star ? t('unstar') : t('star'), icon: star ? 'star' : 'star-filled', swipe: 'leading' },
          ...(r.email ? [{ id: 'copy', label: t('copyEmail'), icon: 'copy', copy: r.email } as MenuEntry] : []),
          { id: 'export', label: t('export'), icon: 'download' },
          { type: 'separator' },
          { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' },
        ]
    return (
      <ListItem
        key={r.key}
        icon="user"
        title={shownName(r, prefs.nameFormat) || '—'}
        subtitle={subtitleOf(r) || undefined}
        marker={star ? 'star-filled' : r.readOnly && mode.kind !== 'directory' ? 'users' : undefined}
        markerLabel={star ? t('starred') : r.readOnly ? t('fromDirectory') : undefined}
        selected={!phone && openKey === r.key}
        selectable={!phone && !r.readOnly}
        checked={checked.includes(r.key)}
        onCheckChange={(on) => setChecked((c) => (on ? [...c, r.key] : c.filter((k) => k !== r.key)))}
        menu={menu}
        onMenuSelect={(id) => void onItemMenu(r, id)}
        onPress={() => openRow(r)}
      />
    )
  }

  async function onItemMenu(r: Row, id: string) {
    const ref = { book: r.book, uid: r.uid }
    try {
      if (id === 'star' || id === 'unstar') await marks.star([ref], id === 'star')
      if (id === 'delete') {
        if (openKey === r.key) setOpen(null)
        await remove([ref])
      }
      if (id === 'export') {
        const n = await exportVcf({ items: [ref] }, `${r.name || t('contacts')}.vcf`, saveFileDialog)
        if (n != null) void notify(t('exported', { n }))
      }
      if (id === 'add') openRow(r)
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  const empty =
    q ? (
      <EmptyState icon="search" title={t('noMatches')} description={t('noMatchesHint', { q })} />
    ) : booksR.data && !booksR.writable.length && mode.kind !== 'directory' ? (
      <EmptyState icon="users" title={t('noBook')} description={t('noBookHint')}>
        {directory ? (
          <Stack direction="horizontal" justify="center">
            <Button variant="secondary" icon="users" onPress={() => navigate('/directory')}>
              {t('directory')}
            </Button>
          </Stack>
        ) : null}
      </EmptyState>
    ) : mode.kind === 'label' ? (
      <EmptyState icon="tag" title={t('emptyLabel')} description={t('emptyLabelHint')} />
    ) : (
      <EmptyState icon="users" title={t('noContacts')} description={t('noContactsHint')}>
        <Stack direction="horizontal" gap="sm" justify="center">
          <Button variant="primary" icon="add" onPress={newContact}>
            {t('create')}
          </Button>
          <Button variant="secondary" icon="upload" onPress={() => navigate('/import')}>
            {t('importTitle')}
          </Button>
        </Stack>
      </EmptyState>
    )

  const listPane = (
    <Stack gap="sm">
      <TextField label={t('search')} placeholder={t('searchPlaceholder')} value={query} onChange={setQuery} />
      {chosen.length ? (
        <SelectionBar count={chosen.length} label={t('selected', { n: chosen.length })} onClear={() => setChecked([])}>
          <Button variant="ghost" size="sm" icon="star" label={t('star')} onPress={() => void onBulk('star')} />
          <Button variant="ghost" size="sm" icon="trash" label={t('delete')} onPress={() => void onBulk('delete')} />
          <Menu icon="more" variant="ghost" size="sm" label={t('more')} items={bulkMenu} onSelect={(id) => void onBulk(id)} />
        </SelectionBar>
      ) : null}
      {list.error ? <Banner tone="danger" title={t('errorTitle')}>{errorText(list.error)}</Banner> : null}
      {list.truncated ? <Banner tone="warning">{t('truncated')}</Banner> : null}
      {list.loadingFirst ? (
        <Progress label={t('contacts')} />
      ) : !rows.length ? (
        empty
      ) : (
        <Stack gap="md">
          {starredRows.length > 0 && (
            <Stack gap="xs">
              <Text size="sm" tone="muted" weight="semibold">
                {t('favourites')} ({starredRows.length})
              </Text>
              <List>{starredRows.map(item)}</List>
            </Stack>
          )}
          {listed.length > 0 && (
            <Stack gap="xs">
              {starredRows.length > 0 && (
                <Text size="sm" tone="muted" weight="semibold">
                  {t('contacts')} ({rows.length})
                </Text>
              )}
              <List>{listed.map(item)}</List>
            </Stack>
          )}
          {rows.length > shown && (
            <Stack direction="horizontal" justify="center">
              <Button variant="ghost" icon="chevron-down" onPress={() => setShown((n) => n + PAGE)}>
                {t('showMore', { n: Math.min(PAGE, rows.length - shown) })}
              </Button>
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  )

  const detailPane = open ? (
    <ContactDetail
      contact={open}
      books={books}
      labels={marks.labels}
      onEdit={(d: Detail) => setEditor({ mode: 'edit', detail: d })}
      onAddToMine={(d: Detail) => {
        const { uid: _uid, fn: _fn, hasPhoto: _photo, ...seed } = d.card
        setEditor({ mode: 'new', book: primary?.id, seed })
      }}
      onGone={() => setOpen(null)}
    />
  ) : (
    <EmptyState icon="user" title={t('nothingSelected')} description={list.loadingFirst || !rows.length ? undefined : t('nothingSelectedHint', { n: rows.length })} />
  )

  return (
    <Page title={title} subtitle={subtitle} icon={mode.kind === 'label' ? 'tag' : mode.kind === 'directory' ? 'users' : 'user'} width="full" actions={pageActions} onRefresh={() => refreshAll()}>
      <Split sizes={[38, 62]} resizable fill>
        <Pane label={title} minSize={28}>
          {listPane}
        </Pane>
        <Pane label={open ? t('contactDetails') : t('contacts')} minSize={35}>
          {detailPane}
        </Pane>
      </Split>
      <ContactEditor
        target={editor}
        books={books}
        labels={marks.labels}
        onClose={() => setEditor(null)}
        onSaved={(r) => {
          setEditor(null)
          setOpen({ book: r.book, uid: r.uid })
          if (mode.kind === 'directory') navigate(`/c/${encodeURIComponent(r.book)}/${encodeURIComponent(r.uid)}`)
        }}
      />
      {label && (
        <LabelDialog
          open={renaming}
          title={t('renameLabel')}
          initial={label.name}
          onClose={() => setRenaming(false)}
          onSave={async (name) => {
            await marks.renameLabel(label.id, name)
          }}
        />
      )}
      {onTop ? (
        <>
          {primary ? <Command label={t('create')} shortcut="C" group={t('shortcuts')} icon="add" onRun={newContact} /> : null}
          <Command label={t('importTitle')} group={t('shortcuts')} icon="upload" onRun={() => navigate('/import')} />
          <Command label={t('merge')} group={t('shortcuts')} icon="layers" onRun={() => navigate('/merge')} />
          <Command label={t('directory')} group={t('shortcuts')} icon="users" onRun={() => navigate('/directory')} />
          <Command label="↓" shortcut="J" group={t('shortcuts')} icon="chevron-down" onRun={() => step(1)} />
          <Command label="↑" shortcut="K" group={t('shortcuts')} icon="chevron-up" onRun={() => step(-1)} />
          <Command label={t('selectAll')} shortcut="Mod+Shift+A" group={t('shortcuts')} icon="check" onRun={() => setChecked(rows.filter((r) => !r.readOnly).map((r) => r.key))} />
          {open ? <Command label={t('close')} shortcut="Escape" group={t('shortcuts')} icon="x" onRun={() => setOpen(null)} /> : null}
        </>
      ) : null}
    </Page>
  )
}
