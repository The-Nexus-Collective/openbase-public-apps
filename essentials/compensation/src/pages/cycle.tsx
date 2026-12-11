import { useEffect, useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Grid, Page, Section, Select, Skeleton, Stack, Stat, Switch, Table, Text, TextField, notify, saveFileDialog } from '@openbase/app-sdk/ui'
import type { Money } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { cents, fromCents } from '../../shared/pay'
import { CSV_TYPE, csvDayName, csvFileName, tableCsv, type CsvColumn } from '../../shared/table-csv'
import type { Key } from '../../shared/strings'
import { amountText, currencySymbol, readNumber } from '../../shared/amounts'
import { Help } from '../help'
import { LetterPreviewDialog } from './letter-settings'
import { attempt, useT } from '../i18n'
import type { BandData } from '../views'
import { CycleDialog, type CycleSettings } from './cycle-dialog'

type Row = {
  id: string
  name: string
  personnelNumber: string | null
  rating: string | null
  jobTitle: string | null
  job: string | null
  state: string
  reason: string | null
  holder: string | null
  base: Money | null
  interval: string | null
  fullTime: Money | null
  position: number | null
  suggestion: number
  newBase: Money | null
  raisePercent: number | null
  newPosition: number | null
  newJob: string | null
  targetBonus: Money | null
  newTargetBonus: Money | null
  oneTime: Money | null
  effectiveDate: string | null
  note: string | null
  written: Record<string, string> | null
  problem: string | null
  letter: 'ready' | 'filed' | 'pending' | 'sent' | 'signed' | 'declined' | null
  letterFrom: 'base' | 'template' | null
  editable: boolean
}
type Budget = { currency: string; budget: string; spent: string; left: string; unconverted: number; people: number }
type Guide = { id: string; legalEntity: string | null; location: string | null; team: string | null; standing: string | null; rating: string | null; percent: number }
type Sheet = { cycle: CycleSettings & { snapshotOn: string | null; writtenAt: string | null; secondNeeded: boolean; letterHint: 'templateGone' | 'noTemplateApp' | null }; manages: boolean; templates: boolean; views: boolean; soleProposer: boolean; guidelines: Guide[]; rows: Row[]; budget: Budget; mine: { count: number; budget: Budget }; holders?: { holder: string; people: number; budget: Budget }[] }

const ANY = 'any'

