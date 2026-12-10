import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, PersonSelect, Section, Select, Stack, Stat, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, findingText, formatDate, monthName, useAccess, useT, type ShownFinding } from '../i18n'
import { Confirm } from '../confirm'
import { Help } from '../help'
import { useToday } from '../day'
import { Table } from '../table'

type Balance = { person: string; employment: string; legalEntityName?: string; hours: number; booked: number; open: number; floor: number; upperCap: number | null; upcoming?: number; findings?: ShownFinding[]; yearCap?: { used: number; limit: number; year: number } | null }
type MonthLine = { id: string; month: string; state: 'open' | 'closed'; target: number | null; worked: number; overtime: number }

const KINDS = ['opening', 'adjustment', 'payout'] as const
const kindKey = (k: string) => `booking_${k.replace(/-/g, '_')}` as Key

export function useHours() {
  const { locale } = useT()
  return (h: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(h)
}

const upcomingOf = (items: Balance[]) => items.reduce((s, b) => s + (b.upcoming ?? 0), 0)

/** A person's months, newest first: target, worked and the overtime change (§11). */
function MonthHistory({ person }: { person: string }) {
  const { t, locale } = useT()
  const hours = useHours()
  const read = useReadAction<{ items: MonthLine[] }>(app, 'monthHistory', { person }, { collections: ['months', 'days', 'entries'] })
  const items = read.data?.items ?? []
  if (!items.length) return null
  return (
    <Section title={t('monthByMonth')} description={t('monthByMonthHint')}>
      <Table
        columns={[
          { key: 'month', label: t('csv_month') },
          { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('monthClosed')]: 'success' } },
          { key: 'target', label: t('csv_target'), type: 'number', width: 'sm' },
          { key: 'worked', label: t('csv_worked'), type: 'number', width: 'sm' },
          { key: 'overtime', label: t('csv_overtime'), type: 'number', width: 'sm' },
        ]}
        rows={items.map((m) => ({ id: m.id, month: monthName(m.month, locale), state: m.state === 'closed' ? t('monthClosed') : t('monthOpen'), target: m.target === null ? '' : hours(m.target), worked: hours(m.worked), overtime: hours(m.overtime) }))}
      />
    </Section>
  )
}

/** The balances of people's overtime accounts (T11, T18): the caller's own, or their reports' (HR: anyone's). */
export function Balances({ people }: { people: string[] | null }) {
  const { t, locale } = useT()
  const { me } = useAccess()
  const hours = useHours()
  const read = useReadAction<{ items: Balance[] }>(app, 'myBalances', people ? { people: people.slice(0, 50) } : {}, { collections: ['account', 'entries'] })
  const items = read.data?.items ?? []
  if (!items.length) return null
  const warnings = items.flatMap((b) => (b.findings ?? []).map((f, i) => ({ id: `${b.person}:${b.employment}:${i}`, person: b.person, text: findingText(t, f, locale, b.person === me) })))
  if (!people)
    return (
      <Stack gap="xs">
        <Stat label={t('balance')} value={hours(items.reduce((s, b) => s + b.hours, 0))} hint={upcomingOf(items) > 0 ? t('upcomingHint', { hours: hours(upcomingOf(items)) }) : t('balanceHint')} />
        {items.filter((b) => b.yearCap).map((b) => (
          <Text key={`cap:${b.employment}`} tone={b.yearCap!.used > b.yearCap!.limit ? 'danger' : 'muted'}>
            {t('yearCap', { year: String(b.yearCap!.year), used: hours(b.yearCap!.used), limit: hours(b.yearCap!.limit) })}
          </Text>
        ))}
        {warnings.map((w) => (
          <Text key={w.id} tone="muted">
            {w.text}
          </Text>
        ))}
      </Stack>
    )
  return (
    <Stack gap="sm">
    {warnings.length > 0 && (
      <Table
        columns={[
          { key: 'person', label: t('person'), type: 'person' },
          { key: 'text', label: t('balanceWarnings') },
        ]}
        rows={warnings}
      />
    )}
    <Table
      columns={[
        { key: 'person', label: t('person'), type: 'person' },
        { key: 'hours', label: t('balance'), type: 'number', width: 'sm' },
        { key: 'open', label: t('openOvertime'), type: 'number', width: 'sm' },
        { key: 'upcoming', label: t('upcomingTimeOff'), type: 'number', width: 'sm' },
        ...(items.some((b) => b.yearCap) ? [{ key: 'yearCap', label: t('yearCapColumn'), width: 'sm' as const }] : []),
      ]}
      rows={items.map((b) => ({ id: `${b.person}:${b.employment}`, person: b.person, hours: hours(b.hours), open: hours(b.open), upcoming: hours(b.upcoming ?? 0), yearCap: b.yearCap ? t('yearCapOf', { used: hours(b.yearCap.used), limit: hours(b.yearCap.limit) }) : '' }))}
    />
    </Stack>
  )
}

