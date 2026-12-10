import { Fragment, useEffect, useMemo, useState } from 'react'
import { useAction, useClient, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Banner,
  Button,
  Chart,
  Checkbox,
  Dialog,
  EmptyState,
  Filter,
  FilterBar,
  Form,
  Grid,
  Menu,
  Page,
  PeopleField,
  Section,
  Select,
  Skeleton,
  Stat,
  Table,
  Text,
  TextField,
  notify,
  saveFileDialog,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CHANGE_KINDS, DIMENSIONS, type ChangeKind, type Dimension } from '../../shared/analytics'
import { isDate } from '../../shared/dates'
import { AHEAD, DEFAULT_AHEAD, type Ahead } from '../../shared/birthdays'
import { GENDER_GROUPINGS } from '../../shared/gender'
import { CSV_TYPE, csvFileName } from '../../shared/table-csv'
import { cleanSettings, genderGroupingOf, PAY_TEMPLATES, PERIODS, REPORT_KINDS, TEMPLATES, type Period, type ReportKind, type ReportSettings, type TemplateKey } from '../../shared/reports'
import {
  birthdaysCsv,
  changesCsv,
  genderCsv,
  groupsCsv,
  hasPay,
  snapshotCsv,
  trendCsv,
  type BirthdaysResult,
  type ChangesResult,
  type GenderResult,
  type SnapshotResult,
  type TrendResult,
} from '../csv'
import { Filters, filterInput, useOptions } from '../filters'
import { Help } from '../help'
import { birthdayLabel, changeLabel, describeChange, exitLabel, genderCount, numbers, reasonLabel, relationshipLabel, valueLabel } from '../format'
import { useHrNames } from '../hr-names'
import { useT, type Key, type T } from '../i18n'
import { useToday } from '../today'

const ACTION: Record<ReportKind, string> = { snapshot: 'headcountOn', trend: 'turnoverOver', changes: 'changeReport', birthdays: 'birthdaysAhead', gender: 'genderFigures' }

type Base = { kind: ReportKind; settings: ReportSettings; template: TemplateKey | null; saved: { id: string; name: string; owner: string; sharedWith: string[] } | null }

const isTemplate = (id: string): id is TemplateKey => Object.hasOwn(TEMPLATES, id)

/** What a report asks the server for: the day or the timeframe, grouping or kinds of change, and the filters; without a day the server takes today in the company's zone. */
function inputOf(kind: ReportKind, s: ReportSettings): Record<string, unknown> {
  if (kind === 'gender') {
    const groupBy = genderGroupingOf(s.groupBy)
    return { ...(groupBy ? { groupBy } : {}), ...(s.showPay ? { showPay: true } : {}) }
  }
  const filter = filterInput(s.filter ?? {})
  if (kind === 'birthdays') return { ahead: s.ahead ?? DEFAULT_AHEAD, ...filter }
  if (kind === 'snapshot') return { ...(s.date ? { date: s.date } : {}), ...(s.groupBy ? { groupBy: s.groupBy } : {}), ...(s.showPay ? { showPay: true } : {}), ...filter }
  const period = s.period ?? 'last12Months'
  const range = period === 'custom' ? { ...(s.from ? { from: s.from } : {}), ...(s.until ? { until: s.until } : {}) } : {}
  return { period, ...range, ...(kind === 'changes' && s.kinds?.length ? { kinds: s.kinds } : {}), ...filter }
}

