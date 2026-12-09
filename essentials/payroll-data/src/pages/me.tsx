import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, EmptyState, FileLink, Heading, Page, Section, Stack, Text } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { AreaCard, AreaDialog, type AreaView, type EmploymentView } from '../area'
import { areaKey } from '../fields'
import { Help } from '../help'
import { attempt, formatDate, formatMonth, useT } from '../i18n'
import { missingText } from './people'

/** The person's own payroll data: read, and propose changes HR confirms (P10). */
export function MePage() {
  const { t, locale } = useT()
  const res = useReadAction<{ items: EmploymentView[] }>(app, 'myPayrollData', {}, { collections: ['records', 'proposals'] })
  const withdraw = useAction(app, 'withdrawProposal')
  const [editing, setEditing] = useState<{ employment: string; timeZone: string; view: AreaView } | null>(null)
  const items = res.data?.items ?? []
  const { items: slips } = useCollection(app, 'payslips', { orderBy: { field: 'month', direction: 'desc' }, limit: 60 })
  return (
    <Page title={t('myData')} subtitle={t('myDataHint')} icon="user" actions={<Help terms={['masterData', 'proposal', 'payslip']} />}>
      <Stack gap="lg">
        {slips.length > 0 && (
          <Section title={t('payslips')} description={t('payslipsHint')}>
            <Stack gap="xs">
              {slips.map((p) => p.file && <FileLink key={p.id} file={p.file as FileRef} label={t('payslipOf', { month: formatMonth(p.month, locale) })} />)}
            </Stack>
          </Section>
        )}
        {!items.length && <EmptyState icon="user" title={t('noEmployment')} description={t('noEmploymentHint')} />}
        {items.map((v) => (
          <Stack key={v.employment.ref} gap="md">
            <Heading level={2}>{v.legalEntity.name}</Heading>
            {v.missing.length > 0 && (
              <Banner tone="warning" title={t('pleaseComplete')}>
                {missingText(t, v.missing)}
              </Banner>
            )}
            {v.proposals.map((p) => (
              <Card key={p.id}>
                <Stack direction="horizontal" justify="between" align="center">
                  <Text>{t('proposalOpen', { area: t(areaKey(p.area)), day: formatDate(p.validFrom, locale) })}</Text>
                  <Button variant="secondary" onPress={() => void attempt(t, () => withdraw.run({ proposal: p.id }))}>
                    {t('withdraw')}
                  </Button>
                </Stack>
              </Card>
            ))}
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