function BookDialog({ person, employments, onClose }: { person: string; employments: { ref: string; name: string }[]; onClose: () => void }) {
  const { t } = useT()
  const book = useAction(app, 'bookAccount')
  const [employment, setEmployment] = useState(employments[0]?.ref ?? '')
  const [kind, setKind] = useState<(typeof KINDS)[number]>('opening')
  const [amount, setAmount] = useState('')
  const [factor, setFactor] = useState('1')
  const day = useToday('company')
  const [picked, setDate] = useState<string | null>(null)
  const date = picked ?? day
  const [note, setNote] = useState('')
  async function submit() {
    const ok = await attempt(t, () => book.run({ person, employment, kind, hours: Number(amount), date, note, ...(kind === 'payout' ? { factor: Number(factor) } : {}) }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={t('book')}
      description={t('bookHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={book.loading} disabled={!employment || !amount || !note.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        {employments.length > 1 && <Select label={t('employment')} value={employment} options={employments.map((e, i) => ({ value: e.ref, label: e.name || `${t('employment')} ${i + 1}` }))} onChange={setEmployment} />}
        <Select label={t('kind')} value={kind} options={KINDS.map((k) => ({ value: k, label: t(kindKey(k)) }))} onChange={(k) => setKind(k as (typeof KINDS)[number])} />
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('hours')} type="number" step="0.25" value={amount} onChange={setAmount} description={kind === 'payout' ? t('payoutHint') : undefined} />
          {kind === 'payout' && <TextField label={t('factor')} type="number" step="0.05" value={factor} onChange={setFactor} />}
          <TextField label={t('day')} type="date" value={date} onChange={setDate} />
        </Stack>
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

/** One booking on the account: its kind, and whether it was reversed or reverses another. */
type Booking = { id: string; kind: string; reverses?: string | null }

/**
 * One person's overtime account: balance, month by month and the bookings (T13). Everyone sees their own; managers
 * their reports'; HR anyone's, and payroll books and reverses. The apps that may draw time off in lieu are named under
 * Settings.
 */
export function AccountPage() {
  const { t, locale } = useT()
  const hours = useHours()
  const { payroll, hr, manager, me } = useAccess()
  const [picked, setPerson] = useState<string | null>(null)
  const person = picked ?? me
  const [booking, setBooking] = useState(false)
  const [reversing, setReversing] = useState<string | null>(null)
  const reverse = useAction(app, 'reverseBooking')
  const { items } = useCollection(app, 'account', { ...(person ? { where: { person } } : { where: { person: '00000000-0000-4000-8000-000000000000' } }), orderBy: { field: 'date', direction: 'desc' }, limit: 300 })
  const balances = useReadAction<{ items: Balance[] }>(app, 'myBalances', person ? { people: [person] } : null, { collections: ['account'] })
  const named = new Map((balances.data?.items ?? []).map((b) => [b.employment, b.legalEntityName ?? '']))
  const employments = [...new Set([...named.keys(), ...items.map((b) => b.employment)])].map((ref) => ({ ref, name: named.get(ref) ?? '' }))
  const reversed = new Set(items.map((b) => (b as Booking).reverses).filter((x): x is string => Boolean(x)))
  const kindText = (b: Booking) => ((b.reverses ? t('reversalOf', { kind: t(kindKey(b.kind)) }) : t(kindKey(b.kind))) + (reversed.has(b.id) ? ` (${t('reversedMark')})` : ''))
  return (
    <Page
      title={t('account')}
      subtitle={t('accountHint')}
      icon="calculator"
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          <Help label="helpWhen" texts={['when_account', 'term_bookings']} />
          {payroll && person && (
            <Button variant="primary" icon="add" onPress={() => setBooking(true)} disabled={!employments.length}>
              {t('book')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack gap="lg">
        {(hr || manager) && <PersonSelect app={app} label={t('person')} value={person} onChange={setPerson} />}
        {person && <Balances people={[person]} />}
        {person && <MonthHistory person={person} />}
        {person && (
          <Section title={t('bookings')} description={t('bookingsHint')}>
            {items.length ? (
              <Table
                columns={[
                  { key: 'date', label: t('day') },
                  { key: 'kind', label: t('kind') },
                  { key: 'hours', label: t('hours'), type: 'number', width: 'sm' },
                  { key: 'note', label: t('note') },
                ]}
                rows={items.map((b) => ({ id: b.id, date: formatDate(b.date, locale), kind: kindText(b as Booking), hours: hours(b.hours), note: b.note ?? '' }))}
                rowActions={payroll ? [{ id: 'reverse', label: t('reverse'), icon: 'undo' }] : []}
                onRowAction={(detail) => {
                  const b = items.find((x) => x.id === detail.rowId) as Booking | undefined
                  if (!b || detail.actionId !== 'reverse') return
                  // One action list for every row (OPEN-267 #19): a booking that cannot be reversed says why.
                  if (b.kind === 'time-off') return void notify({ message: t('reverseTimeOff'), tone: 'neutral' })
                  if (b.reverses || reversed.has(b.id)) return void notify({ message: t('reversedAlready'), tone: 'neutral' })
                  setReversing(b.id)
                }}
              />
            ) : (
              <EmptyState icon="calculator" title={t('noBookings')} description={payroll ? t('noBookingsHint') : t('noBookingsOwnHint')} />
            )}
          </Section>
        )}
      </Stack>
      {booking && person && <BookDialog person={person} employments={employments} onClose={() => setBooking(false)} />}
      {reversing && (
        <Confirm
          title={t('reverseTitle')}
          text={t('reverseText')}
          action={t('reverse')}
          tone="danger"
          note={{ label: 'reason' }}
          noteRequired
          loading={reverse.loading}
          onConfirm={(note) => attempt(t, () => reverse.run({ id: reversing, note }))}
          onClose={() => setReversing(null)}
        />
      )}
    </Page>
  )
}
