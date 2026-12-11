import { useEffect, useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, Form, Page, Section, Select, Skeleton, Stack, Switch, Table, Text, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CategoryFigures, Indicators } from '../../shared/gap'
import type { Key } from '../../shared/strings'
import { CSV_TYPE, csvFileName, tableCsv } from '../../shared/table-csv'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Report = {
  id: string
  legalEntity: string
  legalEntityName: string | null
  year: number
  day: string
  min: number
  threshold: number
  indicators: Indicators
  categories: CategoryFigures[]
  people: number
  left: number
  state: 'draft' | 'confirmed'
  consultedWith: string | null
  confirmedOn: string | null
  submittedOn: string | null
  shared: boolean
}
type Finding = { id: string; report: string; category: string; gapBase: number | null; gapExtra: number | null; state: 'open' | 'justified' | 'remedied'; justification: string | null; remedy: string | null; remedyBy: string | null; assessmentDue: string | null; assessmentOn: string | null; representatives: string | null; reasons: string | null; measures: string | null; leaveReturn: string | null; evaluation: string | null }
type Duty = { applies: string; params: Record<string, string | number> }
type GapData = { hr: boolean; today: string | null; entities: { ref: string; name: string; headcount: number; duty: Duty | null }[]; reports: Report[]; findings: Finding[] }

const FINDING_TONES = { open: 'warning', justified: 'info', remedied: 'success' } as const

/** Words a category key in the reader's language: a confirmed pay category, a grade or a job. */
function useCategory() {
  const { t } = useT()
  return (key: string) => {
    const [kind, ...rest] = key.split(':')
    const name = rest.join(':')
    return kind === 'grade' ? t('gradeLabel', { grade: name }) : name
  }
}

/** The gender pay gap report (C15): HR computes, confirms, sends and shares it and deals with the gaps; members read what HR shared. */
export function GapPage() {
  const { t, date, percent } = useT()
  const data = useReadAction<GapData>(app, 'gapData', {}, { collections: ['gapReports', 'gapFindings'] })
  const [open, setOpen] = useState<Report | null>(null)
  const [computing, setComputing] = useState(false)
  const d = data.data
  if (!d) return <Page title={t('gapTitle')}><Skeleton lines={8} /></Page>
  const gap = (g: number | null | undefined) => (g === null || g === undefined ? t('tooFewToShow') : percent(g))
  return (
    <Page title={t('gapTitle')} width="wide">
      <Stack gap="lg">
        {d.hr ? (
          <Section title={t('gapDueTitle')} description={t('gapDueHint')} actions={<Help terms={['gapReport']} />}>
            <Table
              columns={[
                { key: 'entity', label: t('legalEntity') },
                { key: 'people', label: t('headcount'), type: 'number', width: 'sm' },
                { key: 'due', label: t('gapDue') },
              ]}
              rows={d.entities.map((e) => ({ id: e.ref, entity: e.name, people: String(e.headcount), due: e.duty ? (e.duty.applies === 'yes' ? t('gapDueOn', { every: e.duty.params.every ?? 1, due: date(String(e.duty.params.due)), year: e.duty.params.year ?? '' }) : t('gapVoluntary')) : t('gapNoRules') }))}
            />
          </Section>
        ) : null}
        <Section
          title={t('gapReportsTitle')}
          description={t(d.hr ? 'gapReportsHint' : 'gapReportsHintMember')}
          actions={d.hr ? <Button icon="add" onPress={() => setComputing(true)}>{t('computeReport')}</Button> : undefined}
        >
          {d.reports.length ? (
            <Table
              columns={[
                { key: 'entity', label: t('legalEntity') },
                { key: 'year', label: t('year'), width: 'sm' },
                { key: 'state', label: t('state'), type: 'badge', tones: { [t('reportDraft')]: 'warning', [t('reportConfirmed')]: 'success' } },
                { key: 'gap', label: t('meanGap'), type: 'number' },
                { key: 'people', label: t('peopleCounted'), type: 'number', width: 'sm' },
              ]}
              rows={d.reports.map((r) => ({ id: r.id, entity: r.legalEntityName ?? '', year: String(r.year), state: t(r.state === 'draft' ? 'reportDraft' : 'reportConfirmed'), gap: gap(r.indicators.meanGap), people: String(r.people) }))}
              onRowPress={(id) => setOpen(d.reports.find((r) => r.id === id) ?? null)}
            />
          ) : (
            <EmptyState icon="bar-chart" title={t('noReportsTitle')} description={t(d.hr ? 'noReportsHint' : 'noReportsHintMember')} />
          )}
        </Section>
      </Stack>
      <ComputeDialog open={computing} entities={d.entities} onClose={() => setComputing(false)} />
      <ReportDialog report={open ? (d.reports.find((r) => r.id === open.id) ?? open) : null} findings={d.findings} hr={d.hr} onClose={() => setOpen(null)} />
    </Page>
  )
}

