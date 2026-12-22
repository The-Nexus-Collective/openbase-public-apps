import { useState } from 'react'
import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Button,
  EmptyState,
  Grid,
  Page,
  Select,
  Stack,
  Text,
  useShellContext,
  useStrings,
} from '@openbase/app-sdk/ui'
import app, { type Book } from '../../openbase.app'
import type { PeriodList, Report, SalesReport, SalesRow } from '../../shared/accounting'
import { strings } from '../../shared/strings'
import { ChartPreviewDialog } from './ChartPreview'
import { CustomerInvoices, InvoiceDialog } from './CustomerInvoices'
import { Operations, type Task } from './forms'
import { Documents, Journal, Pager, TrialBalance } from './reports'

const views = ['bills', 'invoices', 'ledger', 'report'] as const
type View = (typeof views)[number]

export function HomePage() {
  const { t } = useStrings(strings)
  const { user } = useShellContext()
  const books = useCollection(app, 'books', { limit: 500, orderBy: { field: 'name', direction: 'asc' } })
  const [selected, select] = useState('')
  const [creating, create] = useState(false)
  const book = books.items.find((b) => b.id === selected) ?? books.items[0]
  if (books.error || books.loading || !book) {
    return (
      <Page title={t('nav')} icon="calculator" onRefresh={books.refresh}>
        {books.error ? (
          <Stack>
            <Text tone="danger">{t('failed')}</Text>
            <Button onPress={() => void Promise.allSettled([books.refresh()])}>{t('refresh')}</Button>
          </Stack>
        ) : books.loading ? (
          <Text>{t('loading')}</Text>
        ) : (
          <EmptyState
            icon="calculator"
            title={t('books')}
            description={t(user?.role === 'admin' ? 'createFirst' : 'askAccess')}
          >
            {user?.role === 'admin' && (
              <Button variant="primary" icon="add" onPress={() => create(true)}>
                {t('createBook')}
              </Button>
            )}
          </EmptyState>
        )}
        {creating && (
          <Operations
            task={{ action: 'createBook' }}
            writable={false}
            cancel={() => create(false)}
            saved={(id) => {
              create(false)
              select(id ?? '')
            }}
          />
        )}
      </Page>
    )
  }
  return <BookPage key={book.id} book={book} choices={books.items} select={select} refreshBooks={books.refresh} />
}

