import { useState } from 'react'
import { useAction, useClient, useCustomFields, useReadAction } from '@openbase/app-sdk/react'
import { customFieldLabel } from '@openbase/app-sdk'
import { Banner, Board, Button, EmptyState, Filter, FilterBar, Menu, Page, SegmentedControl, Skeleton, Stack, Table, useNavigate, type BoardColumn, type TableColumn, type TableRow } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEAL_STATES } from '../../shared/constants'
import { LostReasonDialog, NewDealDialog } from '../components/dialogs'
import { allPages, placeColumns, startView, useCsvExport, useSavedViews } from '../components/views'
import { attempt, DEAL_COLLECTIONS, labelOf, STATE_COLORS, stateKey, useCrm, useSetup, type DealRow, type Stage, type Sum, type Pipeline } from '../lib'
import { customFilterChips, customText } from './organizations'

const START = startView({ layout: 'board', sort: { key: 'closeDate', direction: 'asc' }, hidden: ['personName', 'createdAt'] })
const PAGE_SIZE = 50

type BoardData = {
  pipeline: string
  pipelines: Pipeline[]
  stages: Stage[]
  columns: Array<{ stage: string; count: number; sums: Sum[]; deals: DealRow[] }>
  stray: number
}

const STAGE_STATE = { open: 'started', won: 'completed', lost: 'cancelled' } as const
const STAGE_TONE = { open: 'neutral', won: 'success', lost: 'danger' } as const

/** A move waiting for the lost reason. */
type PendingLoss = { deal: string; pipeline: string; stage: string }