export function ReportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const id = params.id ?? ''
  const { items, loading } = useCollection(app, 'reports', { limit: 200 })
  const base = useMemo<Base | null>(() => {
    if (isTemplate(id)) return { kind: TEMPLATES[id].kind, settings: cleanSettings(TEMPLATES[id].settings), template: id, saved: null }
    const r = items.find((x) => x.id === id)
    return r ? { kind: r.kind, settings: cleanSettings(r.settings), template: (r.template && isTemplate(r.template) ? r.template : null), saved: { id: r.id, name: r.name, owner: r.owner, sharedWith: r.sharedWith ?? [] } } : null
  }, [id, items])
  const options = useOptions()
  if (options?.onlySelf) {
    return (
      <Page title={t('report')} breadcrumbs={[{ label: t('allReports'), path: '/reports' }]}>
        <EmptyState icon="chart" title={t('nothingToSee')} description={t('onlySelfHint')} />
      </Page>
    )
  }
  if (!base) {
    return (
      <Page title={t('report')} breadcrumbs={[{ label: t('allReports'), path: '/reports' }]}>
        {loading ? <Skeleton lines={6} /> : <EmptyState icon="chart" title={t('notFound')} description={t('notFoundHint')} />}
      </Page>
    )
  }
  return <Report key={`${id}:${base.saved ? 'saved' : 'template'}`} base={base} />
}

