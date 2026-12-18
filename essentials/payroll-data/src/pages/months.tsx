import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Heading, notify, Page, Section, Select, Skeleton, Stack, Stat, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { monthShows, type Check, type Figures } from '../../shared/close'
import type { FieldDef, Values } from '../../rules/fields'
import { FieldsForm, areaKey } from '../fields'
import { fieldsText, ruleKey, type Key } from '../../shared/strings'
import { Help, NoPeople, PayrollOnly, usePeopleReady } from '../help'
import { attempt, formatDate, formatMoney, formatMonth, startEntity, useHrNames, useRoles, useT, type T } from '../i18n'
import type { Entity } from './home'
import { RulesButton } from './rules'
import { Confirm } from '../confirm'

type Shown = Check & { passed?: { reason: string; by: string } }
type Row = { employment: string; name: string; personnelNumber: string | null; checks: Shown[]; blocked: boolean; monthlyBase: { amount: number; currency: string } | null; prorated: { amount: { amount: number; currency: string } } | null; absences: number; timeState: string | null; corrections: number }
type Question = { absence: string; type: string; from: string; to: string; fields: FieldDef[]; values: Values }
type ExitNotes = { garnishments: string | null; unpaidDues: string | null }
type Overview = { entityChecks?: Check[]; state: 'open' | 'inApproval' | 'closed'; people: Row[]; keyFigures: { people: number; blocked: number; starters: number; leavers: number; totals: Record<string, number> }; sources?: Record<string, string>; timeMonth?: string; canReopen: boolean; close: { reopenReason?: string | null; approval?: string | null; approvalIssue?: string | null } | null }

const stateKey = (s: string) => `close_${s}` as Key
const kindKey = (k: string) => `componentKind_${k === 'other' ? 'otherValue' : k.replace(/-/g, '_')}` as Key

/** The pay of one person in the month as HR Core gives it: base pay, the pro rata hint, the components due and Leave's balance. */
function PayTable({ t, f, locale }: { t: T; f: Figures; locale: string }) {
  const hr = useHrNames()
  const money = (m: { amount: number; currency: string }) => formatMoney(m.amount, m.currency, locale)
  const rows: { id: string; what: string; amount: string }[] = []
  if (f.base) rows.push({ id: 'base', what: t('basePay'), amount: t(f.base.interval === 'hour' ? 'perHour' : f.base.interval === 'year' ? 'perYear' : 'perMonth', { amount: money(f.base.amount) }) })
  if (f.prorated) rows.push({ id: 'prorated', what: t('proRataForChecking'), amount: money(f.prorated.amount) })
  f.components.forEach((c, i) => rows.push({ id: `c${i}`, what: `${hr('payComponent', 'kind', c.kind, t(kindKey(c.kind)))}${c.name ? `: ${c.name}` : ''} (${hr('payComponent', 'recurrence', c.recurrence, t(`recurrence_${c.recurrence.replace(/-/g, '_')}` as Key))})`, amount: money(c.amount) }))
  if (f.balance) rows.push({ id: 'balance', what: `${t('leaveBalance')} (${formatDate(f.balance.on, locale)})`, amount: `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(f.balance.available)} ${t(f.balance.unit === 'hours' ? 'unit_hours' : 'unit_days', { count: f.balance.available })}` })
  return (
    <Section title={t('payThisMonth')} description={t('payThisMonthHint')} actions={<Help terms={['payComponents', 'proRata']} />}>
      {rows.length ? <Table columns={[{ key: 'what', label: t('payItem') }, { key: 'amount', label: t('value'), width: 'sm' }]} rows={rows} /> : <Text tone="muted">{t('noPayThisMonth')}</Text>}
    </Section>
  )
}

/** A check of the checklist in the person's language, numbers and days in their format. */
export function checkText(t: T, c: Check, locale: string): string {
  const data = Object.fromEntries(Object.entries(c.data ?? {}).map(([k, v]) => [k, k === 'method' ? t(`proration_${String(v).replace(/-/g, '_')}` as Key) : k === 'fields' ? fieldsText(t, String(v)) : k === 'area' ? t(areaKey(String(v))) : typeof v === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v) : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? formatDate(String(v), locale) : /^\d{4}-\d{2}$/.test(String(v)) ? formatMonth(String(v), locale) : String(v)]))
  return t(ruleKey(c.rule), data)
}

