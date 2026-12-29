import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Grid, Select, Stack, Stat, Table, Text, TextField, useStrings } from '@openbase/app-sdk/ui'
import app, { type Period } from '../../openbase.app'
import { pln, primaryAccount, units, type PaymentReview, type SalesRow } from '../../shared/accounting'
import { strings } from '../../shared/strings'
import { display, inputUnits, total } from '../amounts'
import { Directory, failure } from './forms'

export function CustomerInvoices({ rows, open }: { rows: SalesRow[]; open: (row: SalesRow) => void }) {
  const { t, locale } = useStrings(strings)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return (
    <Table
      columns={[
        { key: 'reference', label: t('reference') },
        { key: 'buyer', label: t('buyer') },
        { key: 'day', label: t('day') },
        { key: 'gross', label: t('gross') + ' · PLN', align: 'end' },
        { key: 'paid', label: t('paid') + ' · PLN', align: 'end' },
        { key: 'outstanding', label: t('outstanding') + ' · PLN', align: 'end' },
        { key: 'status', label: t('state'), type: 'badge', tones: {
          [t('settled')]: 'success', [t('partial')]: 'warning', [t('posted')]: 'info',
        } },
      ]}
      rows={rows.map(row => ({
        id: row.id, buyer: row.buyer, reference: row.reference, day: date.format(Date.parse(row.day)),
        gross: display(total(row.net.amount, row.vat.amount), locale), paid: display(row.paid, locale),
        outstanding: display(row.outstanding, locale), status: t(row.status),
      }))}
      emptyText={t('emptyInvoices')}
      onRowPress={id => {
        const row = rows.find(item => item.id === id)
        if (row) open(row)
      }}
    />
  )
}

type InvoiceProps = {
  period: Period
  row?: SalesRow
  bankAccounts: string[]
  writable: boolean
  cancel: () => void
  saved: () => void
}

