import { Button, EmptyState, Grid, Stack, Stat, Table, Text, useStrings } from '@openbase/app-sdk/ui'
import { chart, decimal, units, type Report } from '../../shared/accounting'
import { accountName, chartAccountKey } from '../../shared/chart-preview'
import { strings, type T } from '../../shared/strings'
import { display, total } from '../amounts'
import type { Task } from './forms'

function accountNames(report: Report, locale: string, t: T) {
  return new Map<string, string>([
    ...chart.map(key => [key, t(key)] as const),
    ...(report.accounts ?? []).map(row => [chartAccountKey(row.code),
      [accountName(row, locale), row.path, row.inactive ? t('inactiveAccount') : ''].filter(Boolean).join(' · ')] as const),
  ])
}

function dateFormatter(locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
}

type DisplayProps = {
  report: Report
  writable: boolean
  show: (task: Task) => void
}

export function Pager({
  offset,
  more,
  size,
  move,
}: {
  offset: number
  more: boolean
  size: number
  move: (offset: number) => void
}) {
  const { t } = useStrings(strings)
  if (!offset && !more) return null
  return (
    <Stack direction="horizontal" justify="end">
      <Button size="sm" disabled={!offset} onPress={() => move(Math.max(0, offset - size))}>
        {t('previous')}
      </Button>
      <Button size="sm" disabled={!more} onPress={() => move(offset + size)}>
        {t('next')}
      </Button>
    </Stack>
  )
}

export function Documents({ report, writable, show }: DisplayProps) {
  const { t, locale } = useStrings(strings)
  const dates = dateFormatter(locale)
  const { bills } = report
  const canCredit = (bill: Report['bills'][number]) => writable && bill.status === 'posted' && !bill.original
  return (
    <Table
      columns={[
        { key: 'reference', label: t('reference') },
        { key: 'supplier', label: t('supplier') },
        { key: 'day', label: t('day') },
        { key: 'kind', label: t('kind') },
        { key: 'amount', label: t('gross') + ' · PLN', align: 'end' },
        {
          key: 'state',
          label: t('state'),
          type: 'badge',
          tones: {
            [t('posted')]: 'success',
            [t('approved')]: 'info',
            [t('draft')]: 'warning',
          },
        },
      ]}
      rows={bills.map((bill) => ({
        id: bill.id,
        reference: bill.reference,
        supplier: bill.supplier,
        day: dates.format(Date.parse(bill.day)),
        kind: t(bill.original ? 'note' : 'bill'),
        state: t(bill.status),
        amount: display((bill.original ? '-' : '') + total(bill.net.amount, bill.vat.amount), locale),
      }))}
      emptyText={t('emptyBills')}
      emptyAction={writable ? { label: t('registerBill'), icon: 'add' } : undefined}
      onEmptyAction={() => show({ action: 'registerBill' })}
      onRowPress={(id) => {
        const bill = bills.find((row) => row.id === id)
        if (bill) show({ action: 'details', bill })
      }}
      rowMenu={writable ? [{ id: 'note', label: t('note') }] : []}
      rowActionsFor={Object.fromEntries(bills.map((bill) => [bill.id, { only: canCredit(bill) ? ['note'] : [] }]))}
      onRowAction={({ rowId, actionId }) => {
        const bill = bills.find((row) => row.id === rowId)
        if (actionId === 'note' && bill && canCredit(bill)) show({ action: 'note', bill })
      }}
    />
  )
}

