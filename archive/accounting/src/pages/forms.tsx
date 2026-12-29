import { useState } from 'react'
import { OpenBaseError, type FileRef } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import {
  Button,
  Dialog,
  FileField,
  FileLink,
  Form,
  Grid,
  PeopleField,
  Select,
  Stack,
  Text,
  TextField,
  useStrings,
} from '@openbase/app-sdk/ui'
import app, { type Book, type Line, type Period } from '../../openbase.app'
import { chart, decimal, pln, type Choice, type DraftLine, type Report } from '../../shared/accounting'
import { accountName, chartAccountKey } from '../../shared/chart-preview'
import { strings, type T } from '../../shared/strings'
import { display, inputUnits, total } from '../amounts'

type Document = Report['bills'][number]
export type Task =
  | { action: 'createBook' | 'setAccess' | 'openPeriod' | 'closePeriod' | 'postEntry' | 'registerBill' }
  | { action: 'details' | 'note'; bill: Document }
  | { action: 'reversePosting'; line: Line }
type Props = {
  task: Task
  book?: Book
  period?: Period
  accounts?: Report['accounts']
  journalPrefix?: string
  writable: boolean
  cancel: () => void
  saved: (id?: string) => void
}
const blank = (side: DraftLine['side']): DraftLine => ({
  side,
  amount: '',
  account: side === 'debit' ? 'expense' : 'bank',
})

export function Directory({ format, value, change }: { format: string; value: string; change: (v: string) => void }) {
  const { t } = useStrings(strings)
  const { data } = useReadAction<Choice[]>(app, 'partners', { format }, { collections: [] })
  return data?.length ? (
    <Select
      searchable
      label={t(format === 'legal-entity@1' ? 'entity' : 'partner')}
      value={value}
      options={[{ label: t('manual'), value: '' }, ...data]}
      onChange={change}
    />
  ) : null
}

function EntryLines({ rows, setRows, accounts, maximum }: {
  maximum: number
  rows: DraftLine[]; setRows: (lines: DraftLine[]) => void; accounts: Report['accounts']
}) {
  const { t, locale } = useStrings(strings)
  const options = [
    ...chart.filter(value => value !== 'clearing').map(value => ({ value, label: t(value) })),
    ...accounts.filter(row => !row.inactive).map(row => ({
      value: chartAccountKey(row.code), label: [accountName(row, locale), row.path].filter(Boolean).join(' · '),
    })),
  ]
  const difference = rows.reduce(
    (sum, row) => sum + (inputUnits(row.amount) ?? 0n) * (row.side === 'debit' ? 1n : -1n),
    0n,
  )
  return (
    <Stack>
      {rows.map((row, i) => {
        const edit = (values: Partial<DraftLine>) => setRows(rows.map((r, j) => (i === j ? { ...r, ...values } : r)))
        return (
          <Stack key={i} gap="xs">
            <Grid columns={3}>
              <Select
                label={t('account')}
                value={row.account}
                searchable
                options={options}
                onChange={(account) => edit({ account })}
              />
              <Select
                label={t('kind')}
                value={row.side}
                options={(['debit', 'credit'] as const).map((value) => ({ value, label: t(value) }))}
                onChange={(side) => edit({ side: side as DraftLine['side'] })}
              />
              <TextField
                required
                label={t('amount')}
                suffix="PLN"
                value={row.amount}
                onChange={(amount) => edit({ amount })}
              />
            </Grid>
            {rows.length > 2 && (
              <Button size="sm" variant="ghost" icon="minus" onPress={() => setRows(rows.filter((_, j) => i !== j))}>
                {t('remove')}
              </Button>
            )}
          </Stack>
        )
      })}
      <Stack direction="horizontal" justify="between" align="center" wrap>
        <Button icon="add" disabled={rows.length >= maximum} onPress={() => setRows([...rows, blank('credit')])}>
          {t('addLine')}
        </Button>
        <Text numeric tone={difference ? 'warning' : 'success'}>
          {t('difference')} {display(decimal(difference), locale)} PLN
        </Text>
      </Stack>
    </Stack>
  )
}

export function failure(e: unknown, t: T) {
  if (!(e instanceof OpenBaseError)) return t('failed')
  if (e.status === 403) return t('denied')
  if (e.status === 409) return t('conflict')
  if (e.code === 'invalid') return e.message || t('invalid')
  return t('failed')
}