export function InvoiceDialog({ period, row, bankAccounts = [primaryAccount], writable, cancel, saved }: InvoiceProps) {
  const { t, locale } = useStrings(strings)
  const [partner, setPartner] = useState('')
  const [buyer, setBuyer] = useState('')
  const [reference, setReference] = useState('')
  const [day, setDay] = useState(row?.day ?? period.month + '-01')
  const [net, setNet] = useState('')
  const [vat, setVat] = useState('')
  const [amount, setAmount] = useState(row?.outstanding ?? '')
  const [bankAccount, selectBank] = useState(primaryAccount)
  const [review, setReview] = useState<PaymentReview | null>(null)
  const accountName = (id: string) => id === primaryAccount ? t('primaryAccount') : id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = !writable ? null
    : !row ? 'registerInvoice'
    : row.status === 'draft' ? 'approveInvoice'
    : row.status === 'approved' ? 'postInvoice'
    : row.status === 'posted' || row.status === 'partial' ? 'allocatePayment'
    : null

  const { run } = useAction<PaymentReview | { requiresResolution?: false }>(app, action ?? 'registerInvoice')

  async function send(choice?: 'existing' | 'separate', selectedMovement?: string) {
    if (!action || busy) return
    const scope = { book: period.book, period: period.id }
    setBusy(true)
    setError('')
    try {
      if (!row) {
        const n = inputUnits(net)
        const v = inputUnits(vat)
        if (!n || v === null) throw new OpenBaseError(400, 'invalid', t('invalid'))
        await run({
          ...scope, reference, day, net: pln(n), vat: pln(v), ...(partner ? { partner } : { buyer }),
        })
      } else if (action === 'allocatePayment') {
        const value = inputUnits(amount)
        if (!value || (choice === 'separate' && value > units(row.outstanding)))
          throw new OpenBaseError(400, 'invalid', t('overpayment'))
        const result = await run({
          ...scope, invoice: row.id, reference, day, bankAccount, amount: pln(value),
          resolution: choice ?? 'review', selectedMovement, reviewVersion: review?.version,
        })
        if (result?.requiresResolution) {
          setReview(result)
          return
        }
      } else {
        await run({ ...scope, invoice: row.id })
      }
      saved()
    } catch (e) {
      if (action === 'allocatePayment' && e instanceof OpenBaseError && e.status === 409 && review) {
        setReview(null)
        setError(t('changedReceipt'))
      } else setError(failure(e, t))
    } finally {
      setBusy(false)
    }
  }

  if (review && row && action === 'allocatePayment') {
    const value = inputUnits(amount)!
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.parse(day))
    return (
      <Dialog open title={t('paymentChoice')} size="md" onClose={() => { if (!busy) cancel() }}>
        <Stack>
          <Text>{row.reference} · {row.buyer}</Text>
          <Text>{accountName(bankAccount)} · {date} · {display(pln(value).amount, locale)} PLN</Text>
          <Text tone="warning">{t('possibleReceipt')}</Text>
          <Text>{t('keepAllocation')}</Text>
          {review.candidates.map(item => (
            <Stack key={item.movementId}>
              <Text>{item.reference}{item.movementId.startsWith('native/') ? '' : ' · ' + item.movementId}</Text>
              <Grid columns={3}>
                <Stat label={t('bankMovement')} value={display(item.amount, locale)} />
                <Stat label={t('appliedHere')} value={display(item.applied, locale)} />
                <Stat label={t('clearing')} value={display(item.clearing, locale)} />
              </Grid>
              <Button disabled={busy} onPress={() => void send('existing', item.movementId)}>{t('useReceipt')}</Button>
            </Stack>
          ))}
          {value <= units(row.outstanding) && (
            <>
              <Text tone="muted">{t('separateHint')}</Text>
              <Button disabled={busy} onPress={() => void send('separate')}>{t('separateReceipt')}</Button>
            </>
          )}
          {error && <Text tone="danger">{error}</Text>}
          <Stack direction="horizontal" wrap justify="end">
            <Button disabled={busy} variant="ghost" onPress={cancel}>{t('cancel')}</Button>
            <Button disabled={busy} onPress={() => { setError(''); setReview(null) }}>{t('editPayment')}</Button>
          </Stack>
        </Stack>
      </Dialog>
    )
  }

  return (
    <Dialog open title={row ? row.reference + ' · ' + row.buyer : t('registerInvoice')} size="md"
      onClose={() => { if (!busy) cancel() }}>
      <Form onSubmit={() => void send()}>
        <Stack>
          {row ? (
            <>
              <Text>{t(row.status)} · {new Intl.DateTimeFormat(locale, { timeZone: 'UTC' }).format(Date.parse(row.day))}</Text>
              <Grid columns={3}>
                <Stat label={t('net')} value={display(row.net.amount, locale)} />
                <Stat label={t('vat')} value={display(row.vat.amount, locale)} />
                <Stat label={t('gross')} value={display(total(row.net.amount, row.vat.amount), locale) + ' PLN'} />
              </Grid>
              {(row.status === 'posted' || row.status === 'partial' || row.status === 'settled') && (
                <Grid columns={2}>
                  <Stat label={t('paid')} value={display(row.paid, locale) + ' PLN'} />
                  <Stat label={t('outstanding')} value={display(row.outstanding, locale) + ' PLN'} />
                </Grid>
              )}
            </>
          ) : (
            <>
              <Directory format="organization@1" value={partner} change={setPartner} />
              {!partner && <TextField required label={t('buyer')} value={buyer} onChange={setBuyer} />}
            </>
          )}
          {(!row || action === 'allocatePayment') && (
            <Grid columns={2}>
              <TextField required label={t(row ? 'paymentRef' : 'reference')} value={reference} onChange={setReference} />
              <TextField required type="date" label={t('day')} value={day} onChange={setDay} />
            </Grid>
          )}
          {!row && (
            <>
              <Grid columns={2}>
                <TextField required label={t('net')} suffix="PLN" value={net} onChange={setNet} />
                <TextField required label={t('vat')} suffix="PLN" value={vat} onChange={setVat} />
              </Grid>
              <Text tone="muted">{t('invoiceHint')}</Text>
            </>
          )}
          {action === 'allocatePayment' && bankAccounts.length > 1 && (
            <Select label={t('bankAccount')} value={bankAccount} onChange={selectBank}
              options={bankAccounts.map(value => ({ value, label: accountName(value) }))} />
          )}
          {action === 'allocatePayment' && (
            <TextField required label={t('amount')} description={t('paymentHint')} suffix="PLN"
              value={amount} onChange={setAmount} />
          )}
          {error && <Text tone="danger">{error}</Text>}
          <Stack direction="horizontal" justify="end">
            <Button variant="ghost" disabled={busy} onPress={cancel}>{t('cancel')}</Button>
            {action && <Button type="submit" variant="primary" loading={busy}>
              {t(action === 'registerInvoice' ? 'save' : action)}
            </Button>}
          </Stack>
        </Stack>
      </Form>
    </Dialog>
  )
}