/** For a leaver's exit month: what the exit documents carry from payroll (OP24), read by HR Offboarding through payroll-exit@1. */
function ExitForm({ legalEntity, month, employment, exit }: { legalEntity: string; month: string; employment: string; exit: ExitNotes }) {
  const { t } = useT()
  const review = useAction(app, 'reviewPerson')
  const [garnishments, setGarnishments] = useState(exit.garnishments ?? '')
  const [unpaidDues, setUnpaidDues] = useState(exit.unpaidDues ?? '')
  return (
    <Section title={t('exitNotes')} description={t('exitNotesHint')} actions={<Help terms={['exitNotes']} />}>
    <Form onSubmit={() => void attempt(t, () => review.run({ legalEntity, month, employment, garnishments, unpaidDues }))}>
      <TextField label={t('exitGarnishments')} description={t('exitGarnishmentsHint')} multiline value={garnishments} onChange={setGarnishments} />
      <TextField label={t('exitUnpaidDues')} description={t('exitUnpaidDuesHint')} multiline value={unpaidDues} onChange={setUnpaidDues} />
      <Button variant="secondary" type="submit" loading={review.loading}>
        {t('save')}
      </Button>
    </Form>
    </Section>
  )
}

/** The payroll questions of one absence, answered by HR (sections 6, 8). */
function QuestionForm({ legalEntity, month, employment, q }: { legalEntity: string; month: string; employment: string; q: Question }) {
  const { t, locale } = useT()
  const answer = useAction(app, 'answerAbsence')
  const [values, setValues] = useState<Values>(q.values)
  return (
    <Form onSubmit={() => void attempt(t, () => answer.run({ legalEntity, month, employment, absence: q.absence, values }))}>
      <Text weight="medium">{t('questionsFor', { from: formatDate(q.from, locale), to: formatDate(q.to, locale) })}</Text>
      <FieldsForm t={t} defs={q.fields} values={values} onChange={setValues} />
      <Button variant="secondary" type="submit" loading={answer.loading}>
        {t('save')}
      </Button>
    </Form>
  )
}

