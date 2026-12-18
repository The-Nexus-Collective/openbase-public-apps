import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, FileLink, Heading, Page, Section, Stack, Table, TableCell } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { AreaCard, AreaDialog, type AreaView, type EmploymentView } from '../area'
import { areaKey } from '../fields'
import { Help, NoPeople, usePeopleReady } from '../help'
import { attempt, formatDate, formatMonth, useRoles, useT } from '../i18n'
import { missingText } from './people'

/** The person's own payroll data: read, and propose changes HR confirms (P10). */
export function MePage() {
  const { t, locale } = useT()
  const res = useReadAction<{ items: EmploymentView[] }>(app, 'myPayrollData', {}, { collections: ['records', 'proposals'] })
  const withdraw = useAction(app, 'withdrawProposal')
  const [editing, setEditing] = useState<{ employment: string; timeZone: string; view: AreaView } | null>(null)
  const items = res.data?.items ?? []
  const { items: slips } = useCollection(app, 'payslips', { orderBy: { field: 'month', direction: 'desc' }, limit: 60 })
  // Only payroll without an employment of their own asks: HR Core may have nobody yet, and then that is the first step.
  const { payroll } = useRoles()
  const people = usePeopleReady(payroll && !res.loading && !items.length)
  return (
    <Page title={t('myData')} subtitle={t('myDataHint')} icon="user" actions={<Help terms={['masterData', 'proposal', 'payslip']} />}>
      <Stack gap="lg">
        {slips.length > 0 && (
          <Section title={t('payslips')} description={t('payslipsHint')}>
            <Table columns={[{ key: 'month', label: t('month') }, { key: 'file', label: t('file') }]} rows={slips.map((p) => ({ id: p.id, month: formatMonth(p.month, locale), file: p.file ? t('download') : '' }))}>
              {slips.flatMap((p) =>
                p.file
                  ? [
                      <TableCell key={p.id} row={p.id} column="file">
                        <FileLink file={p.file as FileRef} label={t('payslipOf', { month: formatMonth(p.month, locale) })} />
                      </TableCell>,
                    ]
                  : [],
              )}
            </Table>
          </Section>
        )}
        {!items.length && (people === false ? <NoPeople /> : <EmptyState icon="user" title={t('noEmployment')} description={t('noEmploymentHint')} />)}
        {items.map((v) => (
          <Stack key={v.employment.ref} gap="md">
            <Heading level={2}>{v.legalEntity.name}</Heading>
            {v.missing.length > 0 && (
              <Banner tone="warning" title={t('pleaseComplete')}>
                {missingText(t, v.missing)}
              </Banner>
            )}
            {v.proposals.length > 0 && (
              <Section title={t('myProposals')} description={t('myProposalsHint')}>
                <Table
                  columns={[
                    { key: 'area', label: t('area') },
                    { key: 'from', label: t('validFrom') },
                  ]}
                  rows={v.proposals.map((p) => ({ id: p.id, area: t(areaKey(p.area)), from: formatDate(p.validFrom, locale) }))}
                  rowActions={[{ id: 'withdraw', label: t('withdraw'), icon: 'undo' }]}
                  onRowAction={(d) => void attempt(t, () => withdraw.run({ proposal: d.rowId }))}
                />
              </Section>
            )}
            {v.areas
              .filter((a) => a.fields.some((f) => f.self) || Object.keys(a.values).length)
              .map((a) => (
                <AreaCard key={a.area} view={a} onEdit={a.fields.some((f) => f.self) ? () => setEditing({ employment: v.employment.ref, timeZone: v.timeZone, view: a }) : undefined} editLabel={t('proposeChange')} />
              ))}
          </Stack>
        ))}
      </Stack>
      {editing && <AreaDialog employment={editing.employment} timeZone={editing.timeZone} view={editing.view} self onClose={() => setEditing(null)} />}
    </Page>
  )
}
