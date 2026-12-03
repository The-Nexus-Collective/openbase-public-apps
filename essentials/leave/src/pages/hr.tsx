import { useState } from 'react'
import { useAction, useClient, useCollection, useReadAction, usePeople } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Section, Stack, Table, TextField, saveFileDialog } from '@openbase/app-sdk/ui'
import type { Finding } from '../../rules/core'
import app from '../../openbase.app'
import { ruleKey } from '../../shared/duties'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, formatNumber, useAccess, useT, type T } from '../i18n'

type Row = { personnelNumber: string; person: string; category: string; type: string; from: string; to: string; amount: number; unit: string; days: number }

/** Semicolons and a byte order mark, so spreadsheet programs in every language open the file with its columns. */
function csv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const text = String(v)
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

const findingText = (t: T, f: Finding) => t(ruleKey(f.rule) as Key, Object.fromEntries(Object.entries(f.data).map(([k, v]) => [k, String(v)])))

function Export() {
  const { t, locale } = useT()
  const client = useClient(app)
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const run = useAction(app, 'monthExport')
  async function exportCsv() {
    let rows: Row[] = []
    const ok = await attempt(t, async () => {
      rows = ((await run.run({ month })) as { rows: Row[] }).rows
    })
    if (!ok) return
    const people = await client.people({ ids: [...new Set(rows.map((r) => r.person))] })
    const nameOf = new Map<string, string>(people.map((p: { id: string; name: string }) => [p.id, p.name]))
    const text = csv([
      [t('personnelNumber'), t('person'), t('category'), t('type'), t('from'), t('until'), t('takes'), t('calendarDays')],
      ...rows.map((r) => [r.personnelNumber, nameOf.get(r.person) ?? '', t(`category-${r.category}` as Key), r.type, formatDate(r.from, locale), formatDate(r.to, locale), `${formatNumber(r.amount, locale)} ${t(r.unit === 'hours' ? 'unit_hours' : 'unit_days')}`, r.days]),
    ])
    const target = await saveFileDialog({ name: `leave-${month}.csv` })
    if (target) await client.files.save(new Blob([text], { type: 'text/csv;charset=utf-8' }), target)
  }
  return (
    <Section title={t('exportMonth')}>
      <Stack direction="horizontal" gap="sm">
        <TextField label={t('month')} value={month} placeholder="2027-03" onChange={setMonth} />
        <Button variant="secondary" icon="download" loading={run.loading} onPress={() => void exportCsv()}>
          {t('exportCsv')}
        </Button>
      </Stack>
    </Section>
  )
}

/** HR for leave: what to look at, sick notes to mark, reductions to decide, the month's export. */
export function HrPage() {
  const { t, locale } = useT()
  const { hr } = useAccess()
  const found = useReadAction<{ findings: (Finding & { employment: string; person: string | null })[] }>(app, 'findings', hr ? {} : null, { collections: ['absences', 'certificates', 'reductions', 'notices'] })
  const notes = useCollection(app, 'certificates', { where: { state: 'expected' }, orderBy: { field: 'dueFrom', direction: 'asc' }, limit: 200 })
  const open = useCollection(app, 'reductions', { where: { state: 'open' }, limit: 200 })
  const mark = useAction(app, 'markCertificate')
  const decide = useAction(app, 'decideReduction')
  const list = found.data?.findings ?? []
  const { name } = usePeople(app, { ids: [...new Set([...list.map((f) => f.person), ...notes.items.map((n) => n.person), ...open.items.map((r) => r.person)].filter((x): x is string => !!x))] })
  if (!hr) return <Page title={t('hrDesk')} icon="briefcase"><EmptyState icon="lock" title={t('errorForbidden')} /></Page>
  return (
    <Page title={t('hrDesk')} icon="briefcase" width="wide">
      <Section title={t('findings')}>
        {list.length ? (
          <Table
            columns={[{ key: 'person', label: t('person') }, { key: 'what', label: t('findings') }, { key: 'on', label: t('dueFrom'), width: 'sm' }]}
            rows={list.map((f, i) => ({ id: String(i), person: f.person ? name(f.person) : '', what: findingText(t, f), on: f.on ? formatDate(f.on, locale) : '' }))}
          />
        ) : (
          <EmptyState icon="check-circle" title={t('noFindings')} description={t('noFindingsHint')} />
        )}
      </Section>
      {notes.items.length > 0 && (
        <Section title={t('sickNotes')}>
          <Table
            columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'due', label: t('dueFrom'), width: 'sm' }]}
            rows={notes.items.map((n) => ({ id: n.absence, person: n.person, due: formatDate(n.dueFrom, locale) }))}
            rowActions={[
              { id: 'received', label: t('markReceived'), icon: 'check' },
              { id: 'none', label: t('notNeeded'), icon: 'x' },
            ]}
            onRowAction={(d) => void attempt(t, () => mark.run({ absence: d.rowId, state: d.actionId === 'received' ? 'received' : 'none' }))}
          />
        </Section>
      )}
      {open.items.length > 0 && (
        <Section title={t('reductions')}>
          <Table
            columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'year', label: t('year'), width: 'sm' }, { key: 'amount', label: t('takes'), align: 'end', width: 'sm' }, { key: 'span', label: t('from') }]}
            rows={open.items.map((r) => ({ id: r.id, person: r.person, year: String(r.year), amount: formatNumber(r.amount, locale), span: `${formatDate(r.from, locale)} – ${formatDate(r.to, locale)}` }))}
            rowActions={[
              { id: 'declare', label: t('declare'), icon: 'check' },
              { id: 'dismiss', label: t('dismiss'), icon: 'x' },
            ]}
            onRowAction={(d) => void attempt(t, () => decide.run({ reduction: d.rowId, decision: d.actionId === 'declare' ? 'declare' : 'dismiss' }))}
          />
        </Section>
      )}
      <Export />
    </Page>
  )
}