/** One review cycle: its budget, guidelines and the worksheet the caller may see, with what the caller may do in its state. */
export function CyclePage({ params }: { params: Record<string, string> }) {
  const { t, money, percent, date, locale } = useT()
  const sheet = useReadAction<Sheet>(app, 'worksheet', params.id ? { cycle: params.id } : null, { collections: ['cycles', 'participants', 'guidelines'] })
  const [editing, setEditing] = useState(false)
  const [row, setRow] = useState<Row | null>(null)
  const [guide, setGuide] = useState<Guide | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const client = useClient(app)
  const run = {
    launch: useAction(app, 'launchCycle'),
    close: useAction(app, 'closeCycle'),
    complete: useAction(app, 'completeCycle'),
    write: useAction<{ written: number; problems: number }>(app, 'writeBack'),
    letters: useAction(app, 'makeLetters'),
    file: useAction(app, 'fileLetters'),
    receipt: useAction(app, 'sendForReceipt'),
    submit: useAction(app, 'submitWorksheet'),
    removeGuide: useAction(app, 'deleteGuideline'),
  }
  const s = sheet.data
  if (sheet.error) return <Page title={t('cycle')}><EmptyState icon="lock" title={t('cycleClosedTitle')} description={t('cycleClosedHint')} /></Page>
  if (!s) return <Page title={t('cycle')}><Skeleton lines={8} /></Page>
  const c = s.cycle
  const state = t(`cycleState_${c.state}` as Key)
  const amount = (m: { amount: string; currency: string } | null | undefined) => money(m)
  const go = (name: keyof typeof run, body: Record<string, unknown> = { cycle: c.id }) => void attempt(t, () => run[name].run(body))
  const exportButton = c.state !== 'draft' && s.rows.length ? <Button variant="secondary" icon="download" onPress={() => void exportCsv()}>{t('export')}</Button> : null
  async function exportCsv() {
    if (!s) return
    const target = await saveFileDialog({ name: csvFileName(s.cycle.name, csvDayName(s.cycle.snapshotOn ?? s.cycle.effectiveDate ?? '', locale)) })
    if (!target) return
    await attempt(t, async () => {
      await client.files.save(new Blob([tableCsv(worksheetColumns(t), s.rows, locale)], { type: CSV_TYPE }), target)
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
    })
  }
  const actions = s.manages ? (
    <Stack direction="horizontal" gap="sm" wrap>
      {exportButton}
      {c.state === 'open' ? <Button variant="secondary" icon="upload" onPress={() => setImporting(true)}>{t('importRatings')}</Button> : null}
      {c.state !== 'completed' && c.state !== 'archived' ? <Button variant="secondary" icon="edit" onPress={() => setEditing(true)}>{t('cycleSettings')}</Button> : null}
      {c.state === 'draft' ? <Button variant="primary" icon="play" loading={run.launch.loading} onPress={() => go('launch')}>{t('launch')}</Button> : null}
      {c.state === 'open' ? <Button variant="primary" icon="lock" loading={run.close.loading} onPress={() => go('close')}>{t('closeCycle')}</Button> : null}
      {c.state === 'closed' ? <Button variant="primary" icon="check" loading={run.complete.loading} onPress={() => go('complete')}>{t('completeCycle')}</Button> : null}
      {c.state === 'completed' && s.templates ? <Button variant="secondary" icon="eye" onPress={() => setPreviewing(true)}>{t('previewLetter')}</Button> : null}
      {c.state === 'completed' ? <Button variant="secondary" icon="file-text" loading={run.letters.loading} onPress={() => go('letters')}>{t('makeLetters')}</Button> : null}
      {c.state === 'completed' && s.rows.some((r) => r.letter === 'ready' && r.letterFrom === 'template') ? <Button variant="secondary" icon="edit" loading={run.receipt.loading} onPress={() => go('receipt')}>{t('sendForReceipt')}</Button> : null}
      {c.state === 'completed' && s.rows.some((r) => r.letter === 'ready' || r.letter === 'signed') ? <Button variant="secondary" icon="folder" loading={run.file.loading} onPress={() => go('file')}>{t('fileLetters')}</Button> : null}
      {c.state === 'completed' && !c.writtenAt ? <Button variant="primary" icon="upload" loading={run.write.loading} onPress={() => go('write')}>{t('writeBack')}</Button> : null}
    </Stack>
  ) : (
    <Stack direction="horizontal" gap="sm" wrap>
      {exportButton}
      {s.mine.count ? <Button variant="primary" icon="send" loading={run.submit.loading} onPress={() => go('submit')}>{t('submitWorksheet', { n: s.mine.count })}</Button> : null}
    </Stack>
  )
  const b = s.manages ? s.budget : s.mine.count ? s.mine.budget : s.budget
  const asMoney = (x: string) => money({ amount: x, currency: b.currency })
  const problems = s.rows.filter((r) => r.problem).length
  return (
    <Page title={c.name} subtitle={state} breadcrumbs={[{ label: t('cycles'), path: '/cycles' }, { label: c.name }]} width="wide" actions={actions}>
      <Stack gap="lg">
        <Section title={t('budgetTitle')} description={t(s.manages ? 'budgetHint' : 'budgetHintSupervisor', { percent: percent(c.budgetPercent) })} actions={<Help terms={['budget']} />}>
          {c.state === 'draft' ? (
            <Text tone="muted">{t('budgetAfterLaunch')}</Text>
          ) : (
            <Grid columns={3}>
              <Stat label={t('budget')} value={asMoney(b.budget)} />
              <Stat label={t('spent')} value={asMoney(b.spent)} />
              <Stat label={t('left')} value={asMoney(b.left)} tone={cents(b.left) < 0 ? 'danger' : 'success'} />
            </Grid>
          )}
          {c.state !== 'draft' && Object.keys(c.rates).length ? (
            <Text tone="muted" size="sm">{t('ratesUsed', { rates: Object.entries(c.rates).map(([cur, rate]) => t('rateLine', { currency: cur, rate: new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(Number(rate)), main: c.currency })).join(' · ') })}</Text>
          ) : null}
          {b.unconverted ? <Banner tone="warning" title={t('noRateTitle')}>{t('noRateHint', { n: b.unconverted })}</Banner> : null}
          {c.state === 'closed' && (s.soleProposer || c.secondNeeded) ? <Banner tone="info" title={t('secondTitle')}>{t('secondHint')}</Banner> : null}
          {c.state === 'completed' && c.letterHint ? <Banner tone="warning" title={t('letterHintTitle')}>{t(c.letterHint === 'templateGone' ? 'letterHintGone' : 'letterHintNoApp')}</Banner> : null}
          {s.rows.some((r) => r.letter === 'pending') ? <Banner tone="info" title={t('lettersPendingTitle')}>{t('lettersPendingHint')}</Banner> : null}
          {c.writtenAt ? <Banner tone="success" title={t('writtenTitle')}>{t('writtenHint', { date: date(c.writtenAt.slice(0, 10)) })}</Banner> : null}
          {problems ? <Banner tone="warning" title={t('problemsTitle', { n: problems })}>{t('problemsHint')}</Banner> : null}
        </Section>
        {s.manages && (c.state === 'draft' || c.state === 'open') ? (
          <Section title={t('guidelinesTitle')} description={t('guidelinesHint')} actions={<Stack direction="horizontal" gap="sm" align="center"><Help terms={['guideline']} /><Button icon="add" onPress={() => setGuide('new')}>{t('newGuideline')}</Button></Stack>}>
            {s.guidelines.length ? (
              <GuidelineTable guides={s.guidelines} onPress={(g) => setGuide(g)} onDelete={(id) => go('removeGuide', { guideline: id })} />
            ) : (
              <EmptyState icon="sliders" title={t('noGuidelinesTitle')} description={t('noGuidelinesHint')} />
            )}
          </Section>
        ) : null}
        {s.manages && c.state !== 'draft' && s.holders?.length ? <HoldersSection holders={s.holders} /> : null}
        <Section title={t('worksheetTitle')} description={t(s.manages ? 'worksheetHint' : s.views ? 'worksheetHintViewer' : 'worksheetHintSupervisor')} actions={<Help terms={c.state === 'completed' ? ['suggestion', 'fullTime', 'letter'] : ['suggestion', 'fullTime']} />}>
          {c.state === 'draft' ? (
            <EmptyState icon="users" title={t('worksheetDraftTitle')} description={t('worksheetDraftHint')} />
          ) : s.rows.length ? (
            <Table
              columns={[
                { key: 'name', label: t('person') },
                { key: 'job', label: t('job'), type: 'subtitle' },
                ...(s.rows.some((r) => r.rating) ? [{ key: 'rating', label: t('rating'), width: 'sm' as const }] : []),
                { key: 'current', label: t('payFullTime'), type: 'number' },
                { key: 'position', label: t('position'), type: 'number' },
                { key: 'suggestion', label: t('suggestion'), type: 'number' },
                { key: 'raise', label: t('raise'), type: 'number' },
                { key: 'newBase', label: t('newFullTime'), type: 'number' },
                // What else is proposed and where the row stands go in a second line, so a manager's screen keeps every column.
                { key: 'extra', label: t('alsoProposed'), type: 'subtitle' },
                ...(s.rows.some((r) => r.newPosition !== null) ? [{ key: 'newPosition', label: t('newPosition'), type: 'number' as const, width: 'sm' as const }] : []),
                { key: 'holder', label: t('heldBy'), type: 'person' },
                { key: 'state', label: t('state'), type: 'subtitle', wrap: true },
                ...(s.rows.some((r) => r.letter) ? [{ key: 'letter', label: t('letter'), width: 'sm' as const }] : []),
              ]}
              rows={s.rows.map((r) => ({
                id: r.id,
                name: r.name,
                job: r.jobTitle ?? '',
                rating: r.rating ?? '',
                current: amount(r.fullTime),
                position: percent(r.position),
                suggestion: r.state === 'ineligible' ? '' : percent(r.suggestion),
                raise: percent(r.raisePercent),
                // The list compares everyone as a year at full time, like the current pay; the dialog keeps the amount as paid.
                newBase: r.newBase && r.base && r.fullTime && cents(r.base.amount) > 0 ? amount({ amount: fromCents(Math.round((cents(r.fullTime.amount) * cents(r.newBase.amount)) / cents(r.base.amount))), currency: r.fullTime.currency }) : '',
                newPosition: percent(r.newPosition),
                extra: [r.newJob ? t('promotion') : null, r.newTargetBonus ? t('targetBonusShort', { amount: amount(r.newTargetBonus) }) : null, r.oneTime ? t('oneTimeShort', { amount: amount(r.oneTime) }) : null].filter(Boolean).join(' · '),
                holder: r.holder ?? '',
                letter: r.letter ? t(`letterState_${r.letter}` as Key) : '',
                state: r.state === 'ineligible' ? t(`reason_${r.reason ?? 'noPay'}` as Key) : r.problem ? t(`problem_${r.problem}` as Key) : t(`rowState_${r.state}` as Key),
              }))}
              onRowPress={(id) => setRow(s.rows.find((r) => r.id === id) ?? null)}
            />
          ) : (
            <EmptyState icon="users" title={t('noRowsTitle')} description={t('noRowsHint')} />
          )}
        </Section>
      </Stack>
      <CycleDialog open={editing} cycle={c} onClose={() => setEditing(false)} />
      <ProposalDialog row={row} effective={c.effectiveDate} onClose={() => setRow(null)} />
      <GuidelineDialog guide={guide} cycle={c.id} onClose={() => setGuide(null)} />
      <LetterPreviewDialog open={previewing} cycle={c.id} onClose={() => setPreviewing(false)} />
      <RatingsDialog open={importing} cycle={c.id} onClose={() => setImporting(false)} />
    </Page>
  )
}