function Report({ base }: { base: Base }) {
  const named = useHrNames()
  const { t, locale } = useT()
  const f = numbers(locale)
  const navigate = useNavigate()
  const client = useClient(app)
  const me = useMe(app).user?.id ?? null
  const today = useToday()
  const [kind, setKind] = useState<ReportKind>(base.kind)
  const [settings, setSettings] = useState<ReportSettings>(base.settings)
  const [dialog, setDialog] = useState<null | 'save' | 'saveNew' | 'delete'>(null)
  const save = useAction<{ id: string; name: string }>(app, 'saveReport')
  const remove = useAction(app, 'deleteReport')
  // Only a change of this report itself (saved here or elsewhere) replaces what the person set; other reports changing does not.
  const baseKey = JSON.stringify([base.kind, base.settings])
  useEffect(() => {
    setKind(base.kind)
    setSettings(base.settings)
  }, [baseKey])

  const input = inputOf(kind, settings)
  const { data, loading, error, refresh } = useReadAction<SnapshotResult | TrendResult | ChangesResult | BirthdaysResult | GenderResult>(app, ACTION[kind], input, { collections: [] })
  const result =
    data && 'people' in data && kind === 'snapshot'
      ? data
      : data && 'months' in data && kind === 'trend'
        ? data
        : data && 'changes' in data && kind === 'changes'
          ? data
          : data && 'birthdays' in data && kind === 'birthdays'
            ? data
            : data && 'company' in data && kind === 'gender'
              ? data
              : null
  const mine = !base.saved || base.saved.owner === me
  // A template's name and its pay notice hold for its own kind only; switched to another kind, the page is named after that kind.
  const ownKind = kind === base.kind
  // A pay template says so when the reader may read no pay; switched to "Show base pay" off, it is a headcount like any other.
  const aboutPay = ownKind && base.template !== null && PAY_TEMPLATES.includes(base.template) && (kind === 'changes' || settings.showPay === true)
  const payReadable = Boolean(result && 'payReadable' in result && result.payReadable)
  const title = base.saved?.name ?? (base.template && ownKind ? t(`tpl_${base.template}` as Key) : t(`kind_${kind}` as Key))
  const subtitle = !base.saved && base.template && ownKind ? t(`tplHint_${base.template}` as Key) : t(`kindHint_${kind}` as Key)
  const set = (patch: Partial<ReportSettings>) => setSettings((s) => ({ ...s, ...patch }))

  async function exportCsv() {
    if (!result) return
    const name = csvFileName(title, f.day(today))
    const target = await saveFileDialog({ name })
    if (!target) return
    const text =
      kind === 'birthdays'
        ? birthdaysCsv(result as BirthdaysResult, t, locale)
        : kind === 'gender'
          ? genderCsv(result as GenderResult, t, locale, named)
          : kind === 'snapshot'
            ? settings.groupBy && (result as SnapshotResult).groups.length
              ? groupsCsv(result as SnapshotResult, settings.groupBy, t, locale, named)
              : snapshotCsv(result as SnapshotResult, t, locale, named)
            : kind === 'trend'
              ? trendCsv(result as TrendResult, t, locale)
              : changesCsv(result as ChangesResult, t, locale, (row, side) => describeChange(t, locale, row, side, named), named)
    try {
      await client.files.save(new Blob([text], { type: CSV_TYPE }), target)
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
    } catch {
      void notify({ message: t('failed'), tone: 'danger' })
    }
  }

  async function onSave(name: string, sharedWith: string[], asNew: boolean) {
    try {
      const saved = await save.run({ ...(base.saved && !asNew ? { report: base.saved.id } : {}), name, kind, ...(base.template ? { template: base.template } : {}), settings, sharedWith })
      setDialog(null)
      void notify({ message: t('savedDone', { name: saved.name }), tone: 'success' })
      if (!base.saved || asNew) navigate(`/report/${saved.id}`)
    } catch {
      void notify({ message: t('failed'), tone: 'danger' })
    }
  }

  async function onDelete() {
    if (!base.saved) return
    try {
      await remove.run({ report: base.saved.id })
      setDialog(null)
      navigate('/reports')
    } catch {
      void notify({ message: t('failed'), tone: 'danger' })
    }
  }

  const menu = [
    ...(base.saved && mine ? [{ id: 'saveNew', label: t('saveAsNew'), icon: 'copy' }] : []),
    { id: 'export', label: t('exportCsv'), icon: 'download', disabled: !result },
    { id: 'refresh', label: t('refresh'), icon: 'refresh' },
    ...(base.saved && mine ? [{ id: 'delete', label: t('deleteReport'), icon: 'trash', tone: 'danger' as const }] : []),
  ]
  const actions = (
    <>
      <Button variant="primary" icon="save" onPress={() => setDialog(base.saved && mine ? 'save' : 'saveNew')}>
        {base.saved && mine ? t('saveChanges') : t('saveReport')}
      </Button>
      <Menu
        items={menu}
        onSelect={(choice) => {
          if (choice === 'export') void exportCsv()
          else if (choice === 'refresh') void refresh()
          else if (choice === 'saveNew' || choice === 'delete') setDialog(choice)
        }}
      />
    </>
  )

  const periodOptions = PERIODS.map((p) => ({ value: p, label: t(`period_${p}` as Key) }))
  const timeframe =
    kind === 'birthdays' ? (
      <Select
        label={t('ahead')}
        value={String(settings.ahead ?? DEFAULT_AHEAD)}
        options={AHEAD.map((n) => ({ value: String(n), label: t('aheadDays', { n }) }))}
        onChange={(v) => set({ ahead: Number(v) as Ahead })}
      />
    ) : kind === 'snapshot' ? (
      <TextField type="date" size="sm" label={t('asOf')} value={settings.date ?? today} onChange={(v) => isDate(v) && set({ date: v })} />
    ) : (
      <>
        <Select label={t('period')} value={settings.period ?? 'last12Months'} options={periodOptions} onChange={(v) => set({ period: v as Period })} />
        {settings.period === 'custom' ? (
          <>
            <TextField type="date" size="sm" label={t('from')} value={settings.from ?? ''} onChange={(v) => isDate(v) && set({ from: v })} />
            <TextField type="date" size="sm" label={t('until')} value={settings.until ?? today} onChange={(v) => isDate(v) && set({ until: v })} />
          </>
        ) : null}
      </>
    )

  return (
    <Page
      title={title}
      subtitle={subtitle}
      breadcrumbs={[{ label: t('allReports'), path: '/reports' }]}
      views={REPORT_KINDS.map((k) => ({ value: k, label: t(`kind_${k}` as Key) }))}
      view={kind}
      onViewChange={(v) => setKind(v as ReportKind)}
      actions={actions}
      onRefresh={refresh}
      width="wide"
    >
      {kind === 'gender' ? (
        <FilterBar onClear={() => set({ groupBy: null })}>
          <Filter
            id="groupBy"
            label={t('groupBy')}
            value={genderGroupingOf(settings.groupBy) ?? ''}
            options={GENDER_GROUPINGS.map((d) => ({ value: d, label: t(d) }))}
            onChange={(v) => set({ groupBy: typeof v === 'string' && v ? (v as Dimension) : null })}
          />
        </FilterBar>
      ) : (
        <Filters value={settings.filter ?? {}} onChange={(filter) => set({ filter })} onClear={() => set({ kinds: [], groupBy: null })} actions={timeframe}>
          {kind === 'snapshot' ? (
            <Filter
              id="groupBy"
              label={t('groupBy')}
              value={settings.groupBy ?? ''}
              options={DIMENSIONS.map((d) => ({ value: d, label: t(d) }))}
              onChange={(v) => set({ groupBy: typeof v === 'string' && v ? (v as Dimension) : null })}
            />
          ) : null}
          {kind === 'changes' ? (
            <Filter
              id="kinds"
              label={t('kinds')}
              multiple
              value={settings.kinds ?? []}
              options={CHANGE_KINDS.map((k) => ({ value: k, label: changeLabel(t, k) }))}
              onChange={(v) => set({ kinds: Array.isArray(v) ? (v.filter((k) => (CHANGE_KINDS as readonly string[]).includes(k)) as ChangeKind[]) : [] })}
            />
          ) : null}
        </Filters>
      )}
      {(kind === 'snapshot' || kind === 'gender') && payReadable ? (
        <Checkbox label={t('showPay')} description={t('showPayHint')} checked={settings.showPay === true} onChange={(on) => set({ showPay: on })} />
      ) : null}
      {error && !result ? <Banner tone="danger">{t('loadFailed')}</Banner> : null}
      {loading && !result ? <Skeleton lines={8} /> : null}
      {result && kind === 'snapshot' ? <SnapshotView r={result as SnapshotResult} groupBy={settings.groupBy ?? null} aboutPay={aboutPay} t={t} locale={locale} /> : null}
      {result && kind === 'trend' ? <TrendView r={result as TrendResult} t={t} locale={locale} /> : null}
      {result && kind === 'changes' ? <ChangesView r={result as ChangesResult} aboutPay={aboutPay} t={t} locale={locale} /> : null}
      {result && kind === 'birthdays' ? <BirthdaysView r={result as BirthdaysResult} t={t} locale={locale} /> : null}
      {result && kind === 'gender' ? <GenderView r={result as GenderResult} aboutPay={aboutPay} t={t} locale={locale} /> : null}
      <SaveDialog
        open={dialog === 'save' || dialog === 'saveNew'}
        asNew={dialog === 'saveNew' && base.saved !== null}
        name={dialog === 'save' ? (base.saved?.name ?? title) : title}
        sharedWith={dialog === 'save' ? (base.saved?.sharedWith ?? []) : []}
        busy={save.loading}
        onClose={() => setDialog(null)}
        onSave={(name, shared) => void onSave(name, shared, dialog === 'saveNew')}
      />
      <Dialog
        open={dialog === 'delete'}
        title={t('deleteReport')}
        description={t('deleteConfirm', { name: base.saved?.name ?? '' })}
        size="sm"
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setDialog(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void onDelete()}>
              {t('delete')}
            </Button>
          </>
        }
      />
    </Page>
  )
}

