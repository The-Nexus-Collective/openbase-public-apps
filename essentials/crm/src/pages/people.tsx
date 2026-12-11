import { useState, type ReactNode } from 'react'
import { useAction, useClient, useCustomFields, useReadAction } from '@openbase/app-sdk/react'
import { customFieldLabel } from '@openbase/app-sdk'
import { Button, EmptyState, Filter, FilterBar, Menu, Page, SelectionBar, Skeleton, Stack, Table, Text, useNavigate, type TableColumn, type TableRow } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { LEGAL_BASES, LIVE_PERSON_STATES, type LegalBasis } from '../../shared/constants'
import { ConfirmDialog, NewPersonDialog } from '../components/dialogs'
import { allPages, placeColumns, startView, useCsvExport, useSavedViews } from '../components/views'
import { attempt, legalBasisKey, PEOPLE_COLLECTIONS, STATE_COLORS, stateKey, useCrm, type PersonRow } from '../lib'
import { customFilterChips, customText } from './organizations'

const START = startView({ hidden: ['linkedinUrl', 'source', 'legalBasis', 'createdAt'] })
const PAGE_SIZE = 50

/** `title` and `top` let the start page show this list as the customer list with the setup hint above it. */
export function PeoplePage({ title, top }: { title?: string; top?: ReactNode } = {}) {
  const { t, language, editor, admin } = useCrm()
  const navigate = useNavigate()
  const client = useClient(app)
  const { view, change, reset, menu, dialog } = useSavedViews('people', START)
  const [page, setPage] = useState({ page: 1, pageSize: PAGE_SIZE })
  const [selected, setSelected] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [bulkFormer, setBulkFormer] = useState(false)
  const custom = useCustomFields(app, 'people').fields
  const update = useAction(app, 'updatePerson')
  const former = useAction(app, 'markPersonFormer')
  const exportCsv = useCsvExport()
  const filters = {
    ...(view.query.trim() ? { query: view.query.trim() } : {}),
    ...(view.state ? { state: view.state } : {}),
    ...(view.owner ? { owner: view.owner } : {}),
    ...(Object.values(view.custom).some(Boolean) ? { custom: view.custom } : {}),
  }
  const input = { ...filters, sort: view.sort.key, direction: view.sort.direction, offset: (page.page - 1) * page.pageSize, limit: page.pageSize }
  const { data, loading } = useReadAction<{ rows: PersonRow[]; total: number }>(app, 'listPeopleView', input, { collections: PEOPLE_COLLECTIONS })
  const filtered = Object.keys(filters).length > 0
  const patch = (p: Parameters<typeof change>[0]) => {
    change(p)
    setPage((x) => ({ ...x, page: 1 }))
  }
  const basisOptions = LEGAL_BASES.map((b) => ({ value: b, label: t(legalBasisKey(b)) }))

  const header = [t('name'), t('email'), t('phone'), t('organization'), t('jobTitle'), t('customerNumber'), t('lifecycle'), t('source'), t('legalBasis'), ...custom.map((f) => customFieldLabel(f, language))]
  const csvRow = (p: PersonRow) => [
    p.name,
    p.primaryEmail,
    p.primaryPhone,
    p.organizationName,
    p.jobTitle,
    p.customerNumber,
    t(stateKey(p.state)),
    p.source,
    p.legalBasis ? t(legalBasisKey(p.legalBasis as LegalBasis)) : '',
    ...custom.map((f) => customText(f, (p as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no'))),
  ]
  async function exportAll(ids?: string[]) {
    const rows = ids ? (data?.rows ?? []).filter((p) => ids.includes(p.id)) : await allPages<PersonRow>((offset) => client.action('listPeopleView', { ...filters, sort: view.sort.key, direction: view.sort.direction, offset, limit: 200 }))
    await exportCsv(t('people'), header, rows.map(csvRow))
  }

  const actions = editor ? (
    <Stack direction="horizontal" gap="sm">
      <Menu
        label={t('more')}
        icon="more"
        items={[...(admin ? [{ id: 'import', label: t('importPeople'), icon: 'upload' }] : []), { id: 'export', label: t('exportCsv'), icon: 'download' }]}
        onSelect={(id) => (id === 'import' ? navigate('/import/people') : void attempt(t, () => exportAll()))}
      />
      <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
        {t('newPerson')}
      </Button>
    </Stack>
  ) : undefined

  const dialogs = (
    <>
      {dialog}
      <NewPersonDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/people/${id}`)} />
      <ConfirmDialog
        open={bulkFormer}
        title={t('markFormerTitle')}
        body={t('markFormerManyPeopleBody', { count: selected.length })}
        confirmLabel={t('markFormer')}
        onClose={() => setBulkFormer(false)}
        onConfirm={async () => {
          const ok = await attempt(t, () => former.run({ people: selected }), t('markedFormer'))
          if (ok) setSelected([])
          return ok
        }}
      />
    </>
  )

  if (loading && !data) {
    return (
      <Page title={title ?? t('people')} icon="users" actions={actions} width="wide">
        <Skeleton variant="list" lines={8} />
      </Page>
    )
  }

  if (data && !data.total && !filtered) {
    return (
      <Page title={title ?? t('people')} icon="users" actions={actions}>
        <Stack gap="md">
          {top}
          <EmptyState icon="users" title={t('peopleEmpty')} description={editor ? t('peopleEmptyHint') : t('emptyReaderHint')} />
          {editor ? (
            <Stack direction="horizontal" gap="sm" justify="center" wrap>
              <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
                {t('newPerson')}
              </Button>
              {admin ? (
                <Button icon="upload" onPress={() => navigate('/import/people')}>
                  {t('importPeople')}
                </Button>
              ) : null}
            </Stack>
          ) : null}
        </Stack>
        {dialogs}
      </Page>
    )
  }

  const stateOptions = LIVE_PERSON_STATES.map((s) => ({ value: s, label: t(stateKey(s)) }))
  const base: TableColumn[] = [
    { key: 'name', label: t('name'), sortable: true },
    { key: 'subtitle', label: '', type: 'subtitle' },
    { key: 'primaryEmail', label: t('email'), type: 'email', sortable: true },
    { key: 'primaryPhone', label: t('phone'), type: 'phone', ...(editor ? { editor: { type: 'text' as const } } : {}) },
    { key: 'organizationName', label: t('organization') },
    { key: 'customerNumber', label: t('customerNumber'), sortable: true, width: 'sm' },
    { key: 'state', label: t('lifecycle'), type: 'tag', colors: Object.fromEntries(stateOptions.map((s) => [s.label, STATE_COLORS[s.value] ?? '#6b7280'])) },
    { key: 'owner', label: t('owner'), type: 'person', ...(editor ? { editor: { type: 'person' as const } } : {}) },
    { key: 'linkedinUrl', label: t('linkedin'), type: 'url', ...(editor ? { editor: { type: 'url' as const } } : {}) },
    { key: 'source', label: t('source'), ...(editor ? { editor: { type: 'text' as const } } : {}) },
    { key: 'legalBasis', label: t('legalBasis'), options: basisOptions, ...(editor ? { editor: { type: 'select' as const, options: basisOptions } } : {}) },
    { key: 'createdAt', label: t('createdAt'), type: 'date', sortable: true },
    ...custom.map((f) => ({ key: `$${f.key}`, label: customFieldLabel(f, language) })),
  ]
  const columns = placeColumns(base, view)
  const rows: TableRow[] = (data?.rows ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    subtitle: p.jobTitle ?? null,
    primaryEmail: p.primaryEmail ?? null,
    primaryPhone: p.primaryPhone ?? null,
    organizationName: p.organizationName ?? (p.kind === 'private' ? t('consumer') : null),
    customerNumber: p.customerNumber ?? null,
    state: t(stateKey(p.state)),
    owner: p.owner ?? null,
    linkedinUrl: p.linkedinUrl ?? null,
    source: p.source ?? null,
    legalBasis: p.legalBasis ?? null,
    createdAt: p.createdAt ?? null,
    ...Object.fromEntries(custom.map((f) => [`$${f.key}`, customText(f, (p as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no'))])),
  }))

  return (
    <Page title={title ?? t('people')} icon="users" actions={actions} width="wide">
      <Stack gap="md">
        {top}
        <FilterBar search={view.query} onSearchChange={(v) => patch({ query: v })} searchPlaceholder={t('searchPeople')} onClear={() => { reset(); setPage((x) => ({ ...x, page: 1 })) }}>
          {menu}
          <Filter id="state" label={t('lifecycle')} value={view.state} options={stateOptions} onChange={(v) => patch({ state: String(v ?? '') })} />
          <Filter id="owner" label={t('owner')} kind="person" value={view.owner} onChange={(v) => patch({ owner: String(v ?? '') })} />
          {customFilterChips(custom, view.custom, language, t('yes'), t('no'), (next) => patch({ custom: next }))}
        </FilterBar>
        {admin && selected.length ? (
          <SelectionBar count={selected.length} onClear={() => setSelected([])}>
            <Button icon="archive" onPress={() => setBulkFormer(true)}>
              {t('markFormer')}
            </Button>
            <Button icon="download" onPress={() => void attempt(t, () => exportAll(selected))}>
              {t('exportSelected')}
            </Button>
          </SelectionBar>
        ) : null}
        {!rows.length ? (
          <EmptyState icon="search" title={t('noMatches')} description={t('noMatchesHint')} />
        ) : (
          <Table
            caption={t('peopleCount', { count: data?.total ?? 0 })}
            columns={columns}
            rows={rows}
            rowPath="/people/{id}"
            onRowPress={(id) => navigate(`/people/${id}`)}
            openRowLabel={t('open')}
            {...(admin ? { selectable: true, selected, onSelectionChange: setSelected } : {})}
            sort={view.sort}
            onSortChange={(s) => patch({ sort: s })}
            page={page.page}
            pageSize={page.pageSize}
            total={data?.total ?? 0}
            onPageChange={setPage}
            columnsEditable
            onColumnsChange={(hidden) => change({ hidden })}
            columnsMovable
            onColumnLayoutChange={(layout) => change({ order: layout.order })}
            {...(editor
              ? {
                  onCellChange: ({ rowId, key, value }: { rowId: string; key: string; value: unknown }) =>
                    void attempt(t, () => update.run({ person: rowId, [key]: typeof value === 'string' ? value.trim() || null : (value ?? null) })),
                }
              : {})}
          />
        )}
        <Text tone="muted" size="sm">
          {t('mergedPeopleHidden')}
        </Text>
      </Stack>
      {dialogs}
    </Page>
  )
}