function PersonDialog({ legalEntity, month, row, open, onClose }: { legalEntity: string; month: string; row: Row; open: boolean; onClose: () => void }) {
  const { t, locale } = useT()
  const review = useAction(app, 'reviewPerson')
  const detail = useReadAction<{ data: { questions?: Question[]; figures?: Figures; exit?: ExitNotes | null } }>(app, 'personMonth', open ? { legalEntity, month, employment: row.employment } : null, { collections: ['answers', 'reviews'] })
  const [passing, setPassing] = useState<Shown | null>(null)
  const [note, setNote] = useState('')
  // Row actions stand on every row (OPEN-267 #19): a row that does not fit says why instead of failing.
  function onCheck(actionId: string, c: Shown | undefined) {
    if (!c) return
    if (actionId === 'pass') {
      if (c.level === 'error') return void notify({ message: t('cannotPassError'), tone: 'neutral' })
      if (c.level === 'info' || c.passed) return void notify({ message: t(c.passed ? 'alreadyPassed' : 'nothingToPass'), tone: 'neutral' })
      return setPassing(c)
    }
    if (!c.passed) return void notify({ message: t('notPassed'), tone: 'neutral' })
    void attempt(t, () => review.run({ legalEntity, month, employment: row.employment, unpass: c.rule }))
  }
  return (
    <Dialog open size="lg" title={row.name} description={row.personnelNumber ? t('personnelNumberIs', { number: row.personnelNumber }) : ''} onClose={onClose}>
      <Stack gap="md">
        <Section title={t('checklist')} description={t('checklistHint')} actions={<Help terms={['checks', 'passWarning', 'heldBack']} />}>
          {row.checks.length === 0 ? (
            <Text tone="muted">{t('noChecks')}</Text>
          ) : (
            <Table
              columns={[
                { key: 'level', label: t('checkLevel'), type: 'badge', width: 'sm', tones: { [t('level_error')]: 'danger', [t('level_warning')]: 'warning', [t('level_info')]: 'neutral', [t('passed')]: 'success' } },
                { key: 'text', label: t('checkWhat') },
                { key: 'reason', label: t('passReasonColumn') },
              ]}
              rows={row.checks.map((c) => ({ id: c.rule, level: c.passed ? t('passed') : t(`level_${c.level}` as Key), text: checkText(t, c, locale), reason: c.passed?.reason ?? '' }))}
              rowActions={open ? [{ id: 'pass', label: t('pass'), icon: 'check' }, { id: 'takeBack', label: t('takeBack'), icon: 'undo' }] : []}
              onRowAction={(d) => onCheck(d.actionId, row.checks.find((c) => c.rule === d.rowId))}
            />
          )}
        </Section>
        {detail.data?.data.figures && <PayTable t={t} f={detail.data.data.figures} locale={locale} />}
        {(detail.data?.data.questions ?? []).length > 0 && (
          <Section title={t('absenceQuestions')} description={t('absenceQuestionsHint')} actions={<Help terms={['absenceQuestions']} />}>
            {(detail.data?.data.questions ?? []).map((q) => (
              <QuestionForm key={q.absence} legalEntity={legalEntity} month={month} employment={row.employment} q={q} />
            ))}
          </Section>
        )}
        {open && detail.data?.data.exit && <ExitForm key={row.employment} legalEntity={legalEntity} month={month} employment={row.employment} exit={detail.data.data.exit} />}
        {open && (
          <Section title={t('note')} description={t('noteForMonthHint')}>
            <Form onSubmit={() => void attempt(t, () => review.run({ legalEntity, month, employment: row.employment, note }))}>
              <TextField label={t('noteForMonth')} multiline value={note} onChange={setNote} />
              <Button variant="secondary" type="submit" loading={review.loading}>
                {t('save')}
              </Button>
            </Form>
          </Section>
        )}
      </Stack>
      {passing && (
        <Confirm
          title={t('passTitle')}
          text={checkText(t, passing, locale)}
          action={t('pass')}
          note={{ label: t('passReason'), hint: t('passReasonHint') }}
          noteRequired
          loading={review.loading}
          onConfirm={(reason) => attempt(t, () => review.run({ legalEntity, month, employment: row.employment, pass: passing.rule, reason }))}
          onClose={() => setPassing(null)}
        />
      )}
    </Dialog>
  )
}

