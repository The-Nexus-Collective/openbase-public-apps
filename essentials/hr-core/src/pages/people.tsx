import { useEffect, useRef, useState } from 'react'
import { useAction, useClient, useCollection, useCustomFields, useMe, useReadAction } from '@openbase/app-sdk/react'
import type { CustomField } from '@openbase/app-sdk'
import { Button, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, Page, Section, SelectionBar, Skeleton, Stack, Table, Text, TextField, notify, saveFileDialog, useNavigate, usePath, type TableColumn, type TableRow } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { listOf } from '../../shared/views'
import { LISTED_STATES, isGone, type EmployeeState } from '../../shared/hr'
import { BulkDialog } from '../components/bulk'
import { InviteDialog } from '../components/invite'
import { SendManyDialog } from '../components/send-many'
import { GivenOutsideDialog, type OutsideTarget } from '../components/statement'
import { HireDialog } from '../components/hire'
import { PEOPLE_COLLECTIONS, attempt, formatDate, useChoices, useCompanyDay, usePeopleDays, type PeopleResult, type PersonRow, type Rec } from '../hr'
import { disabilityCsv, peopleCsv, type DisabilityRow } from '../export'
import { pluralKey, useT } from '../i18n'
import { ACCOUNT_STATUSES, type AccountStatus } from '../../shared/accounts'
import { disabilityListYear } from '../../shared/sgb9'
import { CSV_TYPE, csvDayName, csvFileName } from '../../shared/table-csv'

const STATE_COLORS: Record<EmployeeState, string> = { joining: '#2563eb', active: '#16a34a', departing: '#d97706', former: '#6b7280', reduced: '#9ca3af', erased: '#9ca3af' }
const ACCOUNT_COLORS: Record<AccountStatus, string> = { none: '#6b7280', guest: '#7c3aed', invited: '#d97706', joined: '#16a34a' }

/** How someone looks at the list: what a saved view keeps. */
type ViewState = {
  query: string
  team: string
  location: string
  state: string
  incomplete: string
  picked: Record<string, string>
  sort: { key: string; direction: 'asc' | 'desc' }
  layout: 'list' | 'table'
  hidden: string[]
  order: string[]
}

const START: ViewState = { query: '', team: '', location: '', state: '', incomplete: '', picked: {}, sort: { key: 'name', direction: 'asc' }, layout: 'list', hidden: ['workEmail', 'since', 'exitDate', 'accountStatus'], order: [] }

/** A saved view as stored, with what it does not say taken from the start. */
function viewState(raw: unknown): ViewState {
  const v = raw && typeof raw === 'object' ? (raw as Partial<ViewState>) : {}
  return { ...START, ...v, picked: { ...(v.picked ?? {}) }, sort: v.sort ?? START.sort, hidden: v.hidden ?? START.hidden, order: v.order ?? [] }
}

/** The filters, sort and layout the address carries, so a link opens the same list. */
function fromAddress(path: string): { view: ViewState; viewId: string | null; given: boolean; onlyView: boolean } {
  const q = new URLSearchParams(path.split('?')[1] ?? '')
  const given = [...q.keys()].length > 0
  const onlyView = given && [...q.keys()].every((k) => k === 'view')
  const [key, direction] = (q.get('sort') ?? '').split(':')
  return {
    given,
    onlyView,
    viewId: q.get('view'),
    view: {
      ...START,
      query: q.get('q') ?? '',
      team: q.get('team') ?? '',
      location: q.get('location') ?? '',
      state: q.get('state') ?? '',
      incomplete: q.get('data') ?? '',
      layout: q.get('layout') === 'table' ? 'table' : 'list',
      sort: key ? { key, direction: direction === 'desc' ? 'desc' : 'asc' } : START.sort,
    },
  }
}