function ComputeDialog({ open, entities, onClose }: { open: boolean; entities: GapData['entities']; onClose: () => void }) {
  const { t } = useT()
  const run = useAction(app, 'runGapReport')
  const [form, setForm] = useState({ legalEntity: '', year: String(new Date().getFullYear() - 1) })
  useEffect(() => {
    if (open) setForm({ legalEntity: entities[0]?.ref ?? '', year: String(new Date().getFullYear() - 1) })
    // Filled each time the dialog opens.
  }, [open])
  if (!open) return null
  async function submit() {
    if (await attempt(t, () => run.run({ legalEntity: form.legalEntity, year: Number(form.year) }))) onClose()
  }
  return (
    <Dialog
      open
      size="sm"
      title={t('computeReport')}
      description={t('computeHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={run.loading} onPress={() => void submit()}>{t('compute')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('legalEntity')} value={form.legalEntity} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={(v) => setForm((f) => ({ ...f, legalEntity: v }))} />
          <TextField label={t('year')} type="number" value={form.year} onChange={(v) => setForm((f) => ({ ...f, year: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function ReportDialog({ report, findings, hr, onClose }: { report: Report | null; findings: Finding[]; hr: boolean; onClose: () => void }) {
  const { t, date, percent, locale } = useT()
  const category = useCategory()
  const client = useClient(app)
  const confirm = useAction(app, 'confirmGapReport')
  const save = useAction(app, 'saveGapReport')
  const [consulted, setConsulted] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [finding, setFinding] = useState<Finding | null>(null)
  useEffect(() => {
    setConsulted(report?.consultedWith ?? '')
    setSubmitted(report?.submittedOn ?? '')
    // Filled when another report is opened.
  }, [report?.id ?? null])
  if (!report) return null
  const r = report
  const i = r.indicators
  const gap = (g: number | null | undefined) => (g === null || g === undefined ? t('tooFewToShow') : percent(g))
  const mine = findings.filter((f) => f.report === r.id)
  const lines: [Key, string][] = [
    ['indicatorA', gap(i.meanGap)],
    // Reports computed before the hourly basis (CE2) have no hourly figures; those lines are left out, not shown as too few.
    ...(i.meanGapHourly !== undefined ? [['indicatorAHourly', gap(i.meanGapHourly)] as [Key, string]] : []),
    ['indicatorB', gap(i.meanGapExtra)],
    ['indicatorC', gap(i.medianGap)],
    ...(i.medianGapHourly !== undefined ? [['indicatorCHourly', gap(i.medianGapHourly)] as [Key, string]] : []),
    ['indicatorD', gap(i.medianGapExtra)],
    ['indicatorE', i.extraShareWomen === null ? t('tooFewToShow') : t('sharesWomenMen', { women: percent(i.extraShareWomen), men: percent(i.extraShareMen) })],
    ...((i.quartiles ?? []).map((q, n) => [`quartile${n + 1}` as Key, t('sharesWomenMen', { women: percent(q.women), men: percent(q.men) })]) as [Key, string][]),
  ]
  async function exportCsv() {
    const target = await saveFileDialog({ name: csvFileName(t('gapTitle'), r.legalEntityName, String(r.year)) })
    if (!target) return
    const rows = [...lines.map(([k, v]) => ({ name: t(k), value: v })), ...r.categories.map((c) => ({ name: t('categoryG', { category: category(c.category) }), value: c.hidden ? t('tooFewToShow') : `${gap(c.gapBase)} · ${gap(c.gapExtra)}` }))]
    await attempt(t, async () => {
      await client.files.save(new Blob([tableCsv([{ header: t('indicator'), value: (x: { name: string }) => x.name }, { header: t('value'), value: (x: { value: string }) => x.value }], rows, locale)], { type: CSV_TYPE }), target)
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
    })
  }
  const actions = (
    <Stack direction="horizontal" gap="sm" justify="end" wrap>
      <Button variant="secondary" icon="download" onPress={() => void exportCsv()}>{t('export')}</Button>
      {hr && r.state === 'draft' ? <Button variant="primary" icon="check" loading={confirm.loading} onPress={() => void attempt(t, () => confirm.run({ report: r.id, consultedWith: consulted.trim() || null }))}>{t('confirmReport')}</Button> : null}
      {hr && r.state === 'confirmed' ? <Button variant="primary" loading={save.loading} onPress={() => void attempt(t, () => save.run({ report: r.id, submittedOn: submitted || null }))}>{t('save')}</Button> : null}
      <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
    </Stack>
  )
  return (
    <Dialog open size="lg" title={t('reportOf', { entity: r.legalEntityName ?? '', year: r.year })} description={t('reportCounted', { day: date(r.day), people: r.people, left: r.left, min: r.min })} onClose={onClose} actions={actions}>
      <Stack gap="md">
        <Table columns={[{ key: 'name', label: t('indicator') }, { key: 'value', label: t('value'), type: 'number' }]} rows={lines.map(([k, v]) => ({ id: k, name: t(k), value: v }))} />
        <Table
          caption={t('categoriesG')}
          columns={[
            { key: 'category', label: t('category') },
            { key: 'people', label: t('womenMen'), width: 'sm' },
            { key: 'base', label: t('gapBase'), type: 'number' },
            { key: 'extra', label: t('gapExtra'), type: 'number' },
          ]}
          rows={r.categories.map((c) => ({ id: c.category, category: category(c.category), people: c.hidden ? '–' : `${c.women} / ${c.men}`, base: c.hidden ? t('tooFewToShow') : gap(c.gapBase), extra: c.hidden ? '' : gap(c.gapExtra) }))}
        />
        {hr && r.state === 'draft' ? <TextField label={t('consultedWith')} description={t('consultedHint')} value={consulted} onChange={setConsulted} /> : null}
        {hr && r.state === 'confirmed' ? (
          <Stack gap="sm">
            <TextField label={t('submittedOn')} description={t('submittedHint')} type="date" value={submitted} onChange={setSubmitted} />
            <Switch label={t('shareReport')} description={t('shareReportHint')} checked={r.shared} onChange={(v) => void attempt(t, () => save.run({ report: r.id, shared: v }))} />
          </Stack>
        ) : null}
        {hr && mine.length ? (
          <Table
            caption={t('gapsToHandle', { threshold: percent(r.threshold) })}
            columns={[
              { key: 'category', label: t('category') },
              { key: 'gap', label: t('gapBase'), type: 'number' },
              { key: 'state', label: t('state'), type: 'badge', tones: Object.fromEntries(Object.entries(FINDING_TONES).map(([k, tone]) => [t(`finding_${k}` as Key), tone])) },
              { key: 'due', label: t('assessmentDue'), type: 'date' },
            ]}
            rows={mine.map((f) => ({ id: f.id, category: category(f.category), gap: gap(f.gapBase), state: t(`finding_${f.state}` as Key), due: f.state === 'open' ? (f.assessmentDue ?? '') : '' }))}
            onRowPress={(id) => setFinding(mine.find((f) => f.id === id) ?? null)}
          />
        ) : null}
        {hr && r.state === 'confirmed' && !mine.length ? <Text tone="muted">{t('noGapsToHandle', { threshold: percent(r.threshold) })}</Text> : null}
      </Stack>
      <FindingDialog finding={finding} onClose={() => setFinding(null)} />
    </Dialog>
  )
}

function FindingDialog({ finding, onClose }: { finding: Finding | null; onClose: () => void }) {
  const { t } = useT()
  const category = useCategory()
  const save = useAction(app, 'saveGapFinding')
  const empty = { state: 'open', justification: '', remedy: '', remedyBy: '', assessmentOn: '', representatives: '', reasons: '', measures: '', leaveReturn: '', evaluation: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (finding) setForm({ state: finding.state, justification: finding.justification ?? '', remedy: finding.remedy ?? '', remedyBy: finding.remedyBy ?? '', assessmentOn: finding.assessmentOn ?? '', representatives: finding.representatives ?? '', reasons: finding.reasons ?? '', measures: finding.measures ?? '', leaveReturn: finding.leaveReturn ?? '', evaluation: finding.evaluation ?? '' })
    // Filled when another gap is opened.
  }, [finding?.id ?? null])
  if (!finding) return null
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    if (!finding) return
    const v = (x: string) => x.trim() || null
    const ok = await attempt(t, () => save.run({ finding: finding.id, state: form.state, justification: v(form.justification), remedy: v(form.remedy), remedyBy: v(form.remedyBy), assessmentOn: v(form.assessmentOn), representatives: v(form.representatives), reasons: v(form.reasons), measures: v(form.measures), leaveReturn: v(form.leaveReturn), evaluation: v(form.evaluation) }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      size="lg"
      title={category(finding.category)}
      description={t('findingHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {finding.state === 'open' && finding.assessmentDue ? <Banner tone="warning" title={t('assessmentDue')}>{t('assessmentDueHint')}</Banner> : null}
          <Select label={t('state')} value={form.state} options={(['open', 'justified', 'remedied'] as const).map((s) => ({ value: s, label: t(`finding_${s}` as Key) }))} onChange={set('state')} />
          {form.state === 'justified' ? <TextField label={t('justification')} description={t('justificationHint')} multiline value={form.justification} onChange={set('justification')} /> : null}
          {form.state === 'remedied' ? (
            <>
              <TextField label={t('remedy')} multiline value={form.remedy} onChange={set('remedy')} />
              <TextField label={t('remedyBy')} type="date" value={form.remedyBy} onChange={set('remedyBy')} />
            </>
          ) : null}
          <Text weight="semibold">{t('jointAssessment')}</Text>
          <Text tone="muted" size="sm">{t('jointAssessmentHint')}</Text>
          <TextField label={t('assessmentOn')} type="date" value={form.assessmentOn} onChange={set('assessmentOn')} />
          <TextField label={t('representatives')} value={form.representatives} onChange={set('representatives')} />
          <TextField label={t('reasonsAgreed')} multiline value={form.reasons} onChange={set('reasons')} />
          <TextField label={t('measures')} multiline value={form.measures} onChange={set('measures')} />
          <TextField label={t('leaveReturn')} description={t('leaveReturnHint')} value={form.leaveReturn} onChange={set('leaveReturn')} />
          <TextField label={t('assessmentEvaluation')} multiline value={form.evaluation} onChange={set('evaluation')} />
          <Badge tone="neutral">{t('notLegalAdvice')}</Badge>
        </Stack>
      </Form>
    </Dialog>
  )
}