function GuidelineTable({ guides, onPress, onDelete }: { guides: Guide[]; onPress: (g: Guide) => void; onDelete: (id: string) => void }) {
  const { t, percent } = useT()
  const places = useReadAction<BandData>(app, 'bandData', {}, { collections: [] })
  const name = new Map([...(places.data?.legalEntities ?? []), ...(places.data?.locations ?? [])].map((p) => [p.ref, p.name]))
  const cond = (g: Guide) =>
    [g.legalEntity ? name.get(g.legalEntity) : null, g.location ? name.get(g.location) : null, g.standing ? t(`standing_${g.standing}` as Key) : null, g.rating ? t('ratingIs', { rating: g.rating }) : null].filter(Boolean).join(' · ') || t('everyone')
  return (
    <Table
      columns={[
        { key: 'who', label: t('appliesTo') },
        { key: 'percent', label: t('raise'), type: 'number', width: 'sm' },
      ]}
      rows={guides.map((g) => ({ id: g.id, who: cond(g), percent: percent(g.percent) }))}
      onRowPress={(id) => {
        const g = guides.find((x) => x.id === id)
        if (g) onPress(g)
      }}
      rowMenu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }]}
      onRowAction={({ rowId }) => onDelete(rowId)}
    />
  )
}

function GuidelineDialog({ guide, cycle, onClose }: { guide: Guide | 'new' | null; cycle: string; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveGuideline')
  const places = useReadAction<BandData>(app, 'bandData', guide === null ? null : {}, { collections: [] })
  const existing = guide && guide !== 'new' ? guide : null
  const [form, setForm] = useState({ legalEntity: ANY, location: ANY, standing: ANY, rating: '', percent: '3' })
  useEffect(() => {
    setForm(existing ? { legalEntity: existing.legalEntity ?? ANY, location: existing.location ?? ANY, standing: existing.standing ?? ANY, rating: existing.rating ?? '', percent: String(existing.percent) } : { legalEntity: ANY, location: ANY, standing: ANY, rating: '', percent: '3' })
    // Filled when another guideline is opened.
  }, [guide === null ? null : (existing?.id ?? 'new')])
  const pick = (v: string) => (v === ANY ? null : v)
  async function submit() {
    const ok = await attempt(t, () => save.run({ ...(existing ? { guideline: existing.id } : {}), cycle, legalEntity: pick(form.legalEntity), location: pick(form.location), standing: pick(form.standing), rating: form.rating.trim() || null, percent: Number(form.percent.replace(',', '.')) }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open={guide !== null}
      size="sm"
      title={existing ? t('guideline') : t('newGuideline')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" loading={save.loading} disabled={!form.percent.trim()} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Text tone="muted">{t('guidelineDialogHint')}</Text>
          <Select label={t('legalEntity')} value={form.legalEntity} options={[{ value: ANY, label: t('everyone') }, ...(places.data?.legalEntities ?? []).map((e) => ({ value: e.ref, label: e.name }))]} onChange={(v) => setForm((f) => ({ ...f, legalEntity: v }))} />
          <Select label={t('location')} value={form.location} options={[{ value: ANY, label: t('everyone') }, ...(places.data?.locations ?? []).map((l) => ({ value: l.ref, label: l.name }))]} onChange={(v) => setForm((f) => ({ ...f, location: v }))} />
          <Select label={t('standingInBand')} value={form.standing} options={[{ value: ANY, label: t('everyone') }, ...(['below', 'within', 'above'] as const).map((x) => ({ value: x, label: t(`standing_${x}` as Key) }))]} onChange={(v) => setForm((f) => ({ ...f, standing: v }))} />
          <TextField label={t('rating')} description={t('ratingConditionHint')} value={form.rating} onChange={(v) => setForm((f) => ({ ...f, rating: v }))} />
          <TextField label={t('raise')} type="number" min="-50" max="50" step="0.5" suffix="%" value={form.percent} onChange={(v) => setForm((f) => ({ ...f, percent: v }))} required />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The proposal for one person: a new base pay or a raise in percent, a promotion, a target bonus, a one-time payment. */
function ProposalDialog({ row, effective, onClose }: { row: Row | null; effective: string | null; onClose: () => void }) {
  const { t, money, percent, locale } = useT()
  const save = useAction(app, 'propose')
  const jobs = useReadAction<BandData>(app, 'bandData', row?.editable ? {} : null, { collections: [] })
  const [form, setForm] = useState({ raise: '', newBase: '', newJob: ANY, target: '', oneTime: '', effectiveDate: '', note: '' })
  useEffect(() => {
    if (!row) return
    setForm({
      raise: row.raisePercent === null ? '' : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(row.raisePercent),
      newBase: row.newBase ? amountText(row.newBase.amount, locale) : '',
      newJob: row.newJob ?? ANY,
      target: row.newTargetBonus ? amountText(row.newTargetBonus.amount, locale) : '',
      oneTime: row.oneTime ? amountText(row.oneTime.amount, locale) : '',
      effectiveDate: row.effectiveDate ?? effective ?? '',
      note: row.note ?? '',
    })
    // Filled when another person is opened.
  }, [row?.id ?? null])
  if (!row) return null
  const currency = row.base?.currency ?? ''
  const symbol = currencySymbol(currency, locale)
  const withCode = (label: string) => (symbol ? label : `${label} (${currency})`)
  const num = (v: string) => readNumber(v, locale) ?? ''
  /** Typing a percent fills the new base pay, rounded to whole units; typing an amount shows its percent. */
  const fromPercent = (p: string) => {
    const n = num(p) ? Number(num(p)) : NaN
    setForm((f) => ({ ...f, raise: p, newBase: row.base && p.trim() && Number.isFinite(n) ? amountText(fromCents(Math.round((cents(row.base.amount) * (1 + n / 100)) / 100) * 100), locale) : f.newBase }))
  }
  const fromAmount = (a: string) => {
    const n = num(a) ? Number(num(a)) : NaN
    setForm((f) => ({ ...f, newBase: a, raise: row.base && a.trim() && Number.isFinite(n) ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(Math.round(((n * 100 - cents(row.base.amount)) / cents(row.base.amount)) * 1000) / 10) : '' }))
  }
  const m = (v: string) => (v.trim() ? { amount: num(v), currency } : null)
  async function submit() {
    if (!row) return
    const ok = await attempt(t, () => save.run({ participant: row.id, newBase: m(form.newBase), newJob: form.newJob === ANY ? null : form.newJob, newTargetBonus: m(form.target), oneTime: m(form.oneTime), effectiveDate: form.effectiveDate || null, note: form.note.trim() || null }))
    if (ok) onClose()
  }
  const ro = !row.editable
  return (
    <Dialog
      open
      size="md"
      title={row.name}
      description={ro ? t(row.state === 'ineligible' ? `reason_${row.reason ?? 'noPay'}` as Key : 'proposalReadOnly') : t('proposalHint', { current: `${money(row.base)} ${t(`per_${row.interval ?? 'month'}` as Key)}` })}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t(ro ? 'close' : 'cancel')}</Button>
          {ro ? null : <Button variant="primary" loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>}
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Text tone="muted">{t('suggestionIs', { percent: percent(row.suggestion) })}</Text>
          <TextField label={t('raise')} suffix="%" value={form.raise} disabled={ro} onChange={fromPercent} />
          <TextField label={withCode(t('newBase'))} description={t(`per_${row.interval ?? 'month'}` as Key)} prefix={symbol ?? undefined} value={form.newBase} disabled={ro} onChange={fromAmount} />
          <Select label={t('promotionTo')} value={form.newJob} disabled={ro} options={[{ value: ANY, label: t('noPromotion') }, ...(jobs.data?.jobs ?? []).filter((j) => j.ref !== row.job).map((j) => ({ value: j.ref, label: j.name }))]} onChange={(v) => setForm((f) => ({ ...f, newJob: v }))} />
          <TextField label={withCode(t('newTargetBonus'))} description={row.targetBonus ? t('targetBonusNow', { amount: money(row.targetBonus) }) : t('targetBonusNone')} prefix={symbol ?? undefined} value={form.target} disabled={ro} onChange={(v) => setForm((f) => ({ ...f, target: v }))} />
          <TextField label={withCode(t('oneTime'))} prefix={symbol ?? undefined} value={form.oneTime} disabled={ro} onChange={(v) => setForm((f) => ({ ...f, oneTime: v }))} />
          <TextField label={t('effectiveFrom')} type="date" value={form.effectiveDate} disabled={ro} onChange={(v) => setForm((f) => ({ ...f, effectiveDate: v }))} />
          <TextField label={t('note')} multiline value={form.note} disabled={ro} onChange={(v) => setForm((f) => ({ ...f, note: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** The worksheet as a CSV file in the reader's language: what the page shows, amounts as numbers with their currency. */
function worksheetColumns(t: ReturnType<typeof useT>['t']): CsvColumn<Row>[] {
  const num = (m: Money | null) => (m ? Number(m.amount) : null)
  return [
    { header: t('person'), value: (r) => r.name },
    { header: t('personnelNumber'), value: (r) => r.personnelNumber },
    { header: t('job'), value: (r) => r.jobTitle },
    { header: t('rating'), value: (r) => r.rating },
    { header: t('currency'), value: (r) => r.base?.currency ?? null },
    { header: t('payFullTime'), value: (r) => num(r.fullTime) },
    { header: t('position'), value: (r) => r.position },
    { header: t('suggestion'), value: (r) => r.suggestion },
    { header: t('raise'), value: (r) => r.raisePercent },
    { header: t('newBase'), value: (r) => num(r.newBase) },
    { header: t('newPosition'), value: (r) => r.newPosition },
    { header: t('per'), value: (r) => (r.interval ? t(`per_${r.interval}` as Key) : null) },
    { header: t('promotion'), value: (r) => (r.newJob ? t('yes') : null) },
    { header: t('newTargetBonus'), value: (r) => num(r.newTargetBonus) },
    { header: t('oneTime'), value: (r) => num(r.oneTime) },
    { header: t('effectiveFrom'), value: (r) => (r.effectiveDate ? { day: r.effectiveDate } : null) },
    { header: t('state'), value: (r) => (r.state === 'ineligible' ? t(`reason_${r.reason ?? 'noPay'}` as Key) : t(`rowState_${r.state}` as Key)) },
    { header: t('note'), value: (r) => r.note },
  ]
}

/** Ratings pasted from a list or a performance tool, one person per line. */
function RatingsDialog({ open, cycle, onClose }: { open: boolean; cycle: string; onClose: () => void }) {
  const { t } = useT()
  const run = useAction<{ rated: number; unmatched: string[] }>(app, 'importRatings')
  const [text, setText] = useState('')
  const [result, setResult] = useState<{ rated: number; unmatched: string[] } | null>(null)
  useEffect(() => {
    if (open) {
      setText('')
      setResult(null)
    }
  }, [open])
  async function submit() {
    await attempt(t, async () => setResult((await run.run({ cycle, text })) ?? null))
  }
  return (
    <Dialog
      open={open}
      size="md"
      title={t('importRatings')}
      description={t('importRatingsHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t(result ? 'close' : 'cancel')}</Button>
          {result ? null : <Button variant="primary" disabled={!text.trim()} loading={run.loading} onPress={() => void submit()}>{t('import')}</Button>}
        </Stack>
      }
    >
      <Stack gap="md">
        <TextField label={t('ratings')} multiline placeholder={'1001;Exceeds\n1002;Meets'} value={text} onChange={setText} />
        {result ? <Banner tone={result.unmatched.length ? 'warning' : 'success'} title={t('ratingsImported', { n: result.rated })}>{result.unmatched.length ? t('ratingsUnmatched', { names: result.unmatched.join(', ') }) : t('ratingsAllMatched')}</Banner> : null}
      </Stack>
    </Dialog>
  )
}

/** HR's overview of a cycle: each manager's share of the budget, what they proposed and what is left; over budget first. */
function HoldersSection({ holders }: { holders: NonNullable<Sheet['holders']> }) {
  const { t, money } = useT()
  const [onlyOver, setOnlyOver] = useState(false)
  const over = (h: (typeof holders)[number]) => cents(h.budget.left) < 0
  const shown = holders.filter((h) => !onlyOver || over(h)).sort((a, b) => cents(a.budget.left) - cents(b.budget.left))
  const amount = (v: string, currency: string) => money({ amount: v, currency })
  return (
    <Section title={t('holdersTitle')} description={t('holdersHint')} actions={<Switch label={t('onlyOverBudget')} checked={onlyOver} onChange={setOnlyOver} />}>
      <Table
        columns={[
          { key: 'holder', label: t('heldBy'), type: 'person' },
          { key: 'people', label: t('people'), type: 'number', width: 'sm' },
          { key: 'budget', label: t('budget'), type: 'number' },
          { key: 'spent', label: t('spent'), type: 'number' },
          { key: 'left', label: t('left'), type: 'number' },
          { key: 'state', label: t('state'), type: 'badge', tones: { [t('overBudget')]: 'danger', [t('withinBudget')]: 'success' } },
        ]}
        rows={shown.map((h) => ({ id: h.holder, holder: h.holder, people: String(h.people), budget: amount(h.budget.budget, h.budget.currency), spent: amount(h.budget.spent, h.budget.currency), left: amount(h.budget.left, h.budget.currency), state: t(over(h) ? 'overBudget' : 'withinBudget') }))}
      />
    </Section>
  )
}
