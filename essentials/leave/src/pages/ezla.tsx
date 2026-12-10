import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, FileField, Grid, Section, Stack, Stat, Table, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, periodText, useT } from '../i18n'

type Row = {
  line: number
  reference: string
  initials: string
  from: string
  to: string
  codes: string
  outcome: 'create' | 'update' | 'cancel' | 'unchanged' | 'unmatched'
  reason: string | null
  detail: string | null
  person: string | null
  was: { from: string; to: string } | null
  applied?: 'done' | 'changed'
}
type Run = { id: string; state: string; counts: Record<Row['outcome'], number>; rows: Row[]; remaining: number; peselReadable?: boolean }

const OUTCOMES = ['create', 'update', 'cancel', 'unchanged', 'unmatched'] as const
const TONES = { create: 'success', update: 'info', cancel: 'warning', unchanged: 'neutral', unmatched: 'danger' } as const

/**
 * The e-ZLA import (PL63): HR chooses the CSV PUE ZUS exported, sees per row what HR Leave would do and why, and
 * only then imports. HR (leave) with the health role, as the notes are health data.
 */
export function EzlaImport() {
  const { t, locale } = useT()
  const check = useAction(app, 'ezlaCheck')
  const apply = useAction(app, 'ezlaApply')
  const [run, setRun] = useState<Run | null>(null)
  const [busy, setBusy] = useState(false)

  async function importAll(first: Run) {
    setBusy(true)
    let now = first
    await attempt(t, async () => {
      for (let i = 0; i < 200 && (i === 0 || now.remaining > 0); i++) {
        now = (await apply.run({ import: first.id })) as Run
        setRun(now)
      }
    })
    setBusy(false)
  }

  if (!run) {
    return (
      <Stack gap="md">
        <Text tone="muted">{t('ezlaHint')}</Text>
        <FileField
          label={t('ezlaFile')}
          collection="ezlaImports"
          field="source"
          accept={['text/csv', 'text/plain', 'application/vnd.ms-excel']}
          value={null}
          onChange={(file) => {
            if (file) void attempt(t, async () => setRun((await check.run({ file })) as Run))
          }}
        />
      </Stack>
    )
  }

  const reasonText = (r: Row) => {
    const parts = [r.reason ? t(`ezlaReason_${r.reason}` as Key) : '', r.detail ?? '', r.was ? t('ezlaWas', { period: periodText({ startDate: r.was.from, endDate: r.was.to }, locale) }) : '']
    return parts.filter(Boolean).join(' ')
  }
  const writes = run.counts.create + run.counts.update + run.counts.cancel
  const changed = run.rows.some((r) => r.applied === 'changed')

  return (
    <Stack gap="md">
      {run.peselReadable === false ? <Banner tone="warning" title={t('ezlaNoPesel')} /> : null}
      {run.state === 'applied' && writes > 0 ? <Banner tone="success" title={t('ezlaDone')} /> : null}
      {run.state === 'applied' && writes === 0 ? <Banner tone="info" title={t('ezlaNothing')} /> : null}
      {changed ? <Banner tone="warning" title={t('ezlaChanged')} /> : null}
      <Grid columns={5}>
        {OUTCOMES.map((o) => (
          <Stat key={o} label={t(`ezlaOutcome_${o}` as Key)} value={String(run.counts[o])} tone={run.counts[o] && o === 'unmatched' ? 'danger' : undefined} />
        ))}
      </Grid>
      <Stack direction="horizontal" gap="sm" wrap>
        {run.remaining > 0 ? (
          <Button icon="upload" loading={busy} onPress={() => void importAll(run)}>
            {t('ezlaImportNow')}
          </Button>
        ) : null}
        <Button variant="secondary" disabled={busy} onPress={() => setRun(null)}>
          {t('ezlaAnother')}
        </Button>
      </Stack>
      <Section title={t('ezlaRows')} description={t('ezlaRowsHint')}>
        <Table
          columns={[
            { key: 'line', label: t('ezlaLine'), type: 'number', width: 'sm' },
            { key: 'who', label: t('person'), type: 'person' },
            { key: 'reference', label: t('ezlaNumber'), width: 'sm' },
            { key: 'period', label: t('ezlaPeriod') },
            { key: 'codes', label: t('ezlaCodes'), width: 'sm' },
            { key: 'outcome', label: t('ezlaWhat'), type: 'badge', tones: Object.fromEntries(OUTCOMES.map((o) => [t(`ezlaOutcome_${o}` as Key), TONES[o]])) },
            { key: 'why', label: t('ezlaWhy'), width: 'lg' },
            { key: 'applied', label: t('state'), width: 'sm' },
          ]}
          rows={run.rows.map((r) => ({
            id: String(r.line),
            line: r.line,
            who: r.person ?? r.initials,
            reference: r.reference,
            period: r.from && r.to ? periodText({ startDate: r.from, endDate: r.to }, locale) : '',
            codes: r.codes,
            outcome: t(`ezlaOutcome_${r.outcome}` as Key),
            why: reasonText(r),
            applied: r.applied ? t(`ezlaApplied_${r.applied}` as Key) : '',
          }))}
        />
      </Section>
    </Stack>
  )
}
