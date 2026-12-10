import { useEffect, useMemo, useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Dialog, EmptyState, Filter, FilterBar, Form, List, ListItem, Menu, Page, Section, SegmentedControl, Select, Skeleton, Stack, Switch, Table, Text, TextField, notify, saveFileDialog, useNavigate, usePath } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { RELATIONSHIPS } from '../../shared/hr'
import { allCards, peopleChart, spotlight, teamChart, type ChartPerson, type ChartPlaceholder, type ChartTeam } from '../../shared/org-tree'
import type { ChartMessage, ChartProps } from '../canvas/chart'
import { PEOPLE_COLLECTIONS, attempt, bytesOfDataUrl, formatDate, teamPaths, useChoices, useCompanyDay, type PeopleResult } from '../hr'
import { useT } from '../i18n'
import { picked, shown } from '../select'

type Planned = { id: string; team: string; validFrom: string; name: string; parent: string | null; lead: string | null }
type Chart = { date: string; people: ChartPerson[]; teams: ChartTeam[]; placeholders: ChartPlaceholder[]; locations: { id: string; name: string }[]; planned: Planned[]; hr: boolean }

const CHART_COLLECTIONS = ['directory', 'teams', 'locations', 'chartPlaceholders', 'teamChanges', 'employments', 'orgAssignments'] as const

/** What the chart shows, kept in the address so a link opens the same chart. */
type ChartState = { by: 'people' | 'teams'; q: string; team: string; location: string; focus: string; date: string; fields: string }

function stateOf(path: string): ChartState {
  const q = new URLSearchParams(path.split('?')[1] ?? '')
  return { by: q.get('by') === 'teams' ? 'teams' : 'people', q: q.get('q') ?? '', team: q.get('team') ?? '', location: q.get('location') ?? '', focus: q.get('person') ?? q.get('focus') ?? '', date: q.get('date') ?? '', fields: q.get('fields') ?? 'jobTitle,team' }
}

function pathOf(s: ChartState): string {
  const q = new URLSearchParams()
  if (s.by === 'teams') q.set('by', 'teams')
  for (const k of ['q', 'team', 'location', 'focus', 'date'] as const) if (s[k]) q.set(k, s[k])
  if (s.fields !== 'jobTitle,team') q.set('fields', s.fields)
  const text = q.toString()
  return text ? `/org?${text}` : '/org'
}

