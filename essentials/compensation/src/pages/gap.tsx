import { useEffect, useState } from 'react'
import { useAction, useClient, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, FileLink, Form, Page, Section, Select, Skeleton, Stack, Switch, Table, Text, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { firstRead, type CategoryFigures, type Indicators } from '../../shared/gap'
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
  state: 'draft' | 'inApproval' | 'confirmed'
  method: FileRef | null
  pdf: FileRef | null
  consultedWith: string | null
  confirmedOn: string | null
  submittedOn: string | null
  shared: boolean
}
type Finding = { id: string; report: string; category: string; gapBase: number | null; gapExtra: number | null; state: 'open' | 'justified' | 'remedied'; justification: string | null; remedy: string | null; remedyBy: string | null; assessmentDue: string | null; assessmentOn: string | null; representatives: string | null; reasons: string | null; measures: string | null; leaveReturn: string | null; evaluation: string | null; assessmentSentOn: string | null }
type Duty = { applies: string; params: Record<string, string | number> }
type Question = { id: string; report: string; asker: string; asRepresentative: boolean | null; question: string; askedOn: string; answer: string | null; answeredOn: string | null }
type GapData = { hr: boolean; today: string | null; entities: { ref: string; name: string; headcount: number; duty: Duty | null }[]; reports: Report[]; findings: Finding[]; questions: Question[] }

/** Said where HR Core shows the HR person no one of the legal entity: no empty result that reads like a finding. */
function NobodyRead({ entities, entity }: { entities: GapData['entities']; entity: string }) {
  const { t } = useT()
  return <EmptyState icon="lock" title={t('gapNobodyReadTitle')} description={t('gapNobodyRead', { entity: entities.find((e) => e.ref === entity)?.name ?? '' })} />
}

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
  const data = useReadAction<GapData>(app, 'gapData', {}, { collections: ['gapReports', 'gapFindings', 'gapQuestions'] })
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
        {d.hr && d.entities.length ? <PairwiseSection entities={d.entities} /> : null}
        {d.hr && d.entities.length ? <AnalysisSection entities={d.entities} today={d.today} /> : null}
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
                { key: 'state', label: t('state'), type: 'badge', tones: { [t('reportDraft')]: 'warning', [t('reportInApproval')]: 'info', [t('reportConfirmed')]: 'success' } },
                { key: 'gap', label: t('meanGap'), type: 'number' },
                { key: 'people', label: t('peopleCounted'), type: 'number', width: 'sm' },
              ]}
              rows={d.reports.map((r) => ({ id: r.id, entity: r.legalEntityName ?? '', year: String(r.year), state: t(r.state === 'draft' ? 'reportDraft' : r.state === 'inApproval' ? 'reportInApproval' : 'reportConfirmed'), gap: gap(r.indicators.meanGap), people: String(r.people) }))}
              onRowPress={(id) => setOpen(d.reports.find((r) => r.id === id) ?? null)}
            />
          ) : (
            <EmptyState icon="bar-chart" title={t('noReportsTitle')} description={t(d.hr ? 'noReportsHint' : 'noReportsHintMember')} />
          )}
        </Section>
      </Stack>
      <ComputeDialog open={computing} entities={d.entities} onClose={() => setComputing(false)} />
      <ReportDialog report={open ? (d.reports.find((r) => r.id === open.id) ?? open) : null} findings={d.findings} questions={d.questions} hr={d.hr} onClose={() => setOpen(null)} />
    </Page>
  )
}