export function Journal({ report, writable, show }: DisplayProps) {
  const { t, locale } = useStrings(strings)
  const dates = dateFormatter(locale)
  const labels = accountNames(report, locale, t)
  const { journal, reversed, reconciled = [] } = report
  const canReverse = (line: Report['journal'][number]) =>
    writable && !line.operation.startsWith('bank/') && !reconciled.includes(line.operation) &&
    !line.reversal && !reversed.includes(line.operation)
  return (
    <Table
      columns={[
        { key: 'reference', label: t('reference') },
        ...(journal.some(line => line.journalNumber) ? [{ key: 'journalNumber', label: t('journalNumber') }] : []),
        { key: 'day', label: t('day') },
        { key: 'kind', label: t('kind') },
        { key: 'account', label: t('account'), wrap: true },
        { key: 'debit', label: t('debit') + ' · PLN', align: 'end' },
        { key: 'credit', label: t('credit') + ' · PLN', align: 'end' },
        { key: 'reason', label: t('reason'), wrap: true },
      ]}
      rows={journal.map((line) => {
        const amount = display(line.amount.amount.replace(/^-/, ''), locale)
        return {
          id: line.id,
          reference: line.reference,
          day: dates.format(Date.parse(line.day)),
          journalNumber: line.journalNumber ?? '',
          account: line.postedAccount
            ? [accountName(line.postedAccount, locale), line.postedAccount.path].filter(Boolean).join(' · ')
            : labels.get(line.account) ?? line.account,
          kind: t(line.reversal ? 'reversal' : line.kind === 'credit' ? 'note' : line.kind),
          debit: line.debit ? amount : '',
          credit: line.debit ? '' : amount,
          reason: line.reason ?? (reversed.includes(line.operation) && !(line.account === 'bank' && reconciled.includes(line.operation))
            ? t('reversed') : ''),
        }
      })}
      emptyText={t('emptyJournal')}
      emptyAction={writable ? { label: t('newEntry'), icon: 'add' } : undefined}
      onEmptyAction={() => show({ action: 'postEntry' })}
      rowMenu={writable ? [{ id: 'reverse', label: t('reversePosting'), tone: 'danger' }] : []}
      rowActionsFor={Object.fromEntries(
        journal.map((line) => [line.id, { only: canReverse(line) ? ['reverse'] : [] }]),
      )}
      onRowAction={({ rowId, actionId }) => {
        const line = journal.find((row) => row.id === rowId)
        if (actionId === 'reverse' && line && canReverse(line)) show({ action: 'reversePosting', line })
      }}
    />
  )
}

const columns = ['openingDr', 'openingCr', 'debit', 'credit', 'closingDr', 'closingCr'] as const
const positive = (v: bigint) => (v > 0n ? v : 0n)

export function TrialBalance({ report }: { report: Report }) {
  const { t, locale } = useStrings(strings)
  if (!report.trial.length)
    return <EmptyState icon="calculator" title={t('emptyJournal')} description={t('periodHint')} />
  const money = (value: bigint) => display(decimal(value), locale)
  const sums = columns.map(() => 0n)
  const labels = accountNames(report, locale, t)
  const balances = new Map(report.trial.map(row => [row.account, row]))
  const rows = Array.from(new Set([...labels.keys(), ...balances.keys()])).flatMap((account) => {
    const row = balances.get(account)
    if (!row) return []
    const opening = units(row.opening)
    const closing = units(row.closing)
    const values = [
      positive(opening),
      positive(-opening),
      units(row.debit),
      units(row.credit),
      positive(closing),
      positive(-closing),
    ]
    const numbers = Object.fromEntries(
      columns.map((column, i) => {
        sums[i] = sums[i]! + values[i]!
        return [column, money(values[i]!)]
      }),
    )
    return [{ id: account, account: labels.get(account) ?? account, ...numbers }]
  })
  const totals = Object.fromEntries(columns.map((column, i) => [column, money(sums[i]!)]))
  return (
    <Stack>
      <Grid columns={2}>
        <Stat label={t('closingDr')} value={money(sums[4]!) + ' PLN'} />
        <Stat label={t('closingCr')} value={money(sums[5]!) + ' PLN'} />
      </Grid>
      <Table
        columns={[
          { key: 'account', label: t('account'), wrap: true },
          ...columns.map((key) => ({ key, label: t(key), align: 'end' as const })),
        ]}
        rows={[...rows, { id: 'total', account: t('total'), ...totals }]}
      />
      <Text size="sm" tone="muted">
        {t('periodHint')}
      </Text>
    </Stack>
  )
}