export function Operations({ task, book, period, accounts = [], journalPrefix, writable, cancel, saved }: Props) {
  const { t, locale } = useStrings(strings)
  const [name, setName] = useState('')
  const [ref, setRef] = useState('')
  const [linked, setLinked] = useState('')
  const [when, setWhen] = useState(task.action === 'note' ? task.bill.day : period ? period.month + '-01' : '')
  const [net, setNet] = useState('')
  const [vat, setVat] = useState('')
  const [entryChart] = useState(period?.accountChart ?? '')
  const [kind, setKind] = useState('general')
  const [file, setFile] = useState<FileRef | null>(null)
  const [rows, setRows] = useState([blank('debit'), blank('credit')])
  const [operators, setOperators] = useState(book?.operators ?? [])
  const [reviewers, setReviewers] = useState(book?.reviewers ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = task.action
  const bill = 'bill' in task ? task.bill : undefined
  const scope = { book: book?.id, period: period?.id }
  const submit =
    action === 'details'
      ? !writable
        ? null
        : bill?.status === 'draft'
          ? 'approveBill'
          : bill?.status === 'approved'
            ? 'postBill'
            : null
      : action === 'note' || action === 'registerBill' || action === 'setAccess'
        ? 'save'
        : action

  const operation = action === 'details' ? submit ?? 'approveBill' : action === 'note' ? 'registerBill' : action
  const { run } = useAction<{ id?: string }>(app, operation)

  async function send() {
    if (busy || !submit) return
    setBusy(true)
    setError('')
    try {
      const request = () => {
        switch (task.action) {
          case 'createBook':
            return run({ name, entity: linked || undefined })
          case 'setAccess':
            return run({ book: book!.id, version: book!.version, operators, reviewers })
          case 'openPeriod':
            return run({ book: book!.id, month: name })
          case 'closePeriod':
            return run({ ...scope, version: period!.version })
          case 'details':
            return run({
              ...scope,
              source: task.bill.id,
              ...(submit === 'approveBill' ? { version: task.bill.version } : {}),
            })
          case 'reversePosting':
            return run({ ...scope, operation: task.line.operation, reason: name })
          case 'postEntry':
            return run({ ...scope, reference: ref, day: when, kind, lines: rows, expectedChart: entryChart })
          case 'registerBill':
          case 'note': {
            const n = inputUnits(net),
              v = inputUnits(vat)
            if (!n || v === null) throw new OpenBaseError(400, 'invalid', t('invalid'))
            return run({
              ...scope,
              day: when,
              reference: ref,
              net: pln(n),
              vat: pln(v),
              supplier: bill?.supplier || name || undefined,
              partner: bill?.partner || linked || undefined,
              original: bill?.id,
              attachment: file ?? undefined,
            })
          }
        }
      }
      const result = await request()
      saved(result.id)
    } catch (e) {
      setError(failure(e, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title={t(action === 'postEntry' ? 'newEntry' : action)}
      size={action === 'postEntry' ? 'lg' : 'md'}
      onClose={() => {
        if (!busy) cancel()
      }}
    >
      <Form onSubmit={() => void send()}>
        <Stack>
          {action === 'createBook' && (
            <>
              <TextField autoFocus required label={t('name')} value={name} onChange={setName} />
              <Directory format="legal-entity@1" value={linked} change={setLinked} />
            </>
          )}
          {action === 'setAccess' && (
            <>
              <Text>{t('accessHint')}</Text>
              <PeopleField label={t('operators')} value={operators} onChange={setOperators} />
              <PeopleField label={t('reviewers')} value={reviewers} onChange={setReviewers} />
            </>
          )}
          {action === 'openPeriod' && (
            <TextField required autoFocus label={t('month')} value={name} onChange={setName} />
          )}
          {action === 'closePeriod' && (
            <Text tone="warning">
              {period?.month} · {t('confirmClose')}
            </Text>
          )}
          {task.action === 'reversePosting' && (
            <>
              <Text>
                {task.line.reference} · {t('confirmReverse')}
              </Text>
              <TextField required autoFocus label={t('reason')} value={name} onChange={setName} />
            </>
          )}
          {action === 'details' && bill && (
            <>
              <Text weight="semibold">
                {bill.reference} · {bill.supplier}
              </Text>
              <Grid columns={3}>
                <Text>
                  {t('net')} {display(bill.net.amount, locale)}
                </Text>
                <Text>
                  {t('vat')} {display(bill.vat.amount, locale)}
                </Text>
                <Text>
                  {t('gross')} {display(total(bill.net.amount, bill.vat.amount), locale)} PLN
                </Text>
              </Grid>
              {bill.attachment && <FileLink file={bill.attachment} />}
              {submit === 'approveBill' && <Text>{t('approveHint')}</Text>}
            </>
          )}
          {(action === 'registerBill' || action === 'note' || action === 'postEntry') && (
            <Grid columns={2}>
              <TextField required autoFocus label={t('reference')} value={ref} onChange={setRef} />
              <TextField required label={t('day')} type="date" value={when} onChange={setWhen} />
            </Grid>
          )}
          {action === 'registerBill' && (
            <>
              <Directory format="organization@1" value={linked} change={setLinked} />
              {!linked && <TextField required label={t('supplier')} value={name} onChange={setName} />}
            </>
          )}
          {action === 'note' && (
            <Text>
              {t('original')} · {bill?.reference} · {bill?.supplier}
            </Text>
          )}
          {(action === 'registerBill' || action === 'note') && (
            <>
              <Grid columns={2}>
                <TextField required label={t('net')} suffix="PLN" value={net} onChange={setNet} />
                <TextField required label={t('vat')} suffix="PLN" value={vat} onChange={setVat} />
              </Grid>
              <Text size="sm" tone="muted">
                {t('supplierHint')}
              </Text>
              <FileField
                collection="bills"
                field="attachment"
                label={t('attachment')}
                value={file}
                onChange={setFile}
              />
            </>
          )}
          {action === 'postEntry' && (
            <>
              <Select
                label={t('kind')}
                value={kind}
                onChange={setKind}
                options={(['opening', 'general'] as const).map((value) => ({ value, label: t(value) }))}
              />
              {journalPrefix && <Text tone="muted">{t('journalPrefix')} · {journalPrefix} · {t('numberedLimit')}</Text>}
              <EntryLines maximum={journalPrefix ? 19 : 20} accounts={accounts} rows={rows} setRows={setRows} />
            </>
          )}
          {error && <Text tone="danger">{error}</Text>}
          <Stack direction="horizontal" justify="end">
            <Button variant="ghost" disabled={busy} onPress={cancel}>
              {t('cancel')}
            </Button>
            {submit && (
              <Button
                type="submit"
                variant={action === 'closePeriod' || action === 'reversePosting' ? 'danger' : 'primary'}
                loading={busy}
              >
                {t(submit)}
              </Button>
            )}
          </Stack>
        </Stack>
      </Form>
    </Dialog>
  )
}