function MonthView({ entity, month, onBack }: { entity: Entity; month: string; onBack: () => void }) {
  const { t, locale } = useT()
  const res = useReadAction<{ data: Overview }>(app, 'monthOverview', { legalEntity: entity.ref, month }, { collections: ['closes', 'reviews', 'records'] })
  const close = useAction(app, 'closeMonth')
  const reopen = useAction(app, 'reopenMonth')
  const withdraw = useAction(app, 'withdrawClose')
  const [person, setPerson] = useState<Row | null>(null)
  const [asking, setAsking] = useState<'close' | 'withdraw' | 'reopen' | null>(null)
  const v = res.data?.data
  const names = { month: formatMonth(month, locale), name: entity.name }
  const hrCoreEmpty = usePeopleReady(Boolean(v) && monthShows(v, res.loading) === 'empty') === false
  const missingSources = Object.entries(v?.sources ?? {}).filter(([, s]) => s !== 'ok').map(([k]) => t(`source_${k}` as Key))
  return (
    <Stack gap="md">
      <Stack direction="horizontal" justify="between" align="center" wrap>
        <Heading level={2}>
          {entity.name} · {formatMonth(month, locale)} · {v ? t(stateKey(v.state)) : ''}
        </Heading>
        <Button variant="secondary" onPress={onBack}>
          {t('back')}
        </Button>
      </Stack>
      {missingSources.length > 0 && (
        <Banner tone="warning" title={t('sourcesMissing')}>
          {missingSources.join(', ')}
        </Banner>
      )}
      {(v?.entityChecks ?? []).map((c) => (
        <Banner key={c.rule} tone="info" title={checkText(t, c, locale)} />
      ))}
      {v?.timeMonth && v.timeMonth !== month && <Text tone="muted">{t('variableFrom', { month: formatMonth(v.timeMonth, locale) })}</Text>}
      {v && (
        <Stack direction="horizontal" wrap gap="md">
          <Stat label={t('people')} value={String(v.keyFigures.people)} />
          <Stat label={t('heldBack')} value={String(v.keyFigures.blocked)} {...(v.keyFigures.blocked ? { tone: 'warning' as const } : {})} />
          <Stat label={t('starters')} value={String(v.keyFigures.starters)} />
          <Stat label={t('leavers')} value={String(v.keyFigures.leavers)} />
          {Object.entries(v.keyFigures.totals).map(([currency, amount]) => (
            <Stat key={currency} label={t('baseTotal')} value={formatMoney(amount, currency, locale)} />
          ))}
        </Stack>
      )}
      {v?.state === 'inApproval' &&
        (v.close?.approvalIssue ? (
          <Banner tone="danger" title={t('approvalNotAsked')}>
            {t(`approvalIssue_${v.close.approvalIssue}` as Key)}
          </Banner>
        ) : (
          <Banner tone="info" title={t(stateKey(v.state))}>
            {t(v.close?.approval ? 'approvalAsked' : 'approvalAsking')}
          </Banner>
        ))}
      {monthShows(v, res.loading) === 'loading' ? (
        <Stack gap="sm">
          <Text tone="muted">{t('loadingMonth')}</Text>
          <Skeleton variant="list" lines={6} />
        </Stack>
      ) : v && monthShows(v, res.loading) === 'people' ? (
        <Section title={t('peopleThisMonth')} description={t('peopleThisMonthHint')} actions={<Help terms={['checks', 'heldBack', 'proRata', 'variableItems']} />}>
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'number', label: t('personnelNumber'), width: 'sm' },
            { key: 'base', label: t('basePay') },
            { key: 'checks', label: t('checklist') },
            { key: 'state', label: t('state'), width: 'sm' },
          ]}
          rows={v.people.map((p) => {
            const errors = p.checks.filter((c) => c.level === 'error').length
            const warnings = p.checks.filter((c) => c.level === 'warning' && !c.passed).length
            const base = p.prorated?.amount ?? p.monthlyBase
            return {
              id: p.employment,
              name: p.name,
              number: p.personnelNumber ?? '',
              base: base ? `${formatMoney(base.amount, base.currency, locale)}${p.prorated ? ` (${t('forChecking')})` : ''}` : '—',
              checks: `${t('errorCount', { count: errors })}, ${t('warningCount', { count: warnings })}`,
              state: p.blocked ? t('heldBack') : t('ready'),
            }
          })}
          rowActions={[{ id: 'open', label: t('open'), icon: 'chevron-right' }]}
          onRowAction={(d) => setPerson(v.people.find((p) => p.employment === d.rowId) ?? null)}
          onRowPress={(id) => setPerson(v.people.find((p) => p.employment === id) ?? null)}
        />
        </Section>
      ) : hrCoreEmpty ? (
        <NoPeople />
      ) : (
        <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
      )}
      {v && (v.state !== 'closed' || v.canReopen) && (
        <Section title={t(v.state === 'closed' ? 'reopenTitle' : 'closeTitle')} description={t(v.state === 'open' ? 'closeHint' : v.state === 'inApproval' ? 'inApprovalHint' : 'reopenHint')} actions={<Help terms={v.state === 'closed' ? ['reopen', 'correction'] : ['monthClose', 'fourEyes', 'handover']} />}>
          <Stack direction="horizontal" gap="sm" wrap>
            {v.state === 'open' && (
              <Button variant="primary" icon="lock" onPress={() => setAsking('close')}>
                {t('closeMonth')}
              </Button>
            )}
            {v.state === 'inApproval' && (
              <Button variant="secondary" icon="undo" onPress={() => setAsking('withdraw')}>
                {t('withdrawClose')}
              </Button>
            )}
            {v.canReopen && (
              <Button variant="secondary" icon="undo" onPress={() => setAsking('reopen')}>
                {t('reopen')}
              </Button>
            )}
          </Stack>
        </Section>
      )}
      {asking === 'close' && v && (
        <Confirm
          title={t('closeConfirmTitle', names)}
          text={v.keyFigures.blocked ? `${t('closeConfirmText')} ${t('closeConfirmHeld', { count: v.keyFigures.blocked })}` : t('closeConfirmText')}
          action={t('closeMonth')}
          loading={close.loading}
          onConfirm={() => attempt(t, () => close.run({ legalEntity: entity.ref, month }))}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === 'withdraw' && (
        <Confirm
          title={t('withdrawConfirmTitle', names)}
          text={t('withdrawConfirmText')}
          action={t('withdrawClose')}
          loading={withdraw.loading}
          onConfirm={() => attempt(t, () => withdraw.run({ legalEntity: entity.ref, month }))}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === 'reopen' && (
        <Confirm
          title={t('reopenConfirmTitle', names)}
          text={t('reopenConfirmText')}
          action={t('reopen')}
          note={{ label: t('reopenReason'), hint: t('reopenReasonHint') }}
          noteRequired
          loading={reopen.loading}
          onConfirm={(reason) => attempt(t, () => reopen.run({ legalEntity: entity.ref, month, reason }))}
          onClose={() => setAsking(null)}
        />
      )}
      {person && <PersonDialog legalEntity={entity.ref} month={month} row={person} open={v?.state === 'open'} onClose={() => setPerson(null)} />}
    </Stack>
  )
}

