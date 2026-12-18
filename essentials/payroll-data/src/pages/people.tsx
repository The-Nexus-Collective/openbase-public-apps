import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, FileField, notify, Page, Section, Select, Stack, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import { categoryKey, fieldsText } from '../../shared/strings'
import { AreaCard, AreaDialog, type AreaView, type EmploymentView } from '../area'
import { Help, NoPeople, PayrollOnly, usePeopleReady } from '../help'
import { attempt, formatDate, formatMonth, startEntity, useRoles, useT } from '../i18n'
import { monthChoices } from './exports'
import type { Entity } from './home'

type Person = { employment: string; name: string; personnelNumber: string | null; relationship: string | null; startDate: string | null; exitDate: string | null; onPayroll: boolean; category: string | null; iban: string | null; missing: string[] }

/** `area.field` as the person reads it. */
export function missingText(t: ReturnType<typeof useT>['t'], missing: readonly string[]): string {
  return fieldsText(t, missing)
}

/** HR files the payslip of a month with the day the person may read it (section 12). */
function Payslip({ employment, timeZone }: { employment: string; timeZone: string }) {
  const { t, locale } = useT()
  const upload = useAction(app, 'uploadPayslip')
  const file = useAction(app, 'fileDocuments')
  const months = monthChoices(timeZone, 13)
  const [month, setMonth] = useState(months[1] ?? months[0] ?? '')
  const [releaseOn, setReleaseOn] = useState(() => localDay(timeZone))
  return (
    <Section title={t('uploadPayslip')} description={t('uploadPayslipHint')} actions={<Help terms={['payslip']} />}>
      <Stack gap="sm">
        <Stack direction="horizontal" wrap gap="md">
          <Select label={t('month')} value={month} options={months.map((m) => ({ value: m, label: formatMonth(m, locale) }))} onChange={setMonth} />
          <TextField label={t('releaseOn')} description={t('releaseOnHint')} type="date" value={releaseOn} onChange={setReleaseOn} />
        </Stack>
        <FileField
          label={t('payslipFile')}
          collection="payslips"
          field="file"
          accept={['application/pdf']}
          value={null}
          onChange={(file) => {
            if (file) void attempt(t, () => upload.run({ employment, month, file, releaseOn }))
          }}
        />
        <Text tone="muted">{t('fileDocumentsHint')}</Text>
        <Button
          variant="secondary"
          loading={file.loading}
          onPress={() =>
            void attempt(t, async () => {
              const res = (await file.run({ employment })) as { filed: number; waiting: number }
              void notify({ message: t('documentsFiled', { filed: String(res.filed), waiting: String(res.waiting) }) })
            })
          }
        >
          {t('fileDocuments')}
        </Button>
      </Stack>
    </Section>
  )
}

function PersonDialog({ employment, onClose }: { employment: string; onClose: () => void }) {
  const { t, locale } = useT()
  const [editing, setEditing] = useState<AreaView | null>(null)
  const res = useReadAction<{ data: EmploymentView }>(app, 'masterData', { employment }, { collections: ['records', 'proposals'] })
  const v = res.data?.data
  return (
    <Dialog open size="lg" title={v?.person.name ?? ''} description={v ? (v.employment.personnelNumber ? `${v.legalEntity.name} · ${t('personnelNumberIs', { number: v.employment.personnelNumber })}` : v.legalEntity.name) : ''} onClose={onClose}>
      {v && (
        <Stack gap="md">
          {v.missing.length > 0 && <Text tone="danger">{t('missingList', { list: missingText(t, v.missing) })}</Text>}
          {v.employment.exitDate && <Text tone="muted">{t('exitOn', { day: formatDate(v.employment.exitDate, locale) })}</Text>}
          <Section title={t('masterData')} description={t('masterDataHint')} actions={<Help terms={['masterData', 'areas', 'validFrom']} />}>
            {v.areas.map((a) => (
              <AreaCard key={a.area} view={a} onEdit={() => setEditing(a)} editLabel={t('edit')} />
            ))}
          </Section>
          <Payslip employment={employment} timeZone={v.timeZone} />
        </Stack>
      )}
      {editing && v && <AreaDialog employment={employment} timeZone={v.timeZone} view={editing} self={false} onClose={() => setEditing(null)} />}
    </Dialog>
  )
}

/** The payroll roles' view: everyone on a legal entity's payroll with what is still missing. */
export function PeoplePage() {
  const { t, locale } = useT()
  const { payroll, payrollOf, loading } = useRoles()
  const navigate = useNavigate()
  const entities = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const [chosen, setChosen] = useState<string | null>(null)
  const legalEntity = chosen ?? startEntity(entities.data?.items ?? [], payrollOf)?.ref ?? null
  const people = useReadAction<{ items: Person[] }>(app, 'payrollPeople', payroll && legalEntity ? { legalEntity } : null, { collections: ['records', 'settings'] })
  const [open, setOpen] = useState<string | null>(null)
  const items = people.data?.items ?? []
  // Nobody on a payroll is usually a setting; with no people in HR Core at all, that is the first step, and it says so.
  const hrCoreEmpty = usePeopleReady(payroll && !entities.loading && !people.loading && items.length === 0) === false
  return (
    <Page
      title={t('people')}
      subtitle={t('peopleHint')}
      icon="users"
      actions={
        payroll ? (
          <Stack direction="horizontal" gap="sm" align="center">
            <Button variant="secondary" icon="upload" onPress={() => navigate('/import')}>
              {t('import')}
            </Button>
            <Help terms={['masterData', 'notOnPayroll', 'category', 'payslip']} />
          </Stack>
        ) : undefined
      }
    >
      <Stack gap="md">
        {(entities.data?.items ?? []).length > 1 && <Select label={t('legalEntity')} value={legalEntity ?? ''} options={(entities.data?.items ?? []).map((e) => ({ value: e.ref, label: e.name }))} onChange={setChosen} />}
        {!loading && !payroll ? (
          <PayrollOnly />
        ) : items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'number', label: t('personnelNumber'), width: 'sm' },
              { key: 'category', label: t('category') },
              { key: 'iban', label: t('field_iban') },
              { key: 'dates', label: t('employed') },
              { key: 'missing', label: t('missing') },
            ]}
            rows={items.map((p) => ({
              id: p.employment,
              name: p.onPayroll ? p.name : `${p.name} (${t('notOnPayrollShort')})`,
              number: p.personnelNumber ?? '',
              category: p.category ? t(categoryKey(p.category)) : '—',
              iban: p.iban ?? '—',
              dates: `${formatDate(p.startDate, locale)}${p.exitDate ? ` – ${formatDate(p.exitDate, locale)}` : ''}`,
              missing: p.missing.length ? missingText(t, p.missing) : t('complete'),
            }))}
            rowActions={[{ id: 'open', label: t('open'), icon: 'chevron-right' }]}
            onRowAction={(d) => setOpen(d.rowId)}
            onRowPress={setOpen}
          />
        ) : hrCoreEmpty ? (
          <NoPeople />
        ) : (
          <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
        )}
      </Stack>
      {open && <PersonDialog employment={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}