function BookPage({
  book,
  choices,
  select,
  refreshBooks,
}: {
  book: Book
  choices: Book[]
  select: (id: string) => void
  refreshBooks: () => Promise<void>
}) {
  const { t } = useStrings(strings)
  const { user } = useShellContext()
  const [selected, choose] = useState('')
  const [offset, setOffset] = useState(0)
  const [linesOffset, setLines] = useState(0)
  const [billsOffset, setBills] = useState(0)
  const [salesOffset, setSalesOffset] = useState(0)
  const [invoice, setInvoice] = useState<SalesRow | 'new' | null>(null)
  const [view, setView] = useState<View>('bills')
  const [previewing, setPreviewing] = useState(false)
  const [applied, setApplied] = useState<{ period: string; version: number } | null>(null)
  const [task, show] = useState<Task | null>(null)
  const periods = useReadAction<PeriodList>(
    app,
    'periodList',
    { book: book.id, offset },
    { collections: ['books', 'periods'] },
  )
  const months = periods.error ? [] : (periods.data?.months ?? [])
  const month = months.find((p) => p.id === selected) ?? months[0]
  const inSales = view === 'invoices'
  const records = useReadAction<Report>(
    app,
    'report',
    month && !inSales ? { book: book.id, period: month.id, linesOffset, billsOffset } : null,
    { collections: ['books', 'periods', 'bills', 'approvals', 'ledger'] },
  )
  const report = !records.error && records.data?.period.id === month?.id ? records.data : null
  const sales = useReadAction<SalesReport>(
    app, 'salesReport',
    month && inSales ? { book: book.id, period: month.id, offset: salesOffset } : null,
    { collections: ['books', 'periods', 'invoices', 'invoiceApprovals', 'ledger'] },
  )
  const currentSales = !sales.error && sales.data?.period.id === month?.id ? sales.data : null
  const activePeriod = inSales ? currentSales?.period : report?.period
  const activeRead = inSales ? sales : records
  const operator = !!periods.data?.operator && book.operators.includes(user?.id ?? '')
  const waitingForChart = applied && activePeriod?.id === applied.period && activePeriod.version <= applied.version
  const writable = operator && !waitingForChart && activePeriod?.state === 'open' && month?.state === 'open'
  const refresh = () => Promise.allSettled([
    refreshBooks(), periods.refresh(), activeRead.refresh(),
  ])
  const changeMonth = (id: string) => {
    choose(id)
    setSalesOffset(0)
    setInvoice(null)
    setLines(0)
    setBills(0)
  }
  const begin = (next: Task) => {
    if (month) choose(month.id)
    show(next)
  }
  const add = view === 'bills' ? 'registerBill' : 'postEntry'
  const saved = (id?: string) => {
    if (task?.action === 'createBook' && id) select(id)
    if (task?.action === 'openPeriod' && id) {
      setOffset(0)
      changeMonth(id)
    }
    setBills(0)
    setLines(0)
    show(null)
  }
  return (
    <Page
      title={t('nav')}
      icon="calculator"
      width="wide"
      subtitle={book.name + ' · PLN'}
      view={view}
      views={views.map((value) => ({ value, label: t(value) }))}
      onViewChange={(value) => setView(value as View)}
      onRefresh={refresh}
      actions={
        writable && (inSales ? (
          <Button variant="primary" icon="add" onPress={() => {
            if (month) choose(month.id)
            setInvoice('new')
          }}>
            {t('registerInvoice')}
          </Button>
        ) : (
          <Button variant="primary" icon="add" onPress={() => begin({ action: add })}>
            {t(add === 'postEntry' ? 'newEntry' : add)}
          </Button>
        ))
      }
    >
      <Stack>
        <Grid columns={2}>
          <Select
            label={t('book')}
            searchable
            value={book.id}
            onChange={select}
            options={choices.map((b) => ({ value: b.id, label: b.name }))}
          />
          {!!month && (
            <Select
              label={t('period')}
              value={month.id}
              onChange={changeMonth}
              options={months.map((p) => ({ value: p.id, label: p.month }))}
            />
          )}
        </Grid>
        <Pager
          offset={offset}
          size={periods.data?.size ?? 0}
          more={!!periods.data?.more}
          move={(n) => {
            setOffset(n)
            changeMonth('')
          }}
        />
        <Stack direction="horizontal" wrap align="center">
          {waitingForChart && <Text>{t('loading')}</Text>}
          {activePeriod && <Badge tone={writable ? 'success' : 'neutral'}>{t(activePeriod.state)}</Badge>}
          <Button size="sm" variant="ghost" onPress={() => void refresh()}>
            {t('refresh')}
          </Button>
          {operator && (
            <Button size="sm" onPress={() => begin({ action: 'openPeriod' })}>
              {t('openPeriod')}
            </Button>
          )}
          {writable && (
            <Button size="sm" onPress={() => begin({ action: 'closePeriod' })}>
              {t('closePeriod')}
            </Button>
          )}
          {operator && (
            <Button size="sm" onPress={() => setPreviewing(true)}>
              {t('chartPreview')}
            </Button>
          )}
          {book.steward === user?.id && (
            <Button size="sm" onPress={() => begin({ action: 'setAccess' })}>
              {t('setAccess')}
            </Button>
          )}
          {user?.role === 'admin' && (
            <Button size="sm" onPress={() => begin({ action: 'createBook' })}>
              {t('createBook')}
            </Button>
          )}
        </Stack>
        {periods.error || activeRead.error ? (
          <Text tone="danger">{t('failed')}</Text>
        ) : periods.loading || (month && !activePeriod) ? (
          <Text>{t('loading')}</Text>
        ) : !month ? (
          <EmptyState
            icon="calculator"
            title={t('noPeriod')}
            description={t(operator ? 'openPeriod' : 'askAccess')}
          />
        ) : inSales && currentSales ? (
          <>
            <CustomerInvoices rows={currentSales.rows} open={row => { choose(row.period); setInvoice(row) }} />
            <Pager offset={salesOffset} size={currentSales.size} more={currentSales.more} move={setSalesOffset} />
          </>
        ) : !report ? null : view === 'report' ? (
          <TrialBalance report={report} />
        ) : view === 'ledger' ? (
          <>
            <Journal report={report} writable={writable} show={begin} />
            <Pager offset={linesOffset} more={report.moreLines} size={report.size} move={setLines} />
          </>
        ) : (
          <>
            <Documents report={report} writable={writable} show={begin} />
            <Pager offset={billsOffset} more={report.moreBills} size={report.size} move={setBills} />
          </>
        )}
      </Stack>
      {inSales && invoice && currentSales && (
        <InvoiceDialog period={currentSales.period} bankAccounts={currentSales.bankAccounts} writable={writable} row={invoice === 'new' ? undefined : invoice}
          cancel={() => setInvoice(null)}
          saved={() => {
            if (invoice === 'new') setSalesOffset(0)
            setInvoice(null)
            setLines(0)
          }}
        />
      )}
      {operator && previewing && <ChartPreviewDialog book={book} period={activePeriod} close={previous => {
        if (previous) setApplied({ period: previous.id, version: previous.version })
        setPreviewing(false)
      }} />}
      {task && (
        <Operations
          task={task}
          book={book}
          period={activePeriod}
          accounts={report?.accounts}
          journalPrefix={report?.journalPrefix}
          writable={writable}
          cancel={() => show(null)}
          saved={saved}
        />
      )}
    </Page>
  )
}