/** The month close per legal entity (P8): the months with their state, then one month's people and checklist. */
export function MonthsPage() {
  const { t, locale } = useT()
  const { payroll, payrollOf, loading: rolesLoading } = useRoles()
  const entities = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const [chosen, setChosen] = useState<string | null>(null)
  const [month, setMonth] = useState<string | null>(null)
  const entity = (entities.data?.items ?? []).find((e) => e.ref === chosen) ?? startEntity(entities.data?.items ?? [], payrollOf)
  const all = entities.data?.items ?? []
  const list = useReadAction<{ items: { month: string; state: string; people: number | null; blocked: number | null; closedAt: string | null }[] }>(app, 'closeList', payroll && entity ? { legalEntity: entity.ref } : null, { collections: ['closes'] })
  // Without legal entities HR Core is missing or empty; when it has no people either, adding them is the first step.
  const hrCoreEmpty = usePeopleReady(payroll && !entities.loading && !all.length) === false
  return (
    <Page
      title={t('months')}
      subtitle={t('monthsHint')}
      icon="calendar"
      actions={
        payroll ? (
          <Stack direction="horizontal" gap="sm" align="center">
            {all.length > 0 && <RulesButton entities={all} />}
            <Help terms={['monthClose', 'handover', 'heldBack', 'fourEyes', 'correction']} />
          </Stack>
        ) : undefined
      }
    >
      <Stack gap="md">
        {all.length > 1 && <Select label={t('legalEntity')} value={entity?.ref ?? ''} options={all.map((e) => ({ value: e.ref, label: e.name }))} onChange={(v) => { setChosen(v); setMonth(null) }} />}
        {!rolesLoading && !payroll ? (
          <PayrollOnly />
        ) : payroll && !entities.loading && !all.length ? (
          hrCoreEmpty ? <NoPeople /> : <EmptyState icon="building" title={t('noEntities')} description={t('noEntitiesHint')} />
        ) : entity && month ? (
          <MonthView entity={entity} month={month} onBack={() => setMonth(null)} />
        ) : (
          <Section title={entity ? t('monthsOf', { name: entity.name }) : t('months')} description={t('monthsListHint')}>
          <Table
            columns={[
              { key: 'month', label: t('month') },
              { key: 'state', label: t('state') },
              { key: 'people', label: t('people'), width: 'sm' },
              { key: 'blocked', label: t('heldBack'), width: 'sm' },
              { key: 'closedAt', label: t('closedAt') },
            ]}
            rows={(list.data?.items ?? []).map((m) => ({ id: m.month, month: formatMonth(m.month, locale), state: t(stateKey(m.state)), people: m.people === null ? '—' : String(m.people), blocked: m.blocked === null ? '—' : String(m.blocked), closedAt: m.closedAt ? formatDate(m.closedAt, locale) : '—' }))}
            rowActions={[{ id: 'open', label: t('open'), icon: 'chevron-right' }]}
            onRowAction={(d) => setMonth(d.rowId)}
            onRowPress={setMonth}
          />
          </Section>
        )}
      </Stack>
    </Page>
  )
}
