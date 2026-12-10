import { useState } from 'react'
import { useClient, useCollection, usePeople } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Stack, Table, TextField, saveFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { formatDate, periodText, typeName, useAccess, useT, useZones } from '../i18n'

const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/**
 * The year's leave plan: the requests people marked as planned, for HR to see and export, in any country. A Polish
 * legal entity keeps one by law (PL11, PQ5) unless waived; any other switches it on in Settings (Till, 2026-12-10).
 */
export function PlanPage() {
  const { t, locale } = useT()
  const { hr } = useAccess()
  const client = useClient(app)
  const { company } = useZones()
  const [chosen, setYear] = useState<string | null>(null)
  const year = chosen ?? String(Number(localDay(company).slice(0, 4)) + 1)
  const { items } = useCollection(app, 'absences', { where: { planned: true, startDate: { gte: `${year}-01-01`, lte: `${year}-12-31` }, state: { in: ['requested', 'approved'] } }, orderBy: { field: 'startDate', direction: 'asc' }, limit: 500 })
  const { name } = usePeople(app, { ids: [...new Set(items.map((a) => a.person))] })
  if (!hr) return <Page title={t('plan')} icon="list"><EmptyState icon="lock" title={t('errorForbidden')} description={t('hrOnlyHint')} /></Page>
  async function exportCsv() {
    const rows = [[t('person'), t('type'), t('from'), t('until'), t('state')], ...items.map((a) => [name(a.person) || '', typeName(t, a.healthType || a.type), formatDate(a.startDate, locale), formatDate(a.endDate, locale), t(`state_${a.state}` as Key)])]
    const text = `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
    const target = await saveFileDialog({ name: `${t('filePlan', { year })}.csv` })
    if (target) await client.files.save(new Blob([text], { type: 'text/csv;charset=utf-8' }), target)
  }
  return (
    <Page
      title={t('plan')}
      subtitle={t('planHint')}
      icon="list"
      width="wide"
      actions={<Help topic={t('plan')} terms={[{ term: 'plan', text: 'term_plan' }, { term: 'planned', text: 'term_planned' }]} />}
    >
      <Stack direction="horizontal" gap="sm" wrap>
        <TextField label={t('year')} type="number" value={year} onChange={setYear} />
        <Button variant="secondary" icon="download" onPress={() => void exportCsv()}>
          {t('exportCsv')}
        </Button>
      </Stack>
      {items.length ? (
        <Table
          columns={[{ key: 'person', label: t('person'), type: 'person' }, { key: 'type', label: t('type') }, { key: 'period', label: t('period') }, { key: 'state', label: t('state'), width: 'sm' }]}
          rows={items.map((a) => ({ id: a.id, person: a.person, type: typeName(t, a.healthType || a.type), period: periodText(a, locale), state: t(`state_${a.state}` as Key) }))}
          rowPath="/absences/{id}"
        />
      ) : (
        <EmptyState icon="list" title={t('noPlan')} description={t('noPlanHint')} />
      )}
    </Page>
  )
}