function SaveDialog(props: { open: boolean; asNew: boolean; name: string; sharedWith: string[]; busy: boolean; onClose: () => void; onSave: (name: string, sharedWith: string[]) => void }) {
  const { t } = useT()
  const [name, setName] = useState(props.name)
  const [shared, setShared] = useState<string[]>(props.sharedWith)
  useEffect(() => {
    if (!props.open) return
    setName(props.name)
    setShared(props.sharedWith)
  }, [props.open, props.name, props.sharedWith])
  return (
    <Dialog
      open={props.open}
      title={props.asNew ? t('saveAsNew') : t('saveReport')}
      description={t('saveDialogHint')}
      onClose={props.onClose}
      actions={
        <>
          <Button variant="secondary" onPress={props.onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={props.busy} disabled={!name.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => name.trim() && props.onSave(name.trim(), shared)}>
        <TextField label={t('reportName')} value={name} required autoFocus onChange={setName} />
        <PeopleField label={t('shareWith')} description={t('shareHint')} value={shared} onChange={setShared} />
      </Form>
    </Dialog>
  )
}

const NoPay = ({ t }: { t: T }) => <EmptyState icon="lock" title={t('noPay')} description={t('noPayHint')} />

function SnapshotView({ r, groupBy, aboutPay, t, locale }: { r: SnapshotResult; groupBy: Dimension | null; aboutPay: boolean; t: T; locale: string }) {
  const named = useHrNames()
  const f = numbers(locale)
  const pay = hasPay(r)
  if (aboutPay && !pay) return <NoPay t={t} />
  if (!r.people.length) return <EmptyState icon="users" title={t('noPeople')} />
  const groupPay = (g: SnapshotResult['groups'][number]) => (!g.pay ? '' : g.pay.median ? f.yearly(g.pay.median) : t('payMixed'))
  const byShare = groupBy === 'costShare'
  const groupCost = (g: SnapshotResult['groups'][number]) => (!g.cost ? '' : g.cost.total ? f.yearly(g.cost.total) : t('payMixed'))
  // Cells of a group with too few people besides the reader stay empty; one sentence says why (Till, 2026-12-10).
  const tooFew = r.payMinimum ? <Text tone="muted">{t('payTooFew', { n: f.n(r.payMinimum) })}</Text> : null
  const groupsHidden = r.groups.some((g) => g.payHidden)
  return (
    <>
      <Grid columns={2}>
        <Stat label={t('headcount')} value={f.n(r.headcount)} />
        <Stat label={t('fte')} value={f.n(r.fte)} />
      </Grid>
      {r.withoutFte ? <Text tone="muted">{t('withoutFte', { n: r.withoutFte })}</Text> : null}
      {r.pay.length || r.payHidden ? (
        <Section title={t('paySummary')} description={t('paySummaryHint')} actions={<Help terms={['payFullTime', 'median', 'payMinimum']} />}>
          {r.payHidden ? tooFew : null}
          <Grid columns={3} phoneColumns={2}>
            {r.pay.map((s) => (
              <Fragment key={s.currency}>
                <Stat label={t('payMedian')} value={f.yearly({ amount: s.median, currency: s.currency })} />
                <Stat label={t('payAverage')} value={f.yearly({ amount: s.average, currency: s.currency })} />
                <Stat label={t('payCount')} value={f.n(s.count)} />
              </Fragment>
            ))}
          </Grid>
        </Section>
      ) : null}
      {groupBy && r.groups.length ? (
        <Section title={t(groupBy)} description={byShare ? t('costShareHint') : t('groupHint')} actions={<Help terms={pay ? ['headcount', 'fte', 'payFullTime', 'median', 'payMinimum'] : ['headcount', 'fte']} />}>
          <Chart type="bar" x={r.groups.slice(0, 40).map((g) => valueLabel(t, groupBy, g.key, g.label, named))} series={[{ name: t('headcount'), values: r.groups.slice(0, 40).map((g) => g.headcount) }, { name: t('fte'), values: r.groups.slice(0, 40).map((g) => g.fte) }]} label={t(groupBy)} xLabel={t(groupBy)} yLabel={t('axisPeopleFte')} />
          <Table
            columns={[
              { key: 'group', label: t(groupBy) },
              { key: 'headcount', label: t('headcount'), align: 'end' },
              { key: 'fte', label: t('fte'), align: 'end' },
              ...(pay
                ? [
                    { key: 'payMedian', label: t('payMedian'), align: 'end' as const },
                    { key: 'payCount', label: t('payCount'), align: 'end' as const },
                  ]
                : []),
              ...(pay && byShare ? [{ key: 'payCost', label: t('payCost'), align: 'end' as const }] : []),
            ]}
            rows={r.groups.map((g) => ({ id: g.key || 'none', group: valueLabel(t, groupBy, g.key, g.label, named), headcount: f.n(g.headcount), fte: f.n(g.fte), payMedian: groupPay(g), payCount: g.pay ? f.n(g.pay.count) : '', payCost: groupCost(g) }))}
          />
          {groupsHidden ? tooFew : null}
        </Section>
      ) : null}
      <Section title={t('people')} description={t('peopleHint')} actions={<Help terms={pay ? ['headcount', 'fte', 'withoutFte', 'payFullTime'] : ['headcount', 'fte', 'withoutFte']} />}>
        <Table
          caption={t('peopleCount', { n: f.n(r.headcount) })}
          columns={[
            { key: 'name', label: t('name') },
            { key: 'team', label: t('team') },
            { key: 'location', label: t('location') },
            { key: 'jobTitle', label: t('jobTitle') },
            { key: 'relationship', label: t('relationship') },
            { key: 'fte', label: t('fte'), align: 'end' },
            { key: 'started', label: t('started'), type: 'date' },
            { key: 'years', label: t('yearsHere'), align: 'end' },
            ...(pay
              ? [
                  { key: 'pay', label: t('payYear'), align: 'end' as const },
                  { key: 'payFullTime', label: t('payFullTime'), align: 'end' as const },
                ]
              : []),
          ]}
          rows={r.people.map((p) => ({
            id: p.employment,
            name: p.name,
            team: p.teamName ?? '',
            location: p.locationName ?? '',
            jobTitle: p.jobTitle ?? '',
            relationship: relationshipLabel(t, p.relationship, named),
            fte: p.fte === null ? '' : f.n(p.fte),
            started: p.startDate,
            years: f.one(p.tenureYears),
            pay: p.pay ? f.yearly(p.pay) : '',
            payFullTime: p.payFullTime ? f.yearly(p.payFullTime) : '',
          }))}
        />
      </Section>
    </>
  )
}

function TrendView({ r, t, locale }: { r: TrendResult; t: T; locale: string }) {
  const named = useHrNames()
  const f = numbers(locale)
  const months = r.months.map((m) => f.month(m.month))
  const types = Object.entries(r.exitTypes).sort((a, b) => b[1] - a[1])
  return (
    <>
      <Grid columns={3} phoneColumns={2}>
        <Stat label={t('hires')} value={f.n(r.hires)} />
        <Stat label={t('exits')} value={f.n(r.exits)} />
        <Stat label={t('averageHeadcount')} value={f.n(r.averageHeadcount)} hint={t('headcountStartEnd', { start: f.n(r.headcountStart), end: f.n(r.headcountEnd) })} />
        <Stat label={t('turnover')} value={f.percent(r.turnover)} />
        <Stat label={t('voluntaryTurnover')} value={f.percent(r.voluntaryTurnover)} hint={t('voluntaryHint')} />
        <Stat label={t('period')} value={`${f.day(r.from)} – ${f.day(r.until)}`} />
      </Grid>
      <Section title={t('headcount')} description={t('trendHeadcountHint')} actions={<Help terms={['hires', 'exits', 'averageHeadcount', 'turnover', 'voluntaryTurnover']} />}>
        <Chart type="line" x={months} series={[{ name: t('headcount'), values: r.months.map((m) => m.headcount) }, { name: t('fte'), values: r.months.map((m) => m.fte) }]} label={t('headcount')} xLabel={t('axisMonthEnd')} yLabel={t('axisPeopleFte')} />
      </Section>
      <Section title={t('movesOverTime')} description={t('movesOverTimeHint')}>
        <Chart type="bar" x={months} series={[{ name: t('hires'), values: r.months.map((m) => m.hires) }, { name: t('exits'), values: r.months.map((m) => m.exits) }]} label={t('movesOverTime')} xLabel={t('month')} yLabel={t('axisPeople')} />
        <Table
          columns={[
            { key: 'month', label: t('month') },
            { key: 'headcount', label: t('headcount'), align: 'end' },
            { key: 'fte', label: t('fte'), align: 'end' },
            { key: 'hires', label: t('hires'), align: 'end' },
            { key: 'exits', label: t('exits'), align: 'end' },
          ]}
          rows={r.months.map((m, i) => ({ id: m.month, month: months[i] ?? m.month, headcount: f.n(m.headcount), fte: f.n(m.fte), hires: f.n(m.hires), exits: f.n(m.exits) }))}
        />
      </Section>
      {types.length ? (
        <Section title={t('exitsByType')} description={t('exitsByTypeHint')}>
          <Table
            columns={[
              { key: 'type', label: t('exitType') },
              { key: 'n', label: t('exits'), align: 'end' },
            ]}
            rows={types.map(([type, n]) => ({ id: type, type: exitLabel(t, type, named), n: f.n(n) }))}
          />
        </Section>
      ) : null}
    </>
  )
}

function ChangesView({ r, aboutPay, t, locale }: { r: ChangesResult; aboutPay: boolean; t: T; locale: string }) {
  const named = useHrNames()
  const f = numbers(locale)
  const pay = r.changes.some((c) => c.kind === 'pay')
  const exits = r.changes.some((c) => c.kind === 'left')
  if (aboutPay && !pay) return <NoPay t={t} />
  if (!r.changes.length) return <EmptyState icon="list" title={t('noChanges')} />
  return (
    <>
      {r.more ? <Banner tone="warning">{t('moreChanges', { n: f.n(r.total) })}</Banner> : null}
      <Section title={t('changesCount', { n: f.n(r.total) })} description={t('changesHint')} actions={<Help terms={pay ? ['change', 'payDifference'] : ['change']} />}>
        <Table
          columns={[
            { key: 'date', label: t('date'), type: 'date' },
            { key: 'name', label: t('name') },
            { key: 'change', label: t('change'), type: 'badge' },
            { key: 'before', label: t('before') },
            { key: 'after', label: t('after') },
            ...(exits ? [{ key: 'exitType', label: t('exitType') }] : []),
            ...(pay
              ? [
                  { key: 'percent', label: t('payPercent'), align: 'end' as const },
                  { key: 'reason', label: t('reason') },
                ]
              : []),
          ]}
          rows={r.changes.map((c, i) => ({
            id: `${c.employment}:${c.kind}:${c.date}:${i}`,
            date: c.date,
            name: c.name,
            change: changeLabel(t, c.kind),
            before: describeChange(t, locale, c, 'from', named),
            after: describeChange(t, locale, c, 'to', named),
            exitType: c.kind === 'left' ? exitLabel(t, c.exitType, named) : '',
            percent: c.percent === null || c.percent === undefined ? '' : f.change(c.percent),
            reason: c.kind === 'pay' ? reasonLabel(t, c.reason, named) : '',
          }))}
        />
      </Section>
    </>
  )
}

function BirthdaysView({ r, t, locale }: { r: BirthdaysResult; t: T; locale: string }) {
  if (!r.birthdays.length) return <EmptyState icon="gift" title={t('noBirthdays')} description={t('noBirthdaysHint')} />
  const when = (n: number) => (n === 0 ? t('todayWord') : n === 1 ? t('tomorrow') : t('inDays', { n: numbers(locale).n(n) }))
  return (
    <Section title={t('kind_birthdays')} description={t('birthdaysHint')}>
      <Table
        columns={[
          { key: 'name', label: t('name') },
          { key: 'birthday', label: t('birthday') },
          { key: 'when', label: t('when') },
          { key: 'team', label: t('team') },
          { key: 'location', label: t('location') },
        ]}
        rows={r.birthdays.map((b) => ({ id: b.employee, name: b.name, birthday: birthdayLabel(locale, b.monthDay), when: when(b.inDays), team: b.teamName ?? '', location: b.locationName ?? '' }))}
      />
    </Section>
  )
}

function GenderView({ r, aboutPay, t, locale }: { r: GenderResult; aboutPay: boolean; t: T; locale: string }) {
  const named = useHrNames()
  const f = numbers(locale)
  if (!r.company && !r.groups.length) return <EmptyState icon="grid" title={t('noGenderFigures')} description={t('noGenderFiguresHint')} />
  if (aboutPay && !r.pay.length) return <NoPay t={t} />
  const groupBy = r.groupBy
  const label = (key: string, name: string | null) => (key === 'all' ? t('wholeCompany') : groupBy ? valueLabel(t, groupBy, key, name, named) : t('wholeCompany'))
  const rows = [...(r.company ? [r.company] : []), ...r.groups]
  const cell = (v: number | null) => genderCount(locale, v)
  const money = (v: { amount: string; currency: string } | null) => (v ? f.yearly(v) : '–')
  const gap = (v: number | null) => (v === null ? '–' : f.change(v))
  // A group whose every pay figure HR Core keeps back is left out: a row of dashes says nothing the description does not.
  const payRows = r.pay.filter((p) => [p.meanFemale, p.meanMale, p.medianFemale, p.medianMale, p.meanGap, p.medianGap].some((v) => v !== null))
  return (
    <>
      {r.day ? <Text tone="muted">{t('genderAsOf', { date: f.day(r.day), n: f.n(r.minimum ?? 0) })}</Text> : null}
      <Section title={t('headcountByGender')} description={t('genderHint', { n: f.n(r.minimum ?? 0) })} actions={<Help terms={['minimumGroup']} />}>
        <Table
          columns={[
            { key: 'group', label: groupBy ? t(groupBy) : t('group') },
            { key: 'headcount', label: t('headcount'), align: 'end' },
            { key: 'female', label: t('women'), align: 'end' },
            { key: 'male', label: t('men'), align: 'end' },
            { key: 'diverse', label: t('diverse'), align: 'end' },
            { key: 'notStated', label: t('notStated'), align: 'end' },
          ]}
          rows={rows.map((g) => ({
            id: g.key || 'none',
            group: label(g.key, g.label),
            headcount: f.n(g.headcount),
            female: cell(g.female),
            male: cell(g.male),
            diverse: cell(g.diverse),
            notStated: cell(g.notStated),
          }))}
        />
      </Section>
      {r.pay.length ? (
        <Section title={t('payGap')} description={t('payGapHint')} actions={<Help terms={['payGap', 'median']} />}>
          {payRows.length ? null : <Text tone="muted">{t('payGapHidden', { n: f.n(r.minimum ?? 0) })}</Text>}
          {payRows.length ? <Table
            columns={[
              { key: 'group', label: groupBy ? t(groupBy) : t('group') },
              { key: 'meanFemale', label: t('meanWomen'), align: 'end' },
              { key: 'meanMale', label: t('meanMen'), align: 'end' },
              { key: 'meanGap', label: t('meanGap'), align: 'end' },
              { key: 'medianFemale', label: t('medianWomen'), align: 'end' },
              { key: 'medianMale', label: t('medianMen'), align: 'end' },
              { key: 'medianGap', label: t('medianGap'), align: 'end' },
            ]}
            rows={payRows.map((p) => ({
              id: `${p.key || 'none'}:${p.currency}`,
              group: `${label(p.key, p.label)} · ${p.currency}`,
              meanFemale: money(p.meanFemale),
              meanMale: money(p.meanMale),
              meanGap: gap(p.meanGap),
              medianFemale: money(p.medianFemale),
              medianMale: money(p.medianMale),
              medianGap: gap(p.medianGap),
            }))}
          /> : null}
        </Section>
      ) : null}
    </>
  )
}