export function OrgPage() {
  const today = useCompanyDay()
  const { t, locale } = useT()
  const navigate = useNavigate()
  const path = usePath()
  const client = useClient(app)
  const [state, setState] = useState<ChartState>(() => stateOf(path))
  const change = (patch: Partial<ChartState>) =>
    setState((s) => {
      const next = { ...s, ...patch }
      navigate(pathOf(next), { replace: true })
      return next
    })
  const { data, loading } = useReadAction<Chart>(app, 'orgChart', state.date ? { date: state.date } : {}, { collections: [...CHART_COLLECTIONS] })
  // Everyone sees the whole chart; a person's page opens only for those the viewer may see.
  const visible = useReadAction<PeopleResult>(app, 'listPeople', {}, { collections: [...PEOPLE_COLLECTIONS] })
  const mayOpen = new Set((visible.data?.people ?? []).map((p) => p.id))
  const [exportRequest, setExportRequest] = useState(0)
  const [placeholder, setPlaceholder] = useState<ChartPlaceholder | 'new' | null>(null)
  const [planning, setPlanning] = useState<Planned | 'new' | null>(null)
  const removePlaceholder = useAction(app, 'deletePlaceholder')
  const cancelPlan = useAction(app, 'cancelTeamChange')

  const teams = data?.teams ?? []
  const people = data?.people ?? []
  const fields = new Set(state.fields.split(',').filter(Boolean))
  const tree = useMemo(() => (state.by === 'teams' ? teamChart(teams, people, data?.placeholders ?? []) : peopleChart(people, data?.placeholders ?? [])), [data, state.by])
  const shown = state.focus ? spotlight(tree, state.focus) : tree
  const cards = allCards(shown)
  const query = state.q.trim().toLocaleLowerCase(locale)
  const teamNames = Object.fromEntries(teams.map((x) => [x.id, x.name]))
  const locationNames = Object.fromEntries((data?.locations ?? []).map((l) => [l.id, l.name]))
  const subTeams = (root: string) => {
    const out = new Set([root])
    for (let grew = true; grew; ) {
      grew = false
      for (const x of teams) if (x.parent && out.has(x.parent) && !out.has(x.id)) out.add(x.id) && (grew = true)
    }
    return out
  }
  const inTeam = state.team ? subTeams(state.team) : null
  const highlight = query || inTeam || state.location
    ? cards
        .filter((c) => (!query || [c.title, c.jobTitle ?? ''].some((x) => x.toLocaleLowerCase(locale).includes(query))) && (!inTeam || (c.team && inTeam.has(c.team))) && (!state.location || c.location === state.location))
        .map((c) => c.id)
    : []
  const focused = state.focus ? (cards.find((c) => c.id === state.focus) ?? null) : null

  // The address of the page, as it changes when the person shares it.
  useEffect(() => {
    if (path.startsWith('/org')) setState(stateOf(path))
  }, [path])

  async function onMessage(m: ChartMessage) {
    if (m.type === 'select') {
      change({ focus: state.focus === m.id ? '' : m.id })
      return
    }
    if (m.type === 'exportFailed') {
      void notify({ message: t('exportFailed'), tone: 'danger' })
      return
    }
    const target = await saveFileDialog({ name: `${t('orgChart')} ${data?.date ?? today}.png` })
    if (!target) return
    const blob = new Blob([bytesOfDataUrl(m.png)], { type: 'image/png' })
    if (await attempt(() => client.files.save(blob, target))) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }

  const props: ChartProps = {
    cards: shown,
    highlight,
    focus: state.focus || null,
    show: { jobTitle: fields.has('jobTitle'), team: fields.has('team'), location: fields.has('location') },
    names: { teams: teamNames, locations: locationNames },
    labels: {
      open: t('openPosition'),
      placeholder: t('placeholder'),
      members: t('membersCount'),
      zoomIn: t('zoomIn'),
      zoomOut: t('zoomOut'),
      fit: t('fitChart'),
      relationship: Object.fromEntries(RELATIONSHIPS.map((r) => [r, t(`rel_${r}`)])),
    },
    exportRequest,
  }

  const actions = (
    <Stack direction="horizontal" gap="sm">
      <Button icon="share" share={{ path: pathOf(state), title: t('orgChart') }}>
        {t('shareLink')}
      </Button>
      <Button icon="download" disabled={!cards.length} onPress={() => setExportRequest((n) => n + 1)}>
        {t('exportImage')}
      </Button>
    </Stack>
  )

  return (
    <Page title={t('orgChart')} icon="users" actions={actions} width="wide">
      <Stack gap="md">
        <FilterBar search={state.q} onSearchChange={(q) => change({ q })} searchPlaceholder={t('searchChart')} onClear={() => change({ q: '', team: '', location: '', focus: '' })}>
          <SegmentedControl
            label={t('orgChartBy')}
            value={state.by}
            options={[
              { value: 'people', label: t('byPeople') },
              { value: 'teams', label: t('byTeams') },
            ]}
            onChange={(v) => change({ by: v === 'teams' ? 'teams' : 'people', focus: '' })}
          />
          <Filter id="team" label={t('team')} value={state.team} options={teamPaths(teams.map((x) => ({ id: x.id, name: x.name, parent: x.parent })))} onChange={(v) => change({ team: String(v ?? '') })} />
          <Filter id="location" label={t('location')} value={state.location} options={(data?.locations ?? []).map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => change({ location: String(v ?? '') })} />
          <Menu
            label={t('onCards')}
            icon="sliders"
            items={(['jobTitle', 'team', 'location'] as const).map((k) => ({ id: k, label: t(k), checked: fields.has(k) }))}
            onSelect={(k) => change({ fields: [...(['jobTitle', 'team', 'location'] as const)].filter((x) => (x === k ? !fields.has(x) : fields.has(x))).join(',') })}
          />
          {data?.hr ? <TextField label={t('chartOn')} type="date" value={state.date || data.date} onChange={(d) => change({ date: d && d !== today ? d : '' })} /> : null}
        </FilterBar>
        {state.date && data ? <Banner tone="info" title={t('chartOnDate', { date: formatDate(data.date, locale) })} /> : null}
        {focused ? (
          <Banner tone="neutral" title={t('spotlightOn', { name: focused.title })}>
            <Stack direction="horizontal" gap="sm">
              {focused.kind === 'person' && focused.person && mayOpen.has(focused.person) ? (
                <Button size="sm" icon="user" onPress={() => navigate(`/people/${focused.person}`)}>
                  {t('openProfile')}
                </Button>
              ) : null}
              <Button size="sm" onPress={() => change({ focus: '' })}>
                {t('showEveryone')}
              </Button>
            </Stack>
          </Banner>
        ) : null}
        {loading && !data ? (
          <Skeleton lines={8} />
        ) : cards.length ? (
          <Canvas<ChartProps, ChartMessage> entry="orgChart" height={620} label={t('orgChart')} props={props} onMessage={(m) => void onMessage(m)} />
        ) : (
          <EmptyState icon="users" title={t('noOrgChart')} />
        )}
        <Text tone="muted" size="sm">
          {t('orgChartHint')}
        </Text>
        {data?.hr ? (
          <>
            <Section
              title={t('placeholders')}
              description={t('placeholdersHint')}
              actions={
                <Button icon="add" onPress={() => setPlaceholder('new')}>
                  {t('newPlaceholder')}
                </Button>
              }
            >
              {data.placeholders.length ? (
                <Table
                  columns={[
                    { key: 'title', label: t('placeholderTitle') },
                    { key: 'kind', label: t('kind') },
                    { key: 'team', label: t('team') },
                    { key: 'manager', label: t('manager') },
                  ]}
                  rows={data.placeholders.map((x) => ({
                    id: x.id,
                    title: x.title,
                    kind: x.open ? t('openPosition') : t('placeholder'),
                    team: x.team ? (teamNames[x.team] ?? '') : '',
                    manager: x.manager ? (people.find((p) => p.id === x.manager)?.name ?? '') : '',
                  }))}
                  onRowPress={(id) => setPlaceholder(data.placeholders.find((x) => x.id === id) ?? null)}
                  rowMenu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }]}
                  onRowAction={({ rowId }) => void attempt(() => removePlaceholder.run({ placeholder: rowId }))}
                />
              ) : (
                <EmptyState icon="briefcase" title={t('noPlaceholders')} />
              )}
            </Section>
            <Section
              title={t('plannedRestructuring')}
              description={t('plannedRestructuringHint')}
              actions={
                <Button icon="add" disabled={!teams.length} onPress={() => setPlanning('new')}>
                  {t('planTeamChange')}
                </Button>
              }
            >
              {data.planned.length ? (
                <Table
                  columns={[
                    { key: 'from', label: t('validFrom') },
                    { key: 'name', label: t('team') },
                    { key: 'parent', label: t('partOf') },
                    { key: 'lead', label: t('lead') },
                  ]}
                  rows={[...data.planned]
                    .sort((a, b) => a.validFrom.localeCompare(b.validFrom))
                    .map((c) => ({
                      id: c.id,
                      from: formatDate(c.validFrom, locale),
                      name: c.name,
                      parent: c.parent ? (teamNames[c.parent] ?? '') : t('topLevel'),
                      lead: c.lead ? (people.find((p) => p.id === c.lead)?.name ?? '') : '',
                    }))}
                  // Pressing a planned change shows the chart on its day.
                  onRowPress={(id) => {
                    const c = data.planned.find((x) => x.id === id)
                    if (c) change({ date: c.validFrom, by: 'teams' })
                  }}
                  rowMenu={[{ id: 'cancel', label: t('cancelPlanned'), icon: 'trash', tone: 'danger' }]}
                  onRowAction={({ rowId }) => void attempt(() => cancelPlan.run({ change: rowId }))}
                />
              ) : (
                <EmptyState icon="calendar" title={t('noPlannedRestructuring')} />
              )}
            </Section>
          </>
        ) : null}
      </Stack>
      {data?.hr ? (
        <>
          <PlaceholderDialog placeholder={placeholder} teams={teams} people={people} onClose={() => setPlaceholder(null)} />
          <TeamChangeDialog open={planning !== null} teams={teams} onClose={() => setPlanning(null)} />
        </>
      ) : null}
    </Page>
  )
}

