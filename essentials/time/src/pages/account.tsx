import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, PersonSelect, Select, Stack, Stat, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, findingText, formatDate, useT, useTimeAdmin, type ShownFinding } from '../i18n'

type Balance = { person: string; employment: string; hours: number; booked: number; open: number; floor: number; upperCap: number | null; findings?: ShownFinding[] }
type DrawingApp = { id: string; name: string; asks: boolean; allowed: boolean }

const todayIso = () => new Date().toISOString().slice(0, 10)
const KINDS = ['opening', 'adjustment', 'payout'] as const
const kindKey = (k: string) => `booking_${k.replace(/-/g, '_')}` as Key

export function useHours() {
  const { locale } = useT()
  return (h: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(h)
}

/** The balances of people's overtime accounts (T11, T18): the caller's own, or their reports' (HR: anyone's). */
export function Balances({ people }: { people: string[] | null }) {
  const { t, locale } = useT()
  const hours = useHours()
  const read = useReadAction<{ items: Balance[] }>(app, 'myBalances', people ? { people: people.slice(0, 50) } : {}, { collections: ['account', 'entries'] })
  const items = read.data?.items ?? []
  if (!items.length) return null
  const warnings = items.flatMap((b) => (b.findings ?? []).map((f, i) => ({ id: `${b.person}:${b.employment}:${i}`, person: b.person, text: findingText(t, f, locale) })))
  if (!people)
    return (
      <Stack gap="xs">
        <Stat label={t('balance')} value={hours(items.reduce((s, b) => s + b.hours, 0))} hint={t('balanceHint')} />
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
      ]}
      rows={items.map((b) => ({ id: `${b.person}:${b.employment}`, person: b.person, hours: hours(b.hours), open: hours(b.open) }))}
    />
    </Stack>
  )
}

function BookDialog({ person, employments, onClose }: { person: string; employments: string[]; onClose: () => void }) {
  const { t } = useT()
  const book = useAction(app, 'bookAccount')
  const [employment, setEmployment] = useState(employments[0] ?? '')
  const [kind, setKind] = useState<(typeof KINDS)[number]>('opening')
  const [amount, setAmount] = useState('')
  const [factor, setFactor] = useState('1')
  const [date, setDate] = useState(todayIso())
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
        {employments.length > 1 && <Select label={t('employment')} value={employment} options={employments.map((e, i) => ({ value: e, label: `${t('employment')} ${i + 1}` }))} onChange={setEmployment} />}
        <Select label={t('kind')} value={kind} options={KINDS.map((k) => ({ value: k, label: t(kindKey(k)) }))} onChange={(k) => setKind(k as (typeof KINDS)[number])} />
        <Stack direction="horizontal" gap="md">
          <TextField label={t('hours')} type="number" step="0.25" value={amount} onChange={setAmount} description={kind === 'payout' ? t('payoutHint') : undefined} />
          {kind === 'payout' && <TextField label={t('factor')} type="number" step="0.05" value={factor} onChange={setFactor} />}
          <TextField label={t('day')} type="date" value={date} onChange={setDate} />
        </Stack>
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

/** HR's view of one person's overtime account: bookings, the balance, and which apps may draw time off in lieu (T13). */
export function AccountPage() {
  const { t, locale } = useT()
  const hours = useHours()
  const { admin } = useTimeAdmin()
  const [person, setPerson] = useState<string | null>(null)
  const [booking, setBooking] = useState(false)
  const reverse = useAction(app, 'reverseBooking')
  const allow = useAction(app, 'allowApp')
  const { items } = useCollection(app, 'account', { ...(person ? { where: { person } } : { where: { person: '00000000-0000-4000-8000-000000000000' } }), orderBy: { field: 'date', direction: 'desc' }, limit: 300 })
  const balances = useReadAction<{ items: Balance[] }>(app, 'myBalances', person ? { people: [person] } : null, { collections: ['account'] })
  const apps = useReadAction<{ items: DrawingApp[] }>(app, 'drawingApps', admin ? {} : null, { collections: ['connections'] })
  const employments = [...new Set([...(balances.data?.items ?? []).map((b) => b.employment), ...items.map((b) => b.employment)])]
  return (
    <Page
      title={t('account')}
      subtitle={t('accountHint')}
      icon="calculator"
      actions={
        admin && person ? (
          <Button variant="primary" icon="add" onPress={() => setBooking(true)} disabled={!employments.length}>
            {t('book')}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="lg">
        <PersonSelect app={app} label={t('person')} value={person} onChange={setPerson} />
        {person && <Balances people={[person]} />}
        {person &&
          (items.length ? (
            <Table
              columns={[
                { key: 'date', label: t('day'), width: 'sm' },
                { key: 'kind', label: t('kind'), width: 'sm' },
                { key: 'hours', label: t('hours'), type: 'number', width: 'sm' },
                { key: 'note', label: t('note') },
              ]}
              rows={items.map((b) => ({ id: b.id, date: formatDate(b.date, locale), kind: t(kindKey(b.kind)), hours: hours(b.hours), note: b.note ?? '' }))}
              rowActions={admin ? [{ id: 'reverse', label: t('reverse'), icon: 'undo' }] : []}
              onRowAction={(detail) => {
                if (detail.actionId === 'reverse') void attempt(t, () => reverse.run({ id: detail.rowId, note: t('reversedHere') }))
              }}
            />
          ) : (
            <EmptyState icon="calculator" title={t('noBookings')} description={t('noBookingsHint')} />
          ))}
        {admin && (apps.data?.items ?? []).some((a) => a.asks || a.allowed) && (
          <Stack gap="sm">
            <Text weight="medium">{t('drawingApps')}</Text>
            <Text tone="muted">{t('drawingAppsHint')}</Text>
            {(apps.data?.items ?? [])
              .filter((a) => a.asks || a.allowed)
              .map((a) => (
                <Checkbox key={a.id} label={a.name} checked={a.allowed} onChange={(on) => void attempt(t, () => allow.run({ app: a.id, allowed: on }))} />
              ))}
          </Stack>
        )}
      </Stack>
      {booking && person && <BookDialog person={person} employments={employments} onClose={() => setBooking(false)} />}
    </Page>
  )
}
