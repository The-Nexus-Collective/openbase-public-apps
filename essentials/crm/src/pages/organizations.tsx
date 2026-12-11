import { useState, type ReactNode } from 'react'
import { useAction, useClient, useCustomFields, useReadAction } from '@openbase/app-sdk/react'
import { customFieldLabel, customFieldOptions, type CustomField } from '@openbase/app-sdk'
import { Button, EmptyState, Filter, FilterBar, Menu, Page, SelectionBar, Skeleton, Stack, Table, Text, useNavigate, type TableColumn, type TableRow } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { LIVE_ORGANIZATION_STATES } from '../../shared/constants'
import { ConfirmDialog, NewOrganizationDialog } from '../components/dialogs'
import { allPages, placeColumns, startView, useCsvExport, useSavedViews } from '../components/views'
import { attempt, ORG_COLLECTIONS, STATE_COLORS, stateKey, useCrm, type Rec } from '../lib'

const START = startView({ hidden: ['website', 'sizeRange', 'createdAt'] })
const PAGE_SIZE = 50

/** The custom choice and yes-or-no fields of a collection, which filter its list. */
export function choiceFields(fields: readonly CustomField[]): CustomField[] {
  return fields.filter((f) => f.type === 'enum' || f.type === 'boolean')
}

export function customFilterChips(fields: readonly CustomField[], picked: Record<string, string>, language: string, yes: string, no: string, onChange: (next: Record<string, string>) => void) {
  return choiceFields(fields).map((f) => (
    <Filter
      key={`custom:${f.key}`}
      id={`custom:${f.key}`}
      label={customFieldLabel(f, language)}
      value={picked[f.key] ?? ''}
      options={
        f.type === 'boolean'
          ? [
              { value: 'true', label: yes },
              { value: 'false', label: no },
            ]
          : customFieldOptions(f)
              .filter((o) => !o.archived)
              .map((o) => ({ value: o.value, label: o.labels?.[language as 'en'] ?? o.label }))
      }
      onChange={(v) => onChange({ ...picked, [f.key]: String(v ?? '') })}
    />
  ))
}

/** A custom field's value as text for a table cell or a CSV file. */
export function customText(f: CustomField, v: unknown, language: string, yes: string, no: string): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'boolean') return v ? yes : no
  if (f.type === 'enum') {
    const o = customFieldOptions(f).find((x) => x.value === v)
    return o ? (o.labels?.[language as 'en'] ?? o.label) : String(v)
  }
  if (f.type === 'money' && v && typeof v === 'object' && 'amount' in v) return String((v as { amount: unknown }).amount)
  return Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? '' : String(v)
}

