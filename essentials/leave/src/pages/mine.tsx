import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Calendar, Checkbox, Dialog, EmptyState, Form, Grid, Page, Section, Select, Stack, Stat, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help, NoPeople, usePeopleReady } from '../help'
import { attempt, countryName, formatDate, formatNumber, periodText, typeName, useAccess, useT } from '../i18n'

type TypeInfo = { key: string; name: string | null; counts: string; approval: string; halfDays: boolean; source: string; health: boolean; bookedBy?: 'hr'; perChild?: boolean; inHours?: boolean }
type Line = { year: number; part: string; granted: number; taken: number; expired?: number; paidOut?: number; left: number; expiresOn: string | null; later?: { on: string; amount: number } }
export type Account = { employment: string | null; unit: 'days' | 'hours' | null; rules: string; country: string | null; plan?: boolean; lines: Line[]; pending: number; available: number; types: TypeInfo[]; timeZone?: string }

const TONE = { requested: 'warning', approved: 'success', rejected: 'danger', withdrawn: 'neutral', cancelled: 'neutral' } as const

/** Leave of a year that only days from a later day on may use, such as Polish supplementary leave. */
export function LaterLeave({ account }: { account: Account }) {
  const { t, locale } = useT()
  const unit = t(account.unit === 'hours' ? 'unit_hours' : 'unit_days')
  return account.lines.map((l) =>
    l.later ? (
      <Text key={`${l.year}:${l.part}`} tone="muted">
        {t('laterLeave', { year: String(l.year), amount: t('amountUnit', { amount: formatNumber(l.later.amount, locale), unit }), date: formatDate(l.later.on, locale) })}
      </Text>
    ) : null,
  )
}

/** An absence being edited: the request's values to start from. */
export type Editing = { id: string; type: string; startDate: string; endDate: string; half?: string | null; comment?: string | null; planned?: boolean | null; child?: number | null; openEnd?: boolean | null }