function addressOf(view: ViewState, viewId: string | null): string {
  const q = new URLSearchParams()
  if (viewId) q.set('view', viewId)
  if (view.query.trim()) q.set('q', view.query.trim())
  for (const [k, v] of [['team', view.team], ['location', view.location], ['state', view.state], ['data', view.incomplete]] as const) if (v) q.set(k, v)
  if (view.layout === 'table') q.set('layout', 'table')
  if (view.sort.key !== START.sort.key || view.sort.direction !== START.sort.direction) q.set('sort', `${view.sort.key}:${view.sort.direction}`)
  const text = q.toString()
  return text ? `/?${text}` : '/'
}

export function PeoplePage() {
  const today = useCompanyDay()
  const { t, locale, lang } = useT()
  const navigate = useNavigate()
  const path = usePath()
  const choices = useChoices()
  const { user } = useMe(app)
  const [initial] = useState(() => fromAddress(path))
  const [view, setView] = useState<ViewState>(initial.view)
  const { query, team, location, state, incomplete, picked, sort } = view
  const change = (patch: Partial<ViewState>) => setView((v) => ({ ...v, ...patch }))
  const [viewId, setViewId] = useState<string | null>(initial.viewId)
  // The address follows the list, so copying it shares exactly this list.
  useEffect(() => {
    const next = addressOf(view, viewId)
    if (next !== path) navigate(next, { replace: true })
  }, [view, viewId])
  const [naming, setNaming] = useState(false)
  const saved = useCollection(app, 'peopleViews', { orderBy: { field: 'name' }, limit: 200 })
  // The documents across people keep their views in the same collection.
  const views = { loading: saved.loading, items: saved.items.filter((v) => listOf(v) === 'people') }
  const saveView = useAction(app, 'saveView')
  const deleteView = useAction(app, 'deleteView')
  const [hiring, setHiring] = useState(false)
  // People checked for a change of several at once; HR only.
  const [selected, setSelected] = useState<string[]>([])
  const [bulk, setBulk] = useState<'org' | 'time' | null>(null)
  const [outside, setOutside] = useState<OutsideTarget | null>(null)
  const [inviting, setInviting] = useState(false)
  const [signing, setSigning] = useState(false)
  const personFields = useCustomFields(app, 'employees').fields
  const employmentFields = useCustomFields(app, 'employments').fields
  // Choices and yes-or-no fields the workspace added filter the list, e.g. everyone with a forklift licence.
  const choosable = [...personFields.map((f) => ({ f, on: 'person' as const })), ...employmentFields.map((f) => ({ f, on: 'employment' as const }))].filter(
    ({ f }) => f.type === 'enum' || f.type === 'boolean',
  )
  const filterId = (on: 'person' | 'employment', f: CustomField) => `${on}:${f.key}`
  const filtered = Boolean(query || team || location || state)
  const input = { ...(query.trim() ? { query: query.trim() } : {}), ...(team ? { team } : {}), ...(location ? { location } : {}), ...(state ? { state } : {}) }
  const { data, loading } = useReadAction<PeopleResult>(app, 'listPeople', input, { collections: PEOPLE_COLLECTIONS })
  // HR of the workspace, or of the HR teams the viewer belongs to: listPeople knows both.
  const hr = Boolean(data?.hr)
  const client = useClient(app)

  const shown = views.items.filter((v) => v.shared || v.owner === user?.id)
  const chosen = views.items.find((v) => v.id === viewId) ?? null
  const mayChange = (v: Rec<'peopleViews'> | null) => Boolean(v && (v.owner === user?.id || hr))
  // The default view opens first, once, for whoever has not chosen another.
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || views.loading) return
    opened.current = true
    // A link with its own filters or view wins over the default view.
    if (initial.given) {
      const named = initial.viewId ? views.items.find((v) => v.id === initial.viewId) : null
      // A link naming only a saved view opens it as saved; one with filters keeps those.
      if (named && initial.onlyView) setView(viewState(named.state))
      return
    }
    const fallback = views.items.find((v) => v.isDefault)
    if (fallback) {
      setViewId(fallback.id)
      setView(viewState(fallback.state))
    }
  }, [views.loading, views.items])
  async function onViewMenu(id: string) {
    if (id.startsWith('view:')) {
      const v = views.items.find((x) => x.id === id.slice(5))
      if (v) {
        setViewId(v.id)
        setView(viewState(v.state))
      }
      return
    }
    if (id === 'all') {
      setViewId(null)
      setView(START)
    }
    if (id === 'saveAs') setNaming(true)
    if (id === 'update' && chosen) await attempt(() => saveView.run({ view: chosen.id, state: view }))
    if (id === 'share' && chosen) await attempt(() => saveView.run({ view: chosen.id, shared: !chosen.shared }))
    if (id === 'default' && chosen) await attempt(() => saveView.run({ view: chosen.id, isDefault: !chosen.isDefault }))
    if (id === 'delete' && chosen && (await attempt(() => deleteView.run({ view: chosen.id })))) setViewId(null)
  }
  const viewMenu = (
    <Menu
      label={chosen?.name ?? t('allPeopleView')}
      icon="layers"
      items={[
        { id: 'all', label: t('allPeopleView'), checked: !chosen },
        ...shown.map((v) => ({ id: `view:${v.id}`, label: v.isDefault ? `${v.name} · ${t('defaultView')}` : v.name, checked: v.id === chosen?.id })),
        { type: 'separator' as const },
        { id: 'saveAs', label: t('saveViewAs'), icon: 'add' as const },
        ...(chosen && mayChange(chosen) ? [{ id: 'update', label: t('updateView'), icon: 'save' as const }] : []),
        ...(chosen && hr ? [{ id: 'share', label: t('shareView'), icon: 'users' as const, checked: Boolean(chosen.shared) }] : []),
        ...(chosen && hr ? [{ id: 'default', label: t('makeDefaultView'), icon: 'star' as const, checked: Boolean(chosen.isDefault) }] : []),
        ...(chosen && mayChange(chosen) ? [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }] : []),
      ]}
      onSelect={(id) => void onViewMenu(id)}
    />
  )

  // The rows the list shows, filters included, into a file in the person's drive.
  async function exportRows(rows: readonly PersonRow[]) {
    const target = await saveFileDialog({ name: csvFileName(t('people'), csvDayName(today, locale)) })
    if (!target) return
    const ids = new Set<string>()
    for (const p of rows) {
      for (const [fields, values] of [[personFields, p.custom.person], [employmentFields, p.custom.employment]] as const) {
        for (const f of fields) {
          const v = values[`$${f.key}`]
          if (f.type === 'person' && typeof v === 'string') ids.add(v)
          if (f.type === 'people' && Array.isArray(v)) for (const id of v) ids.add(String(id))
        }
      }
    }
    const named = ids.size ? await client.people({ ids: [...ids].slice(0, 200) }).catch(() => []) : []
    const custom = { person: personFields, employment: employmentFields, names: new Map(named.map((n) => [n.id, n.name])) }
    const ok = await attempt(() => client.files.save(new Blob([peopleCsv(rows, t, locale, custom)], { type: CSV_TYPE }), target))
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }
  const disability = useAction(app, 'disabilityList')
  // The list for the yearly notice under § 163 SGB IX: health data, so only for HR with the personal-details right.
  async function exportDisability() {
    // Before April the list is for the past year, which the report is due for by 31 March.
    const year = disabilityListYear(today)
    const target = await saveFileDialog({ name: csvFileName(t('disabilityReport'), String(year)) })
    if (!target) return
    const ok = await attempt(async () => {
      const list = (await disability.run({ year })) as { people: DisabilityRow[] }
      await client.files.save(new Blob([disabilityCsv(list.people, t, locale)], { type: CSV_TYPE }), target)
    })
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }
  const add = hr ? (
    <Stack direction="horizontal" gap="sm">
      {data?.canPrivate && data.canExport ? (
        <Button icon="download" onPress={() => void exportDisability()}>
          {t('disabilityReport')}
        </Button>
      ) : null}
      {data?.canExport ? (
        <Button icon="download" disabled={!data.people.length} onPress={() => void exportRows(rowsOf(data.people))}>
          {t('exportPeople')}
        </Button>
      ) : null}
      {data?.canImport ? (
        <Button icon="upload" onPress={() => navigate('/import')}>
          {t('importPeople')}
        </Button>
      ) : null}
      <Button variant="primary" icon="add" onPress={() => setHiring(true)}>
        {t('addPerson')}
      </Button>
    </Stack>
  ) : undefined
  // The running employment of each person chosen; people who left take no bulk change.
  const chosenEmployments = (data?.people ?? []).filter((p) => selected.includes(p.id) && p.employment && p.employmentState !== 'left').map((p) => p.employment!)
  const dialog = (
    <>
      <HireDialog open={hiring} onClose={() => setHiring(false)} onHired={(r) => navigate(`/people/${r.employee}`)} />
      <InviteDialog open={inviting} people={selected} onClose={() => setInviting(false)} onDone={() => { setInviting(false); setSelected([]) }} />
      <SendManyDialog open={signing} employments={chosenEmployments} onClose={() => setSigning(false)} />
      <GivenOutsideDialog
        target={outside}
        onClose={(closed) => {
          setOutside(null)
          if (closed !== undefined) setSelected([])
        }}
      />
      <BulkDialog
        open={bulk}
        employments={chosenEmployments}
        onClose={() => setBulk(null)}
        onDone={() => {
          setBulk(null)
          setSelected([])
          void notify({ message: t('bulkDone'), tone: 'success' })
        }}
      />
      <ViewNameDialog
        open={naming}
        onClose={() => setNaming(false)}
        onSave={async (name) => {
          const saved = await saveView.run({ name, state: view })
          setViewId((saved as { id: string }).id)
          setNaming(false)
        }}
      />
    </>
  )

  const date = (d: string | null) => (d ? formatDate(d, locale) : '')
  const columnValue = (p: PersonRow, key: string): string => {
    if (key === 'name') return p.name
    if (key === 'state') return t(`state_${p.state}`)
    if (key === 'accountStatus') return t(`accountStatus_${p.accountStatus}`)
    if (key === 'startDate' || key === 'since' || key === 'exitDate') return p[key] ?? ''
    if (key.startsWith('person:') || key.startsWith('employment:')) {
      const [on, k] = key.split(':') as ['person' | 'employment', string]
      const v = p.custom[on][`$${k}`]
      return v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? t('yes') : t('no')) : String(v)
    }
    const v = (p as unknown as Record<string, unknown>)[key]
    return typeof v === 'string' ? v : ''
  }
  // listPeople sorts by name; another column keeps that order within equal values.
  function rowsOf(all: readonly PersonRow[]): PersonRow[] {
    const matches = (p: PersonRow) =>
      choosable.every(({ f, on }) => {
        const want = picked[filterId(on, f)]
        if (!want) return true
        const v = p.custom[on][`$${f.key}`]
        return f.type === 'boolean' ? (v === true) === (want === 'true') : v === want
      })
    const out = all.filter((p) => (!incomplete || p.issues.length > 0) && matches(p))
    if (sort.key === 'name' && sort.direction === 'asc') return out
    const collator = new Intl.Collator(locale, { numeric: true })
    const key = sort.key === 'start' ? 'startDate' : sort.key === 'team' ? 'teamName' : sort.key
    return out.sort((a, b) => {
      const [x, y] = [columnValue(a, key), columnValue(b, key)]
      if (!x !== !y) return x ? -1 : 1
      return (sort.direction === 'asc' ? 1 : -1) * collator.compare(x, y)
    })
  }

  if (loading && !data) {
    return (
      <Page title={t('people')} icon="users" actions={add}>
        <Skeleton variant="list" lines={6} />
      </Page>
    )
  }

  if (data && !data.total && !filtered) {
    return (
      <Page title={t('people')} icon="users" actions={add}>
        <Stack gap="md">
          {hr ? (
            <>
              <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
              <Stack direction="horizontal" gap="sm" justify="center" wrap>
                <Button variant="primary" icon="add" onPress={() => setHiring(true)}>
                  {t('addFirstPerson')}
                </Button>
                {data.hrLimits ? null : (
                  <Button icon="settings" onPress={() => navigate('/settings')}>
                    {t('setUpFirst')}
                  </Button>
                )}
              </Stack>
            </>
          ) : (
            <EmptyState icon="lock" title={t('notInHr')} description={t('notInHrHint')} />
          )}
        </Stack>
        {dialog}
      </Page>
    )
  }

  const rows = rowsOf(data?.people ?? [])
  const missing = (data?.people ?? []).filter((p) => p.issues.length).length
  const base: TableColumn[] = [
    { key: 'name', label: t('name'), sortable: true },
    { key: 'jobTitle', label: t('jobTitle'), sortable: true },
    { key: 'teamName', label: t('team'), sortable: true },
    { key: 'locationName', label: t('location'), sortable: true },
    { key: 'legalEntityName', label: t('legalEntity'), sortable: true },
    { key: 'state', label: t('state'), type: 'tag', colors: Object.fromEntries(LISTED_STATES.map((s) => [t(`state_${s}`), STATE_COLORS[s]])), sortable: true },
    { key: 'startDate', label: t('startDate'), type: 'date', sortable: true },
    { key: 'since', label: t('seniorityDate'), type: 'date', sortable: true },
    { key: 'exitDate', label: t('exitDate'), type: 'date', sortable: true },
    { key: 'workEmail', label: t('workEmail'), sortable: true },
    { key: 'accountStatus', label: t('accountStatus'), type: 'tag', colors: Object.fromEntries(ACCOUNT_STATUSES.map((s) => [t(`accountStatus_${s}`), ACCOUNT_COLORS[s]])), sortable: true },
    ...personFields.map((f) => ({ key: `person:${f.key}`, label: f.label, sortable: true })),
    ...employmentFields.map((f) => ({ key: `employment:${f.key}`, label: f.label, sortable: true })),
  ]
  const placed = view.order.length ? [...base].sort((a, b) => (view.order.indexOf(a.key) + 1 || 999) - (view.order.indexOf(b.key) + 1 || 999)) : base
  const columns = placed.map((c) => ({ ...c, hidden: c.key !== 'name' && view.hidden.includes(c.key) }))
  const tableRows: TableRow[] = rows.map((p) => ({ id: p.id, ...Object.fromEntries(columns.map((c) => [c.key, columnValue(p, c.key) || null])) }))

  return (
    <Page title={t('people')} icon="users" actions={add} width="wide">
      <Stack gap="md">
        <FilterBar
          search={query}
          onSearchChange={(v) => change({ query: v })}
          searchPlaceholder={t('searchPeople')}
          onClear={() => change({ query: '', team: '', location: '', state: '', incomplete: '', picked: {} })}
        >
          {viewMenu}
          <Filter id="team" label={t('team')} value={team} options={choices.teamOptions} onChange={(v) => change({ team: String(v ?? '') })} />
          <Filter id="location" label={t('location')} value={location} options={choices.locationOptions} onChange={(v) => change({ location: String(v ?? '') })} />
          <Filter id="state" label={t('state')} value={state} options={LISTED_STATES.map((s) => ({ value: s, label: t(`state_${s}`) }))} onChange={(v) => change({ state: String(v ?? '') })} />
          {choosable.map(({ f, on }) => (
            <Filter
              key={filterId(on, f)}
              id={filterId(on, f)}
              label={f.label}
              value={picked[filterId(on, f)] ?? ''}
              options={
                f.type === 'boolean'
                  ? [
                      { value: 'true', label: t('yes') },
                      { value: 'false', label: t('no') },
                    ]
                  : (f.values ?? []).map((v) => ({ value: v, label: v }))
              }
              onChange={(v) => change({ picked: { ...picked, [filterId(on, f)]: String(v ?? '') } })}
            />
          ))}
          {hr ? <Filter id="incomplete" label={t('dataFilter')} value={incomplete} options={[{ value: 'yes', label: t('incomplete') }]} onChange={(v) => change({ incomplete: String(v ?? '') })} /> : null}
          <Filter
            id="sort"
            label={t('sortBy')}
            value={sort.key === 'start' || sort.key === 'team' ? sort.key : ''}
            options={[
              { value: 'start', label: t('sort_start') },
              { value: 'team', label: t('sort_team') },
            ]}
            onChange={(v) => change({ sort: v === 'start' ? { key: 'start', direction: 'desc' } : v === 'team' ? { key: 'team', direction: 'asc' } : START.sort })}
          />
          <Filter
            id="layout"
            label={t('layout')}
            value={view.layout === 'table' ? 'table' : ''}
            options={[{ value: 'table', label: t('layout_table') }]}
            onChange={(v) => change({ layout: v === 'table' ? 'table' : 'list' })}
          />
        </FilterBar>
        {!hr && data?.mine ? <Text tone="muted">{t('youSee')}</Text> : null}
        <Text tone="muted" size="sm">
          {t(pluralKey(lang, 'peopleCount', data?.total ?? 0), { n: data?.total ?? 0 })}
          {hr && missing ? ` · ${t('incompleteCount', { n: missing })}` : ''}
        </Text>
        {view.layout === 'list' ? (
          <>
            <Birthdays />
            <Anniversaries rows={data?.people ?? []} />
          </>
        ) : null}
        {hr && selected.length ? (
          <SelectionBar count={selected.length} onClear={() => setSelected([])}>
            <Button icon="edit" onPress={() => setBulk('org')}>
              {t('bulkOrgChange')}
            </Button>
            <Button icon="mail" onPress={() => setInviting(true)}>
              {t('bulkInvite')}
            </Button>
            <Button icon="clock" onPress={() => setBulk('time')}>
              {t('bulkWorkingTime')}
            </Button>
            <Button icon="edit" onPress={() => setSigning(true)}>
              {t('sendToSign')}
            </Button>
            {chosenEmployments.length ? (
              <Button icon="check" onPress={() => setOutside({ employments: chosenEmployments })}>
                {t('tc_outsideMany')}
              </Button>
            ) : null}
            {data?.canExport ? (
              <Button icon="download" onPress={() => void exportRows(rows.filter((p) => selected.includes(p.id)))}>
                {t('exportSelected')}
              </Button>
            ) : null}
          </SelectionBar>
        ) : null}
        {!rows.length ? (
          <EmptyState icon="search" title={t('noMatches')} />
        ) : view.layout === 'table' ? (
          <Table
            columns={columns}
            rows={tableRows}
            rowPath="/people/{id}"
            onRowPress={(id) => navigate(`/people/${id}`)}
            {...(hr ? { selectable: true, selected, onSelectionChange: setSelected } : {})}
            sort={{ key: sort.key === 'start' ? 'startDate' : sort.key === 'team' ? 'teamName' : sort.key, direction: sort.direction }}
            onSortChange={(s) => change({ sort: s })}
            columnsEditable
            onColumnsChange={(hidden) => change({ hidden })}
            columnsMovable
            onColumnLayoutChange={(layout) => change({ order: layout.order })}
          />
        ) : (
          <List>
            {rows.map((p) => (
              // The picture of the linked Openbase account, which the OS keeps; the initials without an account.
              <ListItem
                key={p.id}
                {...(p.account ? { person: p.account } : { avatar: { name: p.name } })}
                title={p.name}
                subtitle={[p.jobTitle, p.teamName].filter(Boolean).join(' · ') || undefined}
                meta={p.startDate ? t('fromDate', { date: date(p.startDate) }) : undefined}
                properties={[
                  ...(p.locationName ? [{ type: 'text' as const, label: p.locationName, icon: 'map-pin', name: t('location') }] : []),
                  { type: 'tag' as const, label: t(`state_${p.state}`), color: STATE_COLORS[p.state], name: t('state') },
                  ...(p.issues.length ? [{ type: 'tag' as const, label: t('incomplete'), color: '#dc2626', name: p.issues.map((i) => t(`issue_${i}`)).join(', ') }] : []),
                ]}
                path={`/people/${p.id}`}
                onPress={() => navigate(`/people/${p.id}`)}
                {...(hr ? { selectable: true, checked: selected.includes(p.id), onCheckChange: (on: boolean) => setSelected((x) => (on ? [...x, p.id] : x.filter((id) => id !== p.id))) } : {})}
              />
            ))}
          </List>
        )}
        {isGone(state) ? null : <Text tone="muted" size="sm">{t('formerHidden')}</Text>}
      </Stack>
      {dialog}
    </Page>
  )
}

