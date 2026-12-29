import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Grid, Stack, Stat, Table, Text, TextField, useStrings } from '@openbase/app-sdk/ui'
import app, { type Book, type Period } from '../../openbase.app'
import { previewChart, previewSavedChart, type ChartPreview, type ChartVersion } from '../../shared/chart-preview'
import { strings } from '../../shared/strings'
import { ChartSettings, type ChartEdit } from './ChartSettings'
import { failure } from './forms'
import { Pager } from './reports'

const visibleRows = 20

function PreviewTable({ result }: { result: Extract<ChartPreview, { rows: unknown }> }) {
  const { t, locale } = useStrings(strings)
  const [offset, setOffset] = useState(0)
  const [onlyConflicts, filter] = useState(result.blocked > 0)
  const rows = onlyConflicts ? result.rows.filter(row => row.issues.length) : result.rows
  const numbers = new Intl.NumberFormat(locale)

  return (
    <Stack>
      <Grid columns={3}>
        <Stat label={t('newAccount')} value={numbers.format(result.added)} />
        <Stat label={t('unchangedAccount')} value={numbers.format(result.unchanged)} />
        <Stat label={t('blockedAccount')} value={numbers.format(result.blocked)} />
      </Grid>
      <Stack direction="horizontal" wrap justify="between" align="center">
        <Text tone={result.blocked ? 'warning' : 'success'}>{t(result.blocked ? 'chartReview' : 'chartClear')}</Text>
        {result.blocked > 0 && result.blocked < result.rows.length && (
          <Button size="sm" onPress={() => { setOffset(0); filter(!onlyConflicts) }}>
            {t(onlyConflicts ? 'chartAll' : 'chartConflicts')}
          </Button>
        )}
      </Stack>
      <Table
        columns={[
          { key: 'line', label: t('chartLine'), width: 'sm' },
          { key: 'code', label: t('chartCode') },
          { key: 'externalId', label: t('chartExternalId') },
          { key: 'name', label: t('account'), wrap: true },
          { key: 'state', label: t('state'), wrap: true },
        ]}
        rows={rows.slice(offset, offset + visibleRows).map(row => ({
          id: String(row.line),
          line: numbers.format(row.line),
          code: row.code,
          externalId: row.externalId,
          name: locale.split('-')[0] === 'pl' && row.namePl ? row.namePl : row.name,
          state: row.issues.length ? row.issues.map(issue => t(issue)).join(' · ') : t(row.status),
        }))}
      />
      <Pager offset={offset} size={visibleRows} more={offset + visibleRows < rows.length} move={setOffset} />
    </Stack>
  )
}