/** `title` and `top` let the start page show this list as the customer list with the setup hint above it. */
export function OrganizationsPage({ title, top }: { title?: string; top?: ReactNode } = {}) {
  const crm = useCrm()
  const { t, language, editor, admin } = crm
  const navigate = useNavigate()
  const { view, change, reset, menu, dialog } = useSavedViews('organizations', START)
  const [page, setPage] = useState({ page: 1, pageSize: PAGE_SIZE })
  const [selected, setSelected] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [bulkFormer, setBulkFormer] = useState(false)
  const custom = useCustomFields(app, 'organizations').fields
  const update = useAction(app, 'updateOrganization')
  const former = useAction(app, 'markOrganizationFormer')
  const exportCsv = useCsvExport()
  const client = useClient(app)
  const filters = {
    ...(view.query.trim() ? { query: view.query.trim() } : {}),
    ...(view.state ? { state: view.state } : {}),
    ...(view.owner ? { owner: view.owner } : {}),
    ...(view.country.trim() ? { country: view.country.trim().toUpperCase() } : {}),
    ...(view.industry.trim() ? { industry: view.industry.trim() } : {}),
    ...(Object.values(view.custom).some(Boolean) ? { custom: view.custom } : {}),
  }
  const input = { ...filters, sort: view.sort.key, direction: view.sort.direction, offset: (page.page - 1) * page.pageSize, limit: page.pageSize }
  const { data, loading } = useReadAction<{ rows: Rec<'organizations'>[]; total: number }>(app, 'listOrganizationsView', input, { collections: ORG_COLLECTIONS })
  const filtered = Object.keys(filters).length > 0
  const patch = (p: Parameters<typeof change>[0]) => {
    change(p)
    setPage((x) => ({ ...x, page: 1 }))
  }

  const actions = editor ? (
    <Stack direction="horizontal" gap="sm">
      <Menu
        label={t('more')}
        icon="more"
        items={[
          ...(admin ? [{ id: 'import', label: t('importOrganizations'), icon: 'upload' }] : []),
          { id: 'export', label: t('exportCsv'), icon: 'download' },
        ]}
        onSelect={(id) => (id === 'import' ? navigate('/import/organizations') : void attempt(t, () => exportAll()))}
      />
      <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
        {t('newOrganization')}
      </Button>
    </Stack>
  ) : undefined

  const header = [t('name'), t('domain'), t('customerNumber'), t('lifecycle'), t('industry'), t('country'), t('sizeRange'), t('website'), ...custom.map((f) => customFieldLabel(f, language))]
  const csvRow = (o: Rec<'organizations'>) => [o.name, o.primaryDomain, o.customerNumber, t(stateKey(o.state)), o.industry, o.country, o.sizeRange, o.website, ...custom.map((f) => customText(f, (o as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no')))]
  async function exportAll(ids?: string[]) {
    const rows = ids ? (data?.rows ?? []).filter((o) => ids.includes(o.id)) : await allPages<Rec<'organizations'>>((offset) => client.action('listOrganizationsView', { ...filters, sort: view.sort.key, direction: view.sort.direction, offset, limit: 200 }))
    await exportCsv(t('organizations'), header, rows.map(csvRow))
  }

  const dialogs = (
    <>
      {dialog}
      <NewOrganizationDialog open={creating} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/organizations/${id}`)} />
      <ConfirmDialog
        open={bulkFormer}
        title={t('markFormerTitle')}
        body={t('markFormerManyBody', { count: selected.length })}
        confirmLabel={t('markFormer')}
        onClose={() => setBulkFormer(false)}
        onConfirm={async () => {
          const ok = await attempt(t, () => former.run({ organizations: selected }), t('markedFormer'))
          if (ok) setSelected([])
          return ok
        }}
      />
    </>
  )

  if (loading && !data) {
    return (
      <Page title={title ?? t('organizations')} icon="building" actions={actions} width="wide">
        <Skeleton variant="list" lines={8} />
      </Page>
    )
  }

  if (data && !data.total && !filtered) {
    return (
      <Page title={title ?? t('organizations')} icon="building" actions={actions}>
        <Stack gap="md">
          {top}
          <EmptyState icon="building" title={t('organizationsEmpty')} description={editor ? t('organizationsEmptyHint') : t('emptyReaderHint')} />
          {editor ? (
            <Stack direction="horizontal" gap="sm" justify="center" wrap>
              <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
                {t('newOrganization')}
              </Button>
              {admin ? (
                <Button icon="upload" onPress={() => navigate('/import/organizations')}>
                  {t('importOrganizations')}
                </Button>
              ) : null}
            </Stack>
          ) : null}
        </Stack>
        {dialogs}
      </Page>
    )
  }

  const stateOptions = LIVE_ORGANIZATION_STATES.map((s) => ({ value: s, label: t(stateKey(s)) }))
  const base: TableColumn[] = [
    { key: 'name', label: t('name'), sortable: true },
    { key: 'primaryDomain', label: t('domain') },
    { key: 'customerNumber', label: t('customerNumber'), sortable: true, width: 'sm' },
    { key: 'state', label: t('lifecycle'), type: 'tag', colors: Object.fromEntries(stateOptions.map((s) => [s.label, STATE_COLORS[s.value] ?? '#6b7280'])) },
    { key: 'owner', label: t('owner'), type: 'person', ...(editor ? { editor: { type: 'person' as const } } : {}) },
    { key: 'industry', label: t('industry'), sortable: true, ...(editor ? { editor: { type: 'text' as const } } : {}) },
    { key: 'country', label: t('country'), sortable: true, width: 'sm', ...(editor ? { editor: { type: 'text' as const } } : {}) },
    { key: 'sizeRange', label: t('sizeRange'), ...(editor ? { editor: { type: 'text' as const } } : {}) },
    { key: 'website', label: t('website'), type: 'url', ...(editor ? { editor: { type: 'url' as const } } : {}) },
    { key: 'createdAt', label: t('createdAt'), type: 'date', sortable: true },
    ...custom.map((f) => ({ key: `$${f.key}`, label: customFieldLabel(f, language) })),
  ]
  const columns = placeColumns(base, view)
  const rows: TableRow[] = (data?.rows ?? []).map((o) => ({
    id: o.id,
    name: o.name,
    primaryDomain: o.primaryDomain ?? null,
    customerNumber: o.customerNumber ?? null,
    state: t(stateKey(o.state)),
    owner: o.owner ?? null,
    industry: o.industry ?? null,
    country: o.country ?? null,
    sizeRange: o.sizeRange ?? null,
    website: o.website ?? null,
    createdAt: o.createdAt ?? null,
    ...Object.fromEntries(custom.map((f) => [`$${f.key}`, customText(f, (o as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no'))])),
  }))

  return (
    <Page title={title ?? t('organizations')} icon="building" actions={actions} width="wide">
      <Stack gap="md">
        {top}
        <FilterBar search={view.query} onSearchChange={(v) => patch({ query: v })} searchPlaceholder={t('searchOrganizations')} onClear={() => { reset(); setPage((x) => ({ ...x, page: 1 })) }}>
          {menu}
          <Filter id="state" label={t('lifecycle')} value={view.state} options={stateOptions} onChange={(v) => patch({ state: String(v ?? '') })} />
          <Filter id="owner" label={t('owner')} kind="person" value={view.owner} onChange={(v) => patch({ owner: String(v ?? '') })} />
          <Filter id="country" label={t('country')} kind="text" value={view.country} onChange={(v) => patch({ country: String(v ?? '') })} />
          <Filter id="industry" label={t('industry')} kind="text" value={view.industry} onChange={(v) => patch({ industry: String(v ?? '') })} />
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
            caption={t('organizationsCount', { count: data?.total ?? 0 })}
            columns={columns}
            rows={rows}
            rowPath="/organizations/{id}"
            onRowPress={(id) => navigate(`/organizations/${id}`)}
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
                    void attempt(t, () => update.run({ organization: rowId, [key]: typeof value === 'string' ? value.trim() || null : (value ?? null) })),
                }
              : {})}
          />
        )}
        {view.state !== 'former' ? (
          <Text tone="muted" size="sm">
            {t('mergedHidden')}
          </Text>
        ) : null}
      </Stack>
      {dialogs}
    </Page>
  )
}
