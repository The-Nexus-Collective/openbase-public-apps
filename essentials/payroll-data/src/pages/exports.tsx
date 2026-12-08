import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Checkbox, EmptyState, FileLink, Form, Heading, Page, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { addMonths, firstOfMonth } from '../../rules/core/dates'
import { localDay } from '../../shared/day'
import { MAPPING_TABLES, READABLE_PARTS, type MappingTable, type ReadablePart } from '../../shared/exports'
import { EXPORT_KINDS } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, formatMonth, useRoles, useT } from '../i18n'
import type { Entity } from './home'

const lastMonth = (timeZone: string | undefined) => addMonths(firstOfMonth(localDay(timeZone)), -1).slice(0, 7)

function Mappings({ entity }: { entity: Entity }) {
  const { t } = useT()
  const save = useAction(app, 'saveMapping')
  const { items } = useCollection(app, 'mappings', { where: { legalEntity: entity.ref }, limit: 500 })
  const [table, setTable] = useState<MappingTable>('wage-type')
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  return (
    <Card>
      <Stack gap="md">
        <Heading level={3}>{t('mappings')}</Heading>
        <Text tone="muted">{t('mappingsHint')}</Text>
        {items.length > 0 && (
          <Table
            columns={[
              { key: 'table', label: t('mappingTable') },
              { key: 'source', label: t('mappingSource') },
              { key: 'target', label: t('mappingTarget'), width: 'sm' },
            ]}
            rows={items.map((m) => ({ id: m.id, table: t(`table_${m.table.replace(/-/g, '_')}` as Key), source: m.source, target: m.target }))}
            rowActions={[{ id: 'remove', label: t('remove'), icon: 'trash' }]}
            onRowAction={(d) => {
              const m = items.find((x) => x.id === d.rowId)
              if (m) void attempt(t, () => save.run({ legalEntity: entity.ref, table: m.table, source: m.source, target: '' }))
            }}
          />
        )}
        <Form onSubmit={() => void attempt(t, () => save.run({ legalEntity: entity.ref, table, source, target })).then((ok) => ok && (setSource(''), setTarget('')))}>
          <Stack direction="horizontal" wrap gap="md">
            <Select label={t('mappingTable')} value={table} options={MAPPING_TABLES.map((x) => ({ value: x, label: t(`table_${x.replace(/-/g, '_')}` as Key) }))} onChange={(v) => setTable(v as MappingTable)} />
            <TextField label={t('mappingSource')} description={t('mappingSourceHint')} value={source} onChange={setSource} />
            <TextField label={t('mappingTarget')} value={target} onChange={setTarget} />
          </Stack>
          <Button variant="secondary" type="submit" loading={save.loading}>
            {t('save')}
          </Button>
        </Form>
      </Stack>
    </Card>
  )
}

function Parts({ entity }: { entity: Entity }) {
  const { t } = useT()
  const save = useAction(app, 'exportColumns')
  const [parts, setParts] = useState<ReadablePart[]>([...READABLE_PARTS])
  return (
    <Card>
      <Form onSubmit={() => void attempt(t, () => save.run({ legalEntity: entity.ref, validFrom: localDay(entity.timeZone), parts }))}>
        <Heading level={3}>{t('readableParts')}</Heading>
        <Text tone="muted">{t('readablePartsHint')}</Text>
        {READABLE_PARTS.map((p) => (
          <Checkbox key={p} label={t(`part_${p}` as Key)} checked={parts.includes(p)} onChange={(on) => setParts((all) => (on ? [...all, p] : all.filter((x) => x !== p)))} />
        ))}
        <Button variant="secondary" type="submit" loading={save.loading}>
          {t('save')}
        </Button>
      </Form>
    </Card>
  )
}

/** The files of a legal entity's month for the tax advisor or the accounting office (P9). */
export function ExportsPage() {
  const { t, locale } = useT()
  const { payroll, admin, advisorOf } = useRoles()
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
  return (
    <Page title={t('exports')} subtitle={t('exportsHint')} icon="download">
      <Stack gap="md">
        <Stack direction="horizontal" wrap gap="md">
          <Select label={t('legalEntity')} value={entity?.ref ?? ''} options={(entities.data?.items ?? []).map((e) => ({ value: e.ref, label: e.name }))} onChange={setChosen} />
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
          <EmptyState icon="download" title={t('noExports')} />
        )}
        {entity && payroll && <Mappings entity={entity} />}
        {entity && admin && <Parts entity={entity} />}
      </Stack>
    </Page>
  )
}
