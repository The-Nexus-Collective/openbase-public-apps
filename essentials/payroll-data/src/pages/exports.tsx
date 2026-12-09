import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, EmptyState, FileLink, Page, Section, Select, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { addMonths, firstOfMonth } from '../../rules/core/dates'
import { localDay } from '../../shared/day'
import { EXPORT_KINDS } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import { Help, PayrollOnly } from '../help'
import { attempt, formatDate, formatMonth, useRoles, useT } from '../i18n'
import type { Entity } from './home'

const lastMonth = (timeZone: string | undefined) => addMonths(firstOfMonth(localDay(timeZone)), -1).slice(0, 7)

/** The files of a legal entity's month for the tax advisor or the accounting office (P9). */
export function ExportsPage() {
  const { t, locale } = useT()
  const { payroll, advisorOf, loading } = useRoles()
  const navigate = useNavigate()
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  // An advisor, also a guest, does not read HR Core: their legal entities come from the teams naming them.
  const entities = { data: { items: payroll ? (listed.data?.items ?? []) : advisorOf.map((a) => ({ ref: a.legalEntity, name: a.name, country: a.country, timeZone: a.timeZone, rules: 'no-rules', categories: [], employerFields: [], locations: [] }) as Entity) } }
  const [chosen, setChosen] = useState<string | null>(null)
  const [typed, setMonth] = useState<string | null>(null)
  const entity = (entities.data?.items ?? []).find((e) => e.ref === chosen) ?? entities.data?.items[0]
  const month = typed ?? lastMonth(entity?.timeZone)
  const make = useAction(app, 'makeExport')
  const { items } = useCollection(app, 'exports', { where: entity ? { legalEntity: entity.ref } : undefined, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 100 })
  const kinds = EXPORT_KINDS.filter((k) => k !== 'datev-lodas' || entity?.country === 'DE')
  if (!loading && !payroll && !advisorOf.length)
    return (
      <Page title={t('exports')} icon="download">
        <PayrollOnly />
      </Page>
    )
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
              {entities.data.items.length > 1 && <Select label={t('legalEntity')} value={entity?.ref ?? ''} options={entities.data.items.map((e) => ({ value: e.ref, label: e.name }))} onChange={setChosen} />}
              <TextField label={t('month')} description="YYYY-MM" value={month} onChange={setMonth} />
            </Stack>
            <Stack direction="horizontal" wrap gap="sm">
              {entity &&
                kinds.map((k) => (
                  <Button key={k} variant="secondary" loading={make.loading} onPress={() => void attempt(t, () => make.run({ legalEntity: entity.ref, month, kind: k, language: locale }))}>
                    {t(`export_${k.replace(/-/g, '_')}` as Key)}
                  </Button>
                ))}
            </Stack>
          </Stack>
        </Section>
        <Section title={t('filesMade')} description={t('filesMadeHint')}>
          {items.length ? (
            <Stack gap="sm">
              {items.map((x) => (
                <Card key={x.id}>
                  <Stack gap="xs">
                    <Text weight="medium">
                      {formatMonth(x.month, locale)} · {t(`export_${x.kind.replace(/-/g, '_')}` as Key)} · {t(`exportStatus_${x.status}` as Key)} · {formatDate(x.createdAt, locale)}
                    </Text>
                    <Text tone="muted">{t('exportPeople', { count: x.people ?? 0, held: x.held ?? 0 })}</Text>
                    {x.file && <FileLink file={x.file as FileRef} label={t('download')} />}
                    {x.report && <FileLink file={x.report as FileRef} label={t('exportReport')} />}
                  </Stack>
                </Card>
              ))}
            </Stack>
          ) : (
            <EmptyState icon="download" title={t('noExports')} description={t('noExportsHint')} />
          )}
        </Section>
      </Stack>
    </Page>
  )
}