export function ViewNameDialog({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const { t } = useT()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setName('')
  }, [open])
  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    await attempt(() => onSave(name.trim()))
    setBusy(false)
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('saveViewAs')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!name.trim()} loading={busy}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} placeholder={t('viewNameExample')} onChange={setName} required autoFocus />
      </Form>
    </Dialog>
  )
}

/** Work anniversaries in the next 30 days among the people the viewer sees, counted from the seniority date. */
function Anniversaries({ rows }: { rows: readonly PersonRow[] }) {
  const dayOf = usePeopleDays()
  const { t, locale } = useT()
  const upcoming = rows
    .filter((p) => p.since && !isGone(p.state))
    .map((p) => {
      const today = new Date(`${dayOf(p.id)}T00:00:00Z`)
      const [y, m, d] = p.since!.split('-').map(Number) as [number, number, number]
      let next = new Date(Date.UTC(today.getUTCFullYear(), m - 1, d))
      if (next < today) next = new Date(Date.UTC(today.getUTCFullYear() + 1, m - 1, d))
      return { p, next, years: next.getUTCFullYear() - y, days: Math.round((next.getTime() - today.getTime()) / 86_400_000) }
    })
    .filter((a) => a.years >= 1 && a.days <= 30)
    .sort((a, b) => a.days - b.days)
    .slice(0, 8)
  if (!upcoming.length) return null
  const day = (d: Date) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d)
  const years = (n: number) => new Intl.NumberFormat(locale, { style: 'unit', unit: 'year', unitDisplay: 'long' }).format(n)
  return (
    <Section title={t('anniversariesTitle')} description={t('anniversariesHint')}>
      <List>
        {upcoming.map((a) => (
          <ListItem
            key={a.p.id}
            {...(a.p.account ? { person: a.p.account } : { avatar: { name: a.p.name } })}
            title={a.p.name}
            subtitle={`${day(a.next)} · ${years(a.years)}`}
            meta={a.days === 0 ? t('todayLabel') : undefined}
          />
        ))}
      </List>
    </Section>
  )
}

function Birthdays() {
  const companyToday = useCompanyDay()
  const { t, locale } = useT()
  const shown = useCollection(app, 'birthdays', { limit: 500 })
  const today = new Date(`${companyToday}T00:00:00Z`)
  const upcoming = shown.items
    .map((b) => {
      const [m, d] = b.monthDay.split('-').map(Number) as [number, number]
      let next = new Date(Date.UTC(today.getUTCFullYear(), m - 1, d))
      if (next < today) next = new Date(Date.UTC(today.getUTCFullYear() + 1, m - 1, d))
      return { ...b, next, days: Math.round((next.getTime() - today.getTime()) / 86_400_000) }
    })
    .filter((b) => b.days <= 30)
    .sort((a, b) => a.days - b.days)
    .slice(0, 8)
  if (!upcoming.length) return null
  const day = (d: Date) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d)
  return (
    <Section title={t('birthdaysTitle')} description={t('birthdaysHint')}>
      <List>
        {upcoming.map((b) => (
          <ListItem key={b.id} person={b.person} title={day(b.next)} meta={b.days === 0 ? t('todayLabel') : undefined} />
        ))}
      </List>
    </Section>
  )
}