export function DealsPage() {
  const { t, language, editor, admin, money, sums: sumsText } = useCrm()
  const { word } = useSetup()
  const navigate = useNavigate()
  const client = useClient(app)
  const { view, change, reset, menu, dialog } = useSavedViews('deals', START)
  const [page, setPage] = useState({ page: 1, pageSize: PAGE_SIZE })
  const [creating, setCreating] = useState(false)
  const [loss, setLoss] = useState<PendingLoss | null>(null)
  const custom = useCustomFields(app, 'deals').fields
  const move = useAction(app, 'moveDeal')
  const exportCsv = useCsvExport()
  const board = useReadAction<BoardData>(
    app,
    'dealBoard',
    {
      ...(view.pipeline ? { pipeline: view.pipeline } : {}),
      ...(view.query.trim() ? { query: view.query.trim() } : {}),
      ...(view.owner ? { owner: view.owner } : {}),
      ...(Object.values(view.custom).some(Boolean) ? { custom: view.custom } : {}),
    },
    { collections: DEAL_COLLECTIONS },
  )
  const pipelineKey = board.data?.pipeline ?? view.pipeline
  const stages = board.data?.stages ?? []
  const filters = {
    ...(pipelineKey ? { pipeline: pipelineKey } : {}),
    ...(view.query.trim() ? { query: view.query.trim() } : {}),
    ...(view.state ? { state: view.state } : {}),
    ...(view.stage ? { stage: view.stage } : {}),
    ...(view.owner ? { owner: view.owner } : {}),
    ...(Object.values(view.custom).some(Boolean) ? { custom: view.custom } : {}),
  }
  const table = useReadAction<{ rows: DealRow[]; total: number; sums: Sum[] }>(
    app,
    'listDealsView',
    view.layout === 'table' && board.data ? { ...filters, sort: view.sort.key, direction: view.sort.direction, offset: (page.page - 1) * page.pageSize, limit: page.pageSize } : null,
    { collections: DEAL_COLLECTIONS },
  )
  const patch = (p: Parameters<typeof change>[0]) => {
    change(p)
    setPage((x) => ({ ...x, page: 1 }))
  }
  const stageOf = (key: string) => stages.find((s) => s.key === key)
  const stageName = (key: string) => {
    const s = stageOf(key)
    return s ? labelOf(s.labels, language, s.key) : key
  }

  async function moveTo(deal: string, stage: string, lostReason?: string): Promise<boolean> {
    return attempt(t, () => move.run({ deal, pipeline: pipelineKey, stage, ...(lostReason ? { lostReason } : {}) }))
  }
  function requestMove(deal: string, stage: string): Promise<unknown> | undefined {
    if (stageOf(stage)?.kind === 'lost') {
      setLoss({ deal, pipeline: pipelineKey, stage })
      return undefined
    }
    return moveTo(deal, stage).then((ok) => {
      if (!ok) void board.refresh()
    })
  }

  const header = [t('dealTitle'), t('organization'), t('person'), t('stage'), t('amount'), t('currency'), t('closeDate'), t('dealState'), t('lostReason'), ...custom.map((f) => customFieldLabel(f, language))]
  async function exportAll() {
    const rows = await allPages<DealRow>((offset) => client.action('listDealsView', { ...filters, sort: view.sort.key, direction: view.sort.direction, offset, limit: 200 }))
    await exportCsv(
      word('deals'),
      header,
      rows.map((d) => [
        d.title,
        d.organizationName,
        d.personName,
        stageName(d.stage),
        typeof d.amount === 'number' && d.currency ? money(d.amount, d.currency) : '',
        d.currency,
        d.closeDate,
        t(stateKey(d.state)),
        d.lostReason,
        ...custom.map((f) => customText(f, (d as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no'))),
      ]),
    )
  }

  const pipelines = board.data?.pipelines ?? []
  const actions = (
    <Stack direction="horizontal" gap="sm">
      <Menu
        label={t('more')}
        icon="more"
        items={[...(admin ? [{ id: 'import', label: t('importDeals'), icon: 'upload' }, { id: 'pipelines', label: t('editPipelines'), icon: 'settings' }] : []), { id: 'export', label: t('exportCsv'), icon: 'download' }]}
        onSelect={(id) => (id === 'import' ? navigate('/import/deals') : id === 'pipelines' ? navigate('/settings') : void attempt(t, () => exportAll()))}
      />
      {editor ? (
        <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
          {word('newDeal')}
        </Button>
      ) : null}
    </Stack>
  )
  const views = pipelines.length > 1 ? pipelines.map((p) => ({ value: p.key, label: labelOf(p.labels, language, p.key) })) : undefined

  const dialogs = (
    <>
      {dialog}
      <NewDealDialog open={creating} pipeline={pipelineKey} onClose={() => setCreating(false)} onCreated={(id) => navigate(`/deals/${id}`)} />
      <LostReasonDialog
        open={loss !== null}
        onClose={() => {
          setLoss(null)
          void board.refresh()
        }}
        onConfirm={(reason) => (loss ? moveTo(loss.deal, loss.stage, reason) : Promise.resolve(false))}
      />
    </>
  )

  if (board.loading && !board.data) {
    return (
      <Page title={word('deals')} icon="briefcase" actions={actions} width="full">
        <Skeleton variant="list" lines={8} />
      </Page>
    )
  }

  const total = board.data?.columns.reduce((n, c) => n + c.count, 0) ?? 0
  const filtered = Boolean(view.query.trim() || view.owner || Object.values(view.custom).some(Boolean))
  if (board.data && !total && !filtered && view.layout === 'board') {
    return (
      <Page title={word('deals')} icon="briefcase" actions={actions} views={views} view={pipelineKey} onViewChange={(v) => patch({ pipeline: v, stage: '' })}>
        <Stack gap="md">
          <EmptyState icon="briefcase" title={word('dealsEmpty')} description={editor ? word('dealsEmptyHint') : t('emptyReaderHint')} />
          {editor ? (
            <Stack direction="horizontal" gap="sm" justify="center" wrap>
              <Button variant="primary" icon="add" onPress={() => setCreating(true)}>
                {word('newDeal')}
              </Button>
              {admin ? (
                <Button icon="upload" onPress={() => navigate('/import/deals')}>
                  {t('importDeals')}
                </Button>
              ) : null}
            </Stack>
          ) : null}
        </Stack>
        {dialogs}
      </Page>
    )
  }

  const columns: BoardColumn[] = (board.data?.columns ?? []).map((c) => {
    const s = stageOf(c.stage)
    const kind = s?.kind ?? 'open'
    return {
      id: c.stage,
      title: s ? labelOf(s.labels, language, s.key) : c.stage,
      count: c.count,
      hasMore: c.count > c.deals.length,
      state: STAGE_STATE[kind],
      tone: STAGE_TONE[kind],
      ...(c.sums.length ? { calculation: sumsText(c.sums) } : {}),
      cards: c.deals.map((d) => ({
        id: d.id,
        title: d.title,
        caption: [d.organizationName, d.personName].filter(Boolean).join(' · ') || undefined,
        ...(d.owner ? { person: d.owner } : {}),
        ...(d.closeDate ? { date: d.closeDate } : {}),
        ...(typeof d.amount === 'number' && d.currency ? { properties: [{ type: 'text' as const, label: money(d.amount, d.currency), name: t('amount') }] } : {}),
        quiet: kind !== 'open',
      })),
    }
  })

  const stageOptions = stages.map((s) => ({ value: s.key, label: labelOf(s.labels, language, s.key) }))
  const tableColumns: TableColumn[] = [
    { key: 'title', label: t('dealTitle'), sortable: true },
    { key: 'organizationName', label: t('organization') },
    { key: 'personName', label: t('person') },
    { key: 'stage', label: t('stage'), sortable: true, options: stageOptions, ...(editor ? { editor: { type: 'select' as const, options: stageOptions } } : {}) },
    { key: 'amount', label: t('amount'), align: 'end', sortable: true, calculation: { label: t('sum'), value: sumsText(table.data?.sums ?? []) } },
    { key: 'closeDate', label: t('closeDate'), type: 'date', sortable: true, ...(editor ? { editor: { type: 'date' as const } } : {}) },
    { key: 'owner', label: t('owner'), type: 'person', ...(editor ? { editor: { type: 'person' as const } } : {}) },
    { key: 'state', label: t('dealState'), type: 'tag', colors: Object.fromEntries(DEAL_STATES.map((s) => [t(stateKey(s)), STATE_COLORS[s] ?? '#6b7280'])) },
    { key: 'createdAt', label: t('createdAt'), type: 'date', sortable: true },
    ...custom.map((f) => ({ key: `$${f.key}`, label: customFieldLabel(f, language) })),
  ]
  const tableRows: TableRow[] = (table.data?.rows ?? []).map((d) => ({
    id: d.id,
    title: d.title,
    organizationName: d.organizationName,
    personName: d.personName,
    stage: d.stage,
    amount: typeof d.amount === 'number' && d.currency ? money(d.amount, d.currency) : null,
    closeDate: d.closeDate ?? null,
    owner: d.owner ?? null,
    state: t(stateKey(d.state)),
    createdAt: d.createdAt ?? null,
    ...Object.fromEntries(custom.map((f) => [`$${f.key}`, customText(f, (d as Record<string, unknown>)[`$${f.key}`], language, t('yes'), t('no'))])),
  }))
  const dealById = (id: string) => table.data?.rows.find((d) => d.id === id)

  return (
    <Page
      title={word('deals')}
      icon="briefcase"
      actions={actions}
      width={view.layout === 'board' ? 'full' : 'wide'}
      views={views}
      view={pipelineKey}
      onViewChange={(v) => patch({ pipeline: v, stage: '' })}
    >
      <Stack gap="md">
        <FilterBar
          search={view.query}
          onSearchChange={(v) => patch({ query: v })}
          searchPlaceholder={t('searchDeals')}
          onClear={() => {
            reset()
            setPage((x) => ({ ...x, page: 1 }))
          }}
          actions={
            <SegmentedControl
              value={view.layout}
              options={[
                { value: 'board', label: t('layoutBoard'), icon: 'kanban' },
                { value: 'table', label: t('layoutTable'), icon: 'list' },
              ]}
              onChange={(v) => change({ layout: v === 'table' ? 'table' : 'board' })}
            />
          }
        >
          {menu}
          <Filter id="owner" label={t('owner')} kind="person" value={view.owner} onChange={(v) => patch({ owner: String(v ?? '') })} />
          {view.layout === 'table' ? <Filter id="stage" label={t('stage')} value={view.stage} options={stageOptions} onChange={(v) => patch({ stage: String(v ?? '') })} /> : null}
          {view.layout === 'table' ? (
            <Filter id="state" label={t('dealState')} value={view.state} options={DEAL_STATES.map((s) => ({ value: s, label: t(stateKey(s)) }))} onChange={(v) => patch({ state: String(v ?? '') })} />
          ) : null}
          {customFilterChips(custom, view.custom, language, t('yes'), t('no'), (next) => patch({ custom: next }))}
        </FilterBar>
        {board.data?.stray ? <Banner tone="warning">{t('strayDeals', { count: board.data.stray })}</Banner> : null}
        {view.layout === 'board' ? (
          <Board
            label={word('deals')}
            columns={columns}
            disabled={!editor}
            moveLabel={t('moveTo')}
            moreLabel={t('showMore')}
            onMove={({ cardId, to, from }) => (to === from ? undefined : requestMove(cardId, to))}
            onCardPress={(id) => navigate(`/deals/${id}`)}
            onLoadMore={() => change({ layout: 'table' })}
          />
        ) : table.loading && !table.data ? (
          <Skeleton variant="list" lines={8} />
        ) : !tableRows.length ? (
          <EmptyState icon="search" title={t('noMatches')} description={t('noMatchesHint')} />
        ) : (
          <Table
            caption={t('dealsCount', { count: table.data?.total ?? 0 })}
            columns={placeColumns(tableColumns, view)}
            rows={tableRows}
            rowPath="/deals/{id}"
            onRowPress={(id) => navigate(`/deals/${id}`)}
            openRowLabel={t('open')}
            sort={view.sort}
            onSortChange={(s) => patch({ sort: s })}
            page={page.page}
            pageSize={page.pageSize}
            total={table.data?.total ?? 0}
            onPageChange={setPage}
            columnsEditable
            onColumnsChange={(hidden) => change({ hidden })}
            columnsMovable
            onColumnLayoutChange={(layout) => change({ order: layout.order })}
            {...(editor
              ? {
                  onCellChange: ({ rowId, key, value }: { rowId: string; key: string; value: unknown }) => {
                    const deal = dealById(rowId)
                    if (!deal) return
                    if (key === 'stage' && typeof value === 'string') return void requestMove(rowId, value)
                    if (key === 'owner' || key === 'closeDate') void attempt(t, () => move.run({ deal: rowId, stage: deal.stage, [key]: typeof value === 'string' && value ? value : null }))
                  },
                }
              : {})}
          />
        )}
      </Stack>
      {dialogs}
    </Page>
  )
}
