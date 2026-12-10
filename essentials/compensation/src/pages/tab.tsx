import { useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, Stack, Table, type SurfaceObject } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useAccess, useT } from '../i18n'
import { standingKey } from './positions'
import { STANDING_TONES, type Positions } from '../views'

/** The Compensation tab on HR Core's person page (ADR 0010): where the person's pay sits in the band, for HR only (C12: own band off by default). */
export function PersonTab({ object }: { object: SurfaceObject }) {
  const { t, money, percent } = useT()
  const access = useAccess()
  const res = useReadAction<Positions>(app, 'personPositions', access.hr && object.ref ? { employee: object.ref } : null, { collections: ['bands'] })
  if (!access.loading && !access.hr) return <EmptyState icon="lock" title={t('forHrTitle')} description={t('tabForHrHint')} />
  const rows = res.data?.positions ?? []
  if (!res.loading && !rows.length) return <EmptyState icon="scale" title={t('noPositions')} description={t('tabEmptyHint')} />
  return (
    <Stack gap="md">
      <Table
        columns={[
          { key: 'job', label: t('job') },
          { key: 'pay', label: t('payFullTime'), type: 'number' },
          { key: 'band', label: t('band') },
          { key: 'position', label: t('position'), type: 'number', width: 'sm' },
          { key: 'compa', label: t('compaRatio'), type: 'number', width: 'sm' },
          { key: 'standing', label: t('standing'), type: 'badge', tones: Object.fromEntries(Object.entries(STANDING_TONES).map(([k, tone]) => [t(standingKey(k)), tone])) },
        ]}
        rows={rows.map((r) => ({
          id: r.employment,
          job: r.jobName ?? r.jobTitle ?? '',
          pay: r.pay ? money(r.pay) : '',
          band: r.band ? `${money(r.band.min)} – ${money(r.band.max)}` : '',
          position: percent(r.position),
          compa: percent(r.compaRatio),
          standing: t(standingKey(r.standing)),
        }))}
      />
    </Stack>
  )
}