export function ChartPreviewDialog({ book, period, close }: { book: Book; period?: Period; close: (previous?: Period) => void }) {
  const { t, locale } = useStrings(strings)
  const saved = useReadAction<ChartVersion>(app, 'companyChart', { book: book.id }, {
    collections: ['books', 'accountCharts'],
  })
  const save = useAction<{ revision: number }>(app, 'saveChart')
  const apply = useAction(app, 'applyChart')
  const chart = saved.error ? null : saved.data
  const [savedRevision, setSavedRevision] = useState(0)
  const busy = save.loading || apply.loading || (!!chart && chart.revision < savedRevision)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const number = new Intl.NumberFormat(locale)
  const [proposed, setProposed] = useState('')
  const [current, setCurrent] = useState('')
  const [editing, setEditing] = useState<ChartEdit | null>(null)
  const [result, setResult] = useState<ChartPreview | null>(null)

  function check() {
    setError('')
    if (current.trim()) {
      setResult(previewChart(book.id, proposed, new Map([[book.id, current]])))
      return
    }
    const checked = previewSavedChart(book.id, proposed, chart?.accounts ?? [])
    setRevision(chart?.revision ?? 0)
    setResult('error' in checked ? checked : checked.preview)
  }

  async function commit(operation: 'save' | 'apply') {
    if (busy || !chart || !period || period.state !== 'open') return
    setError('')
    try {
      if (operation === 'save') {
        if (revision !== chart.revision) return setError(t('chartUpdated'))
        const result = await save.run({ book: book.id, revision, csv: proposed })
        setSavedRevision(result.revision)
        setResult(null)
        setProposed('')
      } else {
        await apply.run({ book: book.id, period: period.id, chart: chart.id, version: period.version })
        close(period)
      }
    } catch (e) {
      setError(e instanceof OpenBaseError && e.status === 409 ? t('chartUpdated') : failure(e, t))
    }
  }

  if (editing && period?.state === 'open') return (
    <ChartSettings {...editing} book={book.id} company={book.name} month={period.month}
      stale={editing.chart.id !== chart?.id}
      done={updated => {
        setEditing(null)
        setError('')
        if (updated) {
          setSavedRevision(updated)
          setResult(null)
        }
      }}
    />
  )

  return (
    <Dialog open title={t('chartPreview') + ' · ' + book.name} size="xl" onClose={() => { if (!busy) close() }}>
      <Stack>
        {chart?.id && (
          <Stack direction="horizontal" wrap justify="between" align="center">
            <Text>{t('chartRevision')} {number.format(chart.revision)} · {t('chartCount')} {number.format(chart.accounts.length)}</Text>
            {period?.accountChart === chart.id ? <Text tone="success">{t('chartActive')}</Text>
              : period?.state === 'open' && <Button disabled={busy || saved.refreshing} onPress={() => void commit('apply')}>{t('applyChart')} · {period.month}</Button>}
          </Stack>
        )}
        {saved.error && <Text tone="danger">{t('failed')}</Text>}
        {chart && period?.state === 'open' && (
          <Stack>
            {savedRevision > 0 && !busy && chart.id !== period.accountChart && <Text tone="success">{t('chartSaved')}</Text>}
            {chart.journalPrefix && <Text>{t('journalPrefix')} · {chart.journalPrefix} · {t('numberedLimit')}</Text>}
            <Stack direction="horizontal" wrap>
              {!!chart.accounts?.length && <Button disabled={busy || saved.refreshing}
                onPress={() => setEditing({ action: 'changeAccount', chart })}>{t('accountSettings')}</Button>}
              <Button disabled={busy || saved.refreshing}
                onPress={() => setEditing({ action: 'setAccountGroup', chart })}>{t('accountGroups')}</Button>
              <Button disabled={busy || saved.refreshing}
                onPress={() => setEditing({ action: 'setJournalPrefix', chart })}>{t('journalNumbers')}</Button>
            </Stack>
          </Stack>
        )}
        <Text>{t('chartImport')}</Text>
        <Text>{t('chartHelp')}</Text>
        <TextField
          label={t('chartInput')} multiline autoFocus value={proposed}
          onChange={value => {
            setProposed(value)
            setResult(null)
          }}
        />
        <TextField
          label={t('chartBaseline')} description={t('chartScope')} multiline value={current}
          onChange={value => {
            setCurrent(value)
            setResult(null)
          }}
        />
        <Button variant="primary" disabled={!proposed.trim() || busy || saved.loading} onPress={check}>{t('checkChart')}</Button>
        {result && result.book === book.id && (
          'error' in result ? <Text tone="danger">{t(result.error)}</Text> : <PreviewTable result={result} />
        )}
        {result && !!current.trim() && <Text tone="muted">{t('chartComparisonOnly')}</Text>}
        {chart && period?.state === 'open' && result && 'rows' in result && !result.blocked &&
          result.added > 0 && !current.trim() && (
          <Stack>
            <Text>{t('chartSaveHelp')}</Text>
            <Button disabled={busy || saved.refreshing} onPress={() => void commit('save')}>{t('saveChart')}</Button>
          </Stack>
        )}
        {error && <Text tone="danger">{error}</Text>}
      </Stack>
    </Dialog>
  )
}