function PlaceholderDialog({ placeholder, teams, people, onClose }: { placeholder: ChartPlaceholder | 'new' | null; teams: readonly ChartTeam[]; people: readonly ChartPerson[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'savePlaceholder')
  const existing = placeholder && placeholder !== 'new' ? placeholder : null
  const [form, setForm] = useState({ title: '', open: true, manager: '', team: '', note: '' })
  useEffect(() => {
    setForm({ title: existing?.title ?? '', open: existing?.open ?? true, manager: existing?.manager ?? '', team: existing?.team ?? '', note: existing?.note ?? '' })
    // Filled when another placeholder is opened.
  }, [placeholder === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    const ok = await attempt(() => save.run({ ...(existing ? { placeholder: existing.id } : {}), title: form.title.trim(), open: form.open, manager: form.manager || null, team: form.team || null, note: form.note.trim() || null }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open={placeholder !== null}
      size="sm"
      title={existing ? existing.title : t('newPlaceholder')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.title.trim()} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('placeholderTitle')} value={form.title} placeholder={t('placeholderExample')} onChange={(title) => setForm((f) => ({ ...f, title }))} required />
          <Switch label={t('openPosition')} description={t('openPositionHint')} checked={form.open} onChange={(open) => setForm((f) => ({ ...f, open }))} />
          <Select label={t('manager')} value={form.manager} searchable placeholder={t('none')} options={[{ value: '', label: t('none') }, ...people.map((p) => ({ value: p.id, label: p.name }))]} onChange={(manager) => setForm((f) => ({ ...f, manager }))} />
          <Select label={t('team')} value={shown(form.team)} options={[{ value: shown(''), label: t('none') }, ...teamPaths(teams.map((x) => ({ id: x.id, name: x.name, parent: x.parent })))]} onChange={(team) => setForm((f) => ({ ...f, team: picked(team) }))} />
          <TextField label={t('note')} value={form.note} multiline onChange={(note) => setForm((f) => ({ ...f, note }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function TeamChangeDialog({ open, teams, onClose }: { open: boolean; teams: readonly ChartTeam[]; onClose: () => void }) {
  const today = useCompanyDay()
  const { t } = useT()
  const plan = useAction(app, 'planTeamChange')
  const choices = useChoices()
  const [form, setForm] = useState({ team: '', validFrom: '', name: '', parent: '', lead: '' })
  useEffect(() => {
    if (open) setForm({ team: '', validFrom: '', name: '', parent: '', lead: '' })
  }, [open])
  const chosen = teams.find((x) => x.id === form.team)
  const pickTeam = (id: string) => {
    const x = teams.find((y) => y.id === id)
    setForm((f) => ({ ...f, team: id, name: x?.name ?? '', parent: x?.parent ?? '', lead: x?.lead ?? '' }))
  }
  async function submit() {
    const ok = await attempt(() => plan.run({ team: form.team, validFrom: form.validFrom, name: form.name.trim(), parent: form.parent || null, lead: form.lead || null }))
    if (ok) onClose()
  }
  const paths = teamPaths(teams.map((x) => ({ id: x.id, name: x.name, parent: x.parent })))
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('planTeamChange')}
      description={t('planTeamChangeHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.team || !form.validFrom || form.validFrom <= today || !form.name.trim()} loading={plan.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('team')} value={form.team} searchable placeholder={t('choose')} options={paths} onChange={pickTeam} />
          <TextField label={t('validFrom')} type="date" value={form.validFrom} onChange={(validFrom) => setForm((f) => ({ ...f, validFrom }))} required />
          {chosen ? (
            <>
              <TextField label={t('name')} value={form.name} onChange={(name) => setForm((f) => ({ ...f, name }))} required />
              <Select label={t('partOf')} value={shown(form.parent)} options={[{ value: shown(''), label: t('topLevel') }, ...paths.filter((o) => o.value !== form.team)]} onChange={(parent) => setForm((f) => ({ ...f, parent: picked(parent) }))} />
              <Select label={t('lead')} value={form.lead} searchable placeholder={t('none')} options={[{ value: '', label: t('none') }, ...choices.peopleOptions]} onChange={(lead) => setForm((f) => ({ ...f, lead }))} />
            </>
          ) : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
