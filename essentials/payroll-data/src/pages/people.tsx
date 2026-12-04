import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Dialog, EmptyState, Page, Select, Stack, Table, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { categoryKey } from '../../shared/strings'
import { AreaCard, AreaDialog, type AreaView, type EmploymentView } from '../area'
import { areaKey, fieldKey } from '../fields'
import { formatDate, useRoles, useT } from '../i18n'
import type { Entity } from './home'

type Person = { employment: string; name: string; personnelNumber: string | null; relationship: string | null; startDate: string | null; exitDate: string | null; onPayroll: boolean; category: string | null; iban: string | null; missing: string[] }

/** `area.field` as the person reads it. */
export function missingText(t: ReturnType<typeof useT>['t'], missing: readonly string[]): string {
  return missing.map((m) => {
    const [area, field] = m.split('.') as [string, string]
    return `${t(areaKey(area))}: ${t(fieldKey(field))}`
  }).join('; ')
}

function PersonDialog({ employment, onClose }: { employment: string; onClose: () => void }) {
  const { t, locale } = useT()
  const [editing, setEditing] = useState<AreaView | null>(null)
  const res = useReadAction<{ data: EmploymentView }>(app, 'masterData', { employment }, { collections: ['records', 'proposals'] })
  const v = res.data?.data
  return (
    <Dialog open title={v?.person.name ?? ''} description={v ? `${v.legalEntity.name} · ${v.employment.personnelNumber ?? ''}` : ''} onClose={onClose}>
      {v && (
        <Stack gap="md">
          {v.missing.length > 0 && <Text tone="danger">{t('missingList', { list: missingText(t, v.missing) })}</Text>}
          {v.employment.exitDate && <Text tone="muted">{t('exitOn', { day: formatDate(v.employment.exitDate, locale) })}</Text>}
          {v.areas.map((a) => (
            <AreaCard key={a.area} view={a} onEdit={() => setEditing(a)} editLabel={t('edit')} />
          ))}
        </Stack>
      )}
      {editing && <AreaDialog employment={employment} view={editing} self={false} onClose={() => setEditing(null)} />}
    </Dialog>
  )
}

/** The payroll roles' view: everyone on a legal entity's payroll with what is still missing. */
export function PeoplePage() {
  const { t, locale } = useT()
  const { payroll } = useRoles()
  const entities = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const [chosen, setChosen] = useState<string | null>(null)
  const legalEntity = chosen ?? entities.data?.items[0]?.ref ?? null
  const people = useReadAction<{ items: Person[] }>(app, 'payrollPeople', payroll && legalEntity ? { legalEntity } : null, { collections: ['records', 'settings'] })
  const [open, setOpen] = useState<string | null>(null)
  const items = people.data?.items ?? []
  return (
    <Page title={t('people')} subtitle={t('peopleHint')} icon="users">
      <Stack gap="md">
        <Select label={t('legalEntity')} value={legalEntity ?? ''} options={(entities.data?.items ?? []).map((e) => ({ value: e.ref, label: e.name }))} onChange={setChosen} />
        {items.length ? (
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
            rowActions={[{ id: 'open', label: t('open'), icon: 'edit' }]}
            onRowAction={(d) => setOpen(d.rowId)}
          />
        ) : (
          <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
        )}
      </Stack>
      {open && <PersonDialog employment={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}