function ComputeDialog({ open, entities, onClose }: { open: boolean; entities: GapData['entities']; onClose: () => void }) {
  const { t } = useT()
  const run = useAction(app, 'runGapReport')
  const [form, setForm] = useState({ legalEntity: '', year: String(new Date().getFullYear() - 1) })
  useEffect(() => {
    if (open) setForm({ legalEntity: firstRead(entities), year: String(new Date().getFullYear() - 1) })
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

function ReportDialog({ report, findings, questions, hr, onClose }: { report: Report | null; findings: Finding[]; questions: Question[]; hr: boolean; onClose: () => void }) {
  const { t, date, percent, locale } = useT()
  const category = useCategory()
  const client = useClient(app)
  const confirm = useAction(app, 'confirmGapReport')
  const save = useAction(app, 'saveGapReport')
  const method = useAction(app, 'makeMethodDocument')
  const pdf = useAction(app, 'makeReportPdf')
  const [consulted, setConsulted] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [finding, setFinding] = useState<Finding | null>(null)
  const [question, setQuestion] = useState<Question | 'new' | null>(null)
  const asked = questions.filter((q) => q.report === report?.id)
  const { name } = usePeople(app, { ids: hr ? asked.map((q) => q.asker) : [] })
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
      {!hr && r.state === 'confirmed' ? <Button variant="secondary" icon="message-circle" onPress={() => setQuestion('new')}>{t('askGapQuestion')}</Button> : null}
      {hr && r.state === 'confirmed' ? <Button variant="secondary" icon="file" loading={pdf.loading} onPress={() => void attempt(t, () => pdf.run({ report: r.id })).then((ok) => ok && void notify({ message: t('reportPdfMaking') }))}>{t('reportAsPdf')}</Button> : null}
      {hr ? <Button variant="secondary" icon="file-text" loading={method.loading} onPress={() => void attempt(t, () => method.run({ report: r.id })).then((ok) => ok && void notify({ message: t('methodMaking') }))}>{t(r.method ? 'makeMethodAgain' : 'makeMethod')}</Button> : null}
      {hr && r.state === 'draft' ? <Button variant="primary" icon="check" loading={confirm.loading} onPress={() => void attempt(t, () => confirm.run({ report: r.id, consultedWith: consulted.trim() || null }))}>{t('confirmReport')}</Button> : null}
      {hr && r.state === 'confirmed' ? <Button variant="primary" loading={save.loading} onPress={() => void attempt(t, () => save.run({ report: r.id, submittedOn: submitted || null }))}>{t('save')}</Button> : null}
      <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
    </Stack>
  )
  return (
    <Dialog open size="lg" title={t('reportOf', { entity: r.legalEntityName ?? '', year: r.year })} description={t('reportCounted', { day: date(r.day), people: r.people, left: r.left, min: r.min })} onClose={onClose} actions={actions}>
      <Stack gap="md">
        {r.state === 'inApproval' ? <Banner tone="info" title={t('reportInApproval')}>{t('reportInApprovalHint')}</Banner> : null}
        {hr && r.method ? <FileLink file={r.method} label={t('methodFile')} /> : null}
        {hr && r.pdf ? <FileLink file={r.pdf} label={t('reportPdfFile')} /> : null}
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
        {asked.length ? (
          <Table
            caption={t('gapQuestionsCaption')}
            columns={[
              { key: 'asked', label: t('questionAskedOn'), type: 'date', width: 'sm' },
              ...(hr ? [{ key: 'asker', label: t('questionAskedBy') }] : []),
              { key: 'question', label: t('question') },
              { key: 'state', label: t('state'), type: 'badge' as const, tones: { [t('gapQuestion_open')]: 'warning', [t('gapQuestion_answered')]: 'success' } },
            ]}
            rows={asked.map((q) => ({ id: q.id, asked: q.askedOn, asker: name(q.asker), question: q.question, state: t(q.answeredOn ? 'gapQuestion_answered' : 'gapQuestion_open') }))}
            onRowPress={(id) => setQuestion(asked.find((q) => q.id === id) ?? null)}
          />
        ) : null}
      </Stack>
      <FindingDialog finding={finding} onClose={() => setFinding(null)} />
      <QuestionDialog report={r} question={question} hr={hr} asker={question && question !== 'new' && hr ? name(question.asker) : null} onClose={() => setQuestion(null)} />
    </Dialog>
  )
}

function FindingDialog({ finding, onClose }: { finding: Finding | null; onClose: () => void }) {
  const { t, percent } = useT()
  const category = useCategory()
  const save = useAction(app, 'saveGapFinding')
  const count = useAction(app, 'leaveReturnShares')
  const empty = { state: 'open', justification: '', remedy: '', remedyBy: '', assessmentOn: '', representatives: '', reasons: '', measures: '', leaveReturn: '', evaluation: '', assessmentSentOn: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (finding) setForm({ state: finding.state, justification: finding.justification ?? '', remedy: finding.remedy ?? '', remedyBy: finding.remedyBy ?? '', assessmentOn: finding.assessmentOn ?? '', representatives: finding.representatives ?? '', reasons: finding.reasons ?? '', measures: finding.measures ?? '', leaveReturn: finding.leaveReturn ?? '', evaluation: finding.evaluation ?? '', assessmentSentOn: finding.assessmentSentOn ?? '' })
    // Filled when another gap is opened.
  }, [finding?.id ?? null])
  if (!finding) return null
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function countReturns() {
    if (!finding) return
    type Group = { returned: number; raised: number }
    const got: { shares: { available: boolean; year: number; women: Group; men: Group } | null } = { shares: null }
    if (!(await attempt(t, async () => void (got.shares = (await count.run({ report: finding.report })) as typeof got.shares)))) return
    const shares = got.shares
    if (!shares) return
    if (!shares.available) {
      void notify({ message: t('leaveReturnUnavailable'), tone: 'warning' })
      return
    }
    const share = (g: Group) => (g.returned ? percent((g.raised / g.returned) * 100) : '–')
    // Nobody came back: say so, rather than "0 of 0 women (–)".
    if (!shares.women.returned && !shares.men.returned) return set('leaveReturn')(t('leaveReturnNone', { year: String(shares.year) }))
    set('leaveReturn')(t('leaveReturnCounted', { year: String(shares.year), wRaised: shares.women.raised, wReturned: shares.women.returned, wShare: share(shares.women), mRaised: shares.men.raised, mReturned: shares.men.returned, mShare: share(shares.men) }))
  }
  async function submit() {
    if (!finding) return
    const v = (x: string) => x.trim() || null
    const ok = await attempt(t, () => save.run({ finding: finding.id, state: form.state, justification: v(form.justification), remedy: v(form.remedy), remedyBy: v(form.remedyBy), assessmentOn: v(form.assessmentOn), representatives: v(form.representatives), reasons: v(form.reasons), measures: v(form.measures), leaveReturn: v(form.leaveReturn), evaluation: v(form.evaluation), assessmentSentOn: v(form.assessmentSentOn) }))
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
          <TextField label={t('leaveReturn')} description={t('leaveReturnHint')} multiline value={form.leaveReturn} onChange={set('leaveReturn')} />
          <Stack direction="horizontal" justify="start">
            <Button variant="secondary" size="sm" loading={count.loading} onPress={() => void countReturns()}>{t('countFromLeave')}</Button>
          </Stack>
          <TextField label={t('assessmentEvaluation')} multiline value={form.evaluation} onChange={set('evaluation')} />
          <TextField label={t('assessmentSentOn')} description={t('assessmentSentHint')} type="date" value={form.assessmentSentOn} onChange={set('assessmentSentOn')} />
          <Badge tone="neutral">{t('notLegalAdvice')}</Badge>
        </Stack>
      </Form>
    </Dialog>
  )
}

/** A question about a report: a worker or representative asks it, HR answers it; only they read it (Art. 9(10)). */
function QuestionDialog({ report, question, hr, asker, onClose }: { report: Report; question: Question | 'new' | null; hr: boolean; asker: string | null; onClose: () => void }) {
  const { t, date } = useT()
  const ask = useAction(app, 'askGapQuestion')
  const answer = useAction(app, 'answerGapQuestion')
  const [text, setText] = useState('')
  const [representative, setRepresentative] = useState(false)
  useEffect(() => {
    setText('')
    setRepresentative(false)
    // Emptied when another question is opened.
  }, [question === 'new' ? 'new' : (question?.id ?? null)])
  if (!question) return null
  const q = question === 'new' ? null : question
  const canAnswer = hr && q !== null && !q.answeredOn
  const actions = (
    <Stack direction="horizontal" gap="sm" justify="end">
      <Button variant="secondary" onPress={onClose}>{t(q === null || canAnswer ? 'cancel' : 'close')}</Button>
      {q === null ? <Button variant="primary" loading={ask.loading} disabled={!text.trim()} onPress={() => void attempt(t, () => ask.run({ report: report.id, question: text.trim(), asRepresentative: representative })).then((ok) => ok && onClose())}>{t('sendQuestion')}</Button> : null}
      {canAnswer ? <Button variant="primary" loading={answer.loading} disabled={!text.trim()} onPress={() => void attempt(t, () => answer.run({ question: q.id, answer: text.trim() })).then((ok) => ok && onClose())}>{t('sendAnswer')}</Button> : null}
    </Stack>
  )
  return (
    <Dialog open size="md" title={t('gapQuestionTitle', { year: report.year })} description={q === null ? t('gapQuestionHint') : undefined} onClose={onClose} actions={actions}>
      {q === null ? (
        <Stack gap="md">
          <TextField label={t('gapQuestionField')} multiline value={text} onChange={setText} />
          <Switch label={t('asRepresentative')} checked={representative} onChange={setRepresentative} />
        </Stack>
      ) : (
        <Stack gap="md">
          <Text tone="muted" size="sm">{[date(q.askedOn), asker, q.asRepresentative ? t('asRepresentativeTag') : null].filter(Boolean).join(' · ')}</Text>
          <Text>{q.question}</Text>
          {q.answer ? (
            <Stack gap="sm">
              <Text tone="muted" size="sm">{t('answeredOn', { date: date(q.answeredOn ?? '') })}</Text>
              {q.answer.split(/\n\n+/).map((para, i) => (
                <Text key={i}>{para}</Text>
              ))}
            </Stack>
          ) : canAnswer ? (
            <TextField label={t('answer')} multiline value={text} onChange={setText} />
          ) : (
            <Text tone="muted">{t('gapNotAnswered')}</Text>
          )}
        </Stack>
      )}
    </Dialog>
  )
}

type Pairs = { day: string; currency: string; people: number; rows: { employee: string; name: string; category: string; sex: 'female' | 'male'; total: number; higher: number; largest: number }[] }

/** HR's pairwise view (CD24): who has a colleague of the other sex in their category paid more; computed on demand, kept nowhere. */
function PairwiseSection({ entities }: { entities: GapData['entities'] }) {
  const { t, date, percent, locale } = useT()
  const category = useCategory()
  const [entity, setEntity] = useState(() => firstRead(entities))
  const pairs = useReadAction<Pairs>(app, 'pairwiseCheck', { legalEntity: entity }, { collections: [] })
  const p = pairs.data
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: p?.currency ?? 'EUR' }).format(cents / 100)
  return (
    <Section title={t('pairTitle')} description={t('pairHint')}>
      <Stack gap="md">
        {entities.length > 1 ? <Select label={t('legalEntity')} value={entity} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={setEntity} /> : null}
        {!p ? (
          <Skeleton lines={3} />
        ) : !p.people ? (
          <NobodyRead entities={entities} entity={entity} />
        ) : p.rows.length ? (
          <Table
            caption={t('pairCounted', { people: p.people, day: date(p.day) })}
            columns={[
              { key: 'name', label: t('person') },
              { key: 'category', label: t('category') },
              { key: 'sex', label: t('sex'), width: 'sm' },
              { key: 'total', label: t('pairTotal'), type: 'number' },
              { key: 'higher', label: t('pairHigher'), type: 'number', width: 'sm' },
              { key: 'largest', label: t('pairLargest'), type: 'number', width: 'sm' },
            ]}
            rows={p.rows.map((r) => ({ id: r.employee, name: r.name, category: category(r.category), sex: t(`sex_${r.sex}` as Key), total: money(r.total), higher: String(r.higher), largest: percent(r.largest) }))}
          />
        ) : (
          <EmptyState icon="check" title={t('pairNoneTitle')} description={t('pairNone')} />
        )}
      </Stack>
    </Section>
  )
}