export function RequestDialog({ open, account, person, editing, onClose }: { open: boolean; account: Account; person?: string; editing?: Editing; onClose: () => void }) {
  const { t } = useT()
  const request = useAction(app, 'requestAbsence')
  const edit = useAction(app, 'editAbsence')
  const types = account.types.filter((x) => !x.bookedBy || person)
  const [type, setType] = useState(editing?.type ?? types[0]?.key ?? 'vacation')
  const [from, setFrom] = useState(editing?.startDate ?? '')
  const [until, setUntil] = useState(editing && !editing.openEnd ? editing.endDate : '')
  const [half, setHalf] = useState(editing?.half ?? 'none')
  const [comment, setComment] = useState(editing?.comment ?? '')
  const [planned, setPlanned] = useState(Boolean(editing?.planned))
  const [child, setChild] = useState(String(editing?.child ?? 1))
  const [hours, setHours] = useState('')
  const [openEnd, setOpenEnd] = useState(Boolean(editing?.openEnd))
  const chosen = types.find((x) => x.key === type)
  // Only a type that takes nothing (sickness) is asked for without a last day.
  const mayOpen = chosen?.counts === 'none'
  const open_ = mayOpen && openEnd
  async function submit() {
    const values = {
      type,
      startDate: from,
      ...(open_ ? { openEnd: true } : { endDate: until || from }),
      half,
      comment,
      planned: Boolean(account.plan) && planned,
      ...(chosen?.perChild ? { child: Number(child) } : {}),
      ...(chosen?.inHours && hours ? { hours: Number(hours) } : {}),
    }
    const ok = await attempt(t, () =>
      editing ? edit.run({ absence: editing.id, ...values }) : request.run({ ...values, ...(person ? { person } : {}), ...(account.employment ? { employment: account.employment } : {}) }),
    )
    if (ok) {
      setFrom('')
      setUntil('')
      setHalf('none')
      setComment('')
      setOpenEnd(false)
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      title={editing ? t('edit') : person ? t('book') : t('request')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={request.loading || edit.loading} disabled={!from}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Select label={t('type')} value={type} options={types.map((x) => ({ value: x.key, label: typeName(t, x.key, x.name) }))} onChange={setType} />
        <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
        {mayOpen && <Checkbox label={t('openEnd')} checked={openEnd} onChange={setOpenEnd} />}
        {!open_ && <TextField label={t('until')} type="date" value={until} min={from} onChange={setUntil} />}
        {open_ && <Text tone="muted">{t('openEndHint')}</Text>}
        {chosen?.halfDays !== false && (
          <Select label={t('half')} value={half} options={(['none', 'start', 'end', 'both'] as const).map((h) => ({ value: h, label: t(`half_${h}`) }))} onChange={setHalf} />
        )}
        {chosen?.inHours && <TextField label={t('hoursInstead')} type="number" value={hours} onChange={setHours} />}
        {chosen?.perChild && <TextField label={t('child')} type="number" value={child} onChange={setChild} />}
        <TextField label={t('comment')} value={comment} multiline onChange={setComment} />
        {account.plan && (
          <Stack gap="xs">
            <Checkbox label={t('planned')} description={t('plannedHint')} checked={planned} onChange={setPlanned} />
          </Stack>
        )}
      </Form>
    </Dialog>
  )
}

export function RulesBanner({ account }: { account: Account }) {
  const { t, locale } = useT()
  if (account.rules === 'active') return null
  return <Banner tone="warning" title={t(`rules_${account.rules}` as Key, { country: countryName(account.country, locale) })} />
}

type FreeDay = { date: string; kind: 'holiday' | 'company-day'; name: string | null; half: boolean }

/** A month of the person's own absences and the holidays ahead; on a phone a week as an agenda. */
function MonthView({ person, absences }: { person: string; absences: { id: string; startDate: string; endDate: string; type?: string | null; healthType?: string | null; state: string }[] }) {
  const { t } = useT()
  const navigate = useNavigate()
  const days = useReadAction<{ days: FreeDay[] }>(app, 'holidays', { person }, { collections: [] })
  const events = [
    ...absences
      .filter((a) => a.state === 'requested' || a.state === 'approved')
      .map((a) => ({ id: a.id, title: typeName(t, a.healthType || a.type || null), start: a.startDate, end: a.endDate, allDay: true, tone: a.state === 'requested' ? ('warning' as const) : ('success' as const) })),
    ...(days.data?.days ?? []).map((d) => ({ id: `day:${d.date}`, title: d.name ?? t(d.kind === 'company-day' ? 'companyDay' : 'holiday'), start: d.date, end: d.date, allDay: true, tone: 'neutral' as const })),
  ]
  return (
    <Section title={t('monthView')} description={t('monthViewHint')}>
      <Calendar view="month" events={events} label={t('monthView')} onSelect={(id) => !id.startsWith('day:') && navigate(`/absences/${id}`)} />
    </Section>
  )
}

/** The public holidays and company days ahead, as HR Core plans the person's days. */
function Holidays({ person }: { person: string }) {
  const { t, locale } = useT()
  const days = useReadAction<{ days: FreeDay[] }>(app, 'holidays', { person }, { collections: [] })
  const list = days.data?.days ?? []
  if (!list.length) return null
  return (
    <Section title={t('holidays')} description={t('holidaysHint')}>
      <Table
        columns={[
          { key: 'date', label: t('date') },
          { key: 'name', label: t('name') },
        ]}
        rows={list.map((d) => ({
          id: d.date,
          date: formatDate(d.date, locale),
          name: `${d.name ?? (d.kind === 'company-day' ? t('companyDay') : t('holiday'))}${d.half ? ` · ${t('halfDay')}` : ''}`,
        }))}
      />
    </Section>
  )
}

export function MinePage() {
  const { t, locale } = useT()
  const { me, hr } = useAccess()
  const [open, setOpen] = useState(false)
  const account = useReadAction<Account>(app, 'account', me ? {} : null, { collections: ['ledger', 'absences', 'policies', 'types'] })
  const mine = useCollection(app, 'absences', { where: { person: me ?? '' }, orderBy: { field: 'startDate', direction: 'desc' }, limit: 200 })
  const data = account.data
  // Only HR without an employment of their own asks: HR Core may have nobody yet, and then that is the first step.
  const people = usePeopleReady(hr && Boolean(data) && !data?.employment)
  if (!me || !data) return <Page title={t('myLeave')} icon="calendar" />
  if (!data.employment) {
    return (
      <Page title={t('myLeave')} icon="calendar">
        {people === false ? <NoPeople /> : <EmptyState icon="calendar" title={t('rules_no-employment')} description={t(hr ? 'noEmploymentHrHint' : 'noEmploymentHint')} />}
      </Page>
    )
  }
  const unit = t(data.unit === 'hours' ? 'unit_hours' : 'unit_days')
  const amount = (n: number) => t('amountUnit', { amount: formatNumber(n, locale), unit })
  return (
    <Page
      title={t('myLeave')}
      icon="calendar"
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          {t('request')}
        </Button>
      }
    >
      <RulesBanner account={data} />
      <Grid columns={2}>
        <Stat label={t('available')} value={amount(data.available)} {...(data.available < 0 ? { tone: 'danger' as const } : {})} />
        <Stat label={t('pending')} value={amount(data.pending)} />
      </Grid>
      <Section
        title={t('myAccount')}
        description={t('myAccountHint')}
        actions={
          <Help
            topic={t('myAccount')}
            terms={[
              { term: 'available', text: 'term_available' },
              { term: 'part', text: 'term_parts' },
              { term: 'expires', text: 'term_carryOver' },
              { term: 'leaveYear', text: 'term_leaveYear' },
              { term: 'halfDays', text: 'term_halfDaysMine' },
            ]}
          />
        }
      >
        {data.lines.length > 0 ? (
          <Table
            columns={[
              { key: 'year', label: t('year'), width: 'sm' },
              { key: 'part', label: t('part') },
              { key: 'granted', label: t('granted'), align: 'end' },
              { key: 'taken', label: t('taken'), align: 'end' },
              ...(data.lines.some((l) => (l.expired ?? 0) > 0) ? [{ key: 'expired', label: t('kind_expiry'), align: 'end' as const }] : []),
              ...(data.lines.some((l) => (l.paidOut ?? 0) > 0) ? [{ key: 'paidOut', label: t('kind_payout'), align: 'end' as const }] : []),
              { key: 'left', label: t('left'), align: 'end' },
              { key: 'expires', label: t('expires') },
            ]}
            rows={data.lines.map((l) => ({
              id: `${l.year}:${l.part}`,
              year: String(l.year),
              part: t(`part_${l.part}` as Key),
              granted: formatNumber(l.granted, locale),
              taken: formatNumber(l.taken, locale),
              expired: formatNumber(l.expired ?? 0, locale),
              paidOut: formatNumber(l.paidOut ?? 0, locale),
              left: amount(l.left),
              expires: l.expiresOn ? formatDate(l.expiresOn, locale) : t('never'),
            }))}
          />
        ) : (
          <EmptyState icon="calendar" title={t('noAccountLines')} description={t('noAccountLinesHint')} />
        )}
        <LaterLeave account={data} />
      </Section>
      <Section title={t('myAbsences')} description={t('myAbsencesHint')}>
        {mine.items.length ? (
          <Table
            columns={[
              { key: 'period', label: t('period') },
              { key: 'type', label: t('type') },
              { key: 'takes', label: t('takes'), align: 'end', width: 'sm' },
              { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: Object.fromEntries(Object.entries(TONE).map(([s, tone]) => [t(`state_${s}` as Key), tone])) },
            ]}
            rows={mine.items.map((a) => ({
              id: a.id,
              period: periodText(a, locale),
              type: typeName(t, a.healthType || a.type, data.types.find((x) => x.key === (a.healthType || a.type))?.name),
              takes: a.amount ? formatNumber(a.amount, locale) : '',
              state: t(`state_${a.state}` as Key),
            }))}
            rowPath="/absences/{id}"
          />
        ) : (
          <EmptyState icon="calendar" title={t('noAbsences')} description={t('noAbsencesHint')} />
        )}
      </Section>
      <MonthView person={me} absences={mine.items} />
      <Holidays person={me} />
      <RequestDialog open={open} account={data} onClose={() => setOpen(false)} />
    </Page>
  )
}
