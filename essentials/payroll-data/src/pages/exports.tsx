import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, EmptyState, FileLink, Page, Section, Select, Stack, Table, TableCell, useNavigate } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { addMonths, firstOfMonth } from '../../rules/core/dates'
import { localDay } from '../../shared/day'
import { EXPORT_KINDS } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import { Help, PayrollOnly } from '../help'
import { attempt, formatDate, formatMonth, startEntity, useRoles, useT } from '../i18n'
import type { Entity } from './home'

type ExportKind = (typeof EXPORT_KINDS)[number]

/** The months a file can be made for, newest first: the running month and the 24 before, each by its name. */
export function monthChoices(timeZone: string | undefined, count = 25): string[] {
  const now = firstOfMonth(localDay(timeZone))
  return Array.from({ length: count }, (_, i) => addMonths(now, -i).slice(0, 7))
}

const kindKey = (k: string) => `export_${k.replace(/-/g, '_')}` as Key

/** The files of a legal entity's month for the tax advisor or the accounting office (P9). */
export function ExportsPage() {
  const { t, locale } = useT()
  const { payroll, advisorOf, payrollOf, loading } = useRoles()
  const navigate = useNavigate()
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  // An advisor, also a guest, does not read HR Core: their legal entities come from the teams naming them.
  const entities: Entity[] = payroll ? (listed.data?.items ?? []) : advisorOf.map((a) => ({ ref: a.legalEntity, name: a.name, country: a.country, timeZone: a.timeZone, rules: 'no-rules', asOf: null, categories: [], employerFields: [], locations: [] }) as Entity)
  const [chosen, setChosen] = useState<string | null>(null)
  const entity = entities.find((e) => e.ref === chosen) ?? startEntity(entities, payrollOf)
  const months = monthChoices(entity?.timeZone)
  const [picked, setMonth] = useState<string | null>(null)
  const month = picked ?? months[1] ?? months[0] ?? ''
  const make = useAction(app, 'makeExport')
  const [making, setMaking] = useState<ExportKind | null>(null)
  const { items } = useCollection(app, 'exports', { where: entity ? { legalEntity: entity.ref } : undefined, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const kinds = EXPORT_KINDS.filter((k) => k !== 'datev-lodas' || entity?.country === 'DE')
  if (!loading && !payroll && !advisorOf.length)
    return (
      <Page title={t('exports')} icon="download">
        <PayrollOnly />
      </Page>
    )
  async function makeFile(kind: ExportKind) {
    if (!entity) return
    setMaking(kind)
    await attempt(t, () => make.run({ legalEntity: entity.ref, month, kind, language: locale }))
    setMaking(null)
  }
  return (
    <Page title={t('exports')} subtitle={t('exportsHint')} icon="download" actions={<Help terms={['handover', 'draftFinal', 'readable', 'monthFile', 'csv', 'datevLodas', 'exportReport']} />}>
      <Stack gap="lg">
        <Section
          title={t('makeFiles')}
          description={t('makeFilesHint')}
          actions={
            payroll ? (
              <Button variant="ghost" icon="settings" onPress={() => navigate('/settings')}>
                {t('exportSettings')}
              </Button>
            ) : undefined
          }
        >
          <Stack gap="md">
            <Stack direction="horizontal" wrap gap="md">
              {entities.length > 1 && <Select label={t('legalEntity')} value={entity?.ref ?? ''} options={entities.map((e) => ({ value: e.ref, label: e.name }))} onChange={setChosen} />}
              <Select label={t('month')} value={month} options={months.map((m) => ({ value: m, label: formatMonth(m, locale) }))} onChange={setMonth} />
            </Stack>
            <Stack direction="horizontal" wrap gap="sm">
              {entity &&
                kinds.map((k) => (
                  <Button key={k} variant="secondary" icon="download" loading={making === k} disabled={making !== null && making !== k} onPress={() => void makeFile(k)}>
                    {t(kindKey(k))}
                  </Button>
                ))}
            </Stack>
          </Stack>
        </Section>
        <Section title={t('filesMade')} description={t('filesMadeHint')}>
          {items.length ? (
            <Table
              columns={[
                { key: 'month', label: t('month') },
                { key: 'kind', label: t('fileKind') },
                { key: 'status', label: t('state'), type: 'badge', width: 'sm', tones: { [t('exportStatus_draft')]: 'neutral', [t('exportStatus_final')]: 'success', [t('exportStatus_updated')]: 'info' } },
                { key: 'people', label: t('people') },
                { key: 'made', label: t('madeOn') },
                { key: 'file', label: t('file') },
                { key: 'report', label: t('exportReport') },
              ]}
              rows={items.map((x) => ({
                id: x.id,
                month: formatMonth(x.month, locale),
                kind: t(kindKey(x.kind)),
                status: t(`exportStatus_${x.status}` as Key),
                people: t('exportPeople', { count: x.people ?? 0, held: x.held ?? 0 }),
                made: formatDate(x.createdAt, locale),
                file: x.file ? t('download') : '',
                report: x.report ? t('exportReport') : '',
              }))}
            >
              {items.flatMap((x) => [
                ...(x.file
                  ? [
                      <TableCell key={`${x.id}:file`} row={x.id} column="file">
                        <FileLink file={x.file as FileRef} label={t('download')} />
                      </TableCell>,
                    ]
                  : []),
                ...(x.report
                  ? [
                      <TableCell key={`${x.id}:report`} row={x.id} column="report">
                        <FileLink file={x.report as FileRef} label={t('exportReport')} />
                      </TableCell>,
                    ]
                  : []),
              ])}
            </Table>
          ) : (
            <EmptyState icon="download" title={t('noExports')} description={t('noExportsHint')} />
          )}
        </Section>
      </Stack>
    </Page>
  )
}