type Analysis = { day: string; min: number; people: number; rows: { segment: string; women: number; men: number; meanGap: number | null; medianGap: number | null; hidden: boolean }[] }
const ANALYSIS_SEGMENTS = ['none', 'category', 'family', 'level', 'tenure', 'location', 'team'] as const
/** Year bands in their natural order; other segments keep the server's order (not in the list: -1, all equal). */
const TENURE_ORDER = ['tenure:0-1', 'tenure:1-3', 'tenure:3-5', 'tenure:5-10', 'tenure:10+']
const ANALYSIS_KINDS = ['allowance', 'benefit', 'company-car', 'bonus', 'commission', 'special-payment', 'other'] as const

/** HR's analysis beyond the report: the gap per segment for the pay chosen, computed on demand and kept nowhere (C4). */
function AnalysisSection({ entities, today }: { entities: GapData['entities']; today: string | null }) {
  const { t, percent } = useT()
  const category = useCategory()
  const lastYear = String(Number((today ?? new Date().toISOString()).slice(0, 4)) - 1)
  const [form, setForm] = useState({ entity: firstRead(entities), year: lastYear, pay: 'total', segment: 'category' })
  const a = useReadAction<Analysis>(app, 'gapAnalysis', form.entity && /^\d{4}$/.test(form.year) ? { legalEntity: form.entity, year: Number(form.year), pay: form.pay, segment: form.segment } : null, { collections: [] })
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const name = (s: string) => (s === 'all' ? t('segmentAll') : s.startsWith('tenure:') ? t(`tenure_${s.slice(7).replace('+', '_plus')}` as Key) : form.segment === 'category' ? category(s) : s)
  const gap = (g: number | null) => (g === null ? t('tooFewToShow') : percent(g))
  const kindName = (k: string) => t(k === 'other' ? 'kindOtherPay' : (`kind_${k}` as Key))
  return (
    <Section title={t('analysisTitle')} description={t('analysisHint')}>
      <Stack gap="md">
        <Stack direction="horizontal" gap="sm" wrap>
          {entities.length > 1 ? <Select label={t('legalEntity')} value={form.entity} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={set('entity')} /> : null}
          <TextField label={t('year')} type="number" min="2020" max="2100" value={form.year} onChange={set('year')} />
          <Select label={t('payCompared')} value={form.pay} options={[...(['total', 'base', 'extra'] as const).map((p) => ({ value: p, label: t(`pay_${p}` as Key) })), ...ANALYSIS_KINDS.map((k) => ({ value: `kind:${k}`, label: kindName(k) }))]} onChange={set('pay')} />
          <Select label={t('segmentBy')} value={form.segment} options={ANALYSIS_SEGMENTS.map((s) => ({ value: s, label: t(`segment_${s}` as Key) }))} onChange={set('segment')} />
        </Stack>
        {!a.data ? (
          <Skeleton lines={3} />
        ) : !a.data.people && !entities.find((e) => e.ref === form.entity)?.headcount ? (
          <NobodyRead entities={entities} entity={form.entity} />
        ) : a.data.rows.length ? (
          <Table
            columns={[
              { key: 'segment', label: t('segment') },
              { key: 'people', label: t('womenMen'), width: 'sm' },
              { key: 'mean', label: t('meanGap'), type: 'number' },
              { key: 'median', label: t('medianGap'), type: 'number' },
            ]}
            rows={[...a.data.rows].sort((x, y) => TENURE_ORDER.indexOf(x.segment) - TENURE_ORDER.indexOf(y.segment)).map((r) => ({ id: r.segment, segment: name(r.segment), people: r.hidden ? '–' : `${r.women} / ${r.men}`, mean: gap(r.meanGap), median: gap(r.medianGap) }))}
          />
        ) : (
          <EmptyState icon="bar-chart" title={t('analysisEmptyTitle')} description={t('analysisEmpty')} />
        )}
      </Stack>
    </Section>
  )
}
