import { useEffect, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, Page, Section, Select, Skeleton, Stack, Table, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { outOfBand } from '../../shared/pay'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { useAccess, useT } from '../i18n'
import { STANDING_TONES, type BandData, type Positions } from '../views'

const ALL = 'all'

/** Where each person's pay sits in the band of their job, compared at full time (C17); HR only, pay as HR Core lets them read it (C7). */
export function PositionsPage() {
  const { t, money, percent } = useT()
  const access = useAccess()
  const navigate = useNavigate()
  const [entity, setEntity] = useState(ALL)
  // The start page: everyone without HR lands on what is theirs, the published criteria and their own band.
  useEffect(() => {
    if (!access.loading && !access.hr) navigate('/transparency')
  }, [access.loading, access.hr])
  const data = useReadAction<Positions>(app, 'positions', access.hr ? (entity === ALL ? {} : { legalEntity: entity }) : null, { collections: ['bands'] })
  const places = useReadAction<BandData>(app, 'bandData', access.hr ? {} : null, { collections: ['bands'] })
  if (access.loading) return <Page title={t('positions')}><Skeleton lines={6} /></Page>
  if (!access.hr) return <Page title={t('positions')}><EmptyState icon="lock" title={t('forHrTitle')} description={t('forHrHint')} /></Page>
  const rows = data.data?.positions ?? []
  const entityName = new Map((places.data?.legalEntities ?? []).map((e) => [e.ref, e.name]))
  const noPay = rows.length > 0 && rows.every((r) => r.standing === 'noPay' || r.standing === 'noJob' || r.standing === 'noBand') && rows.some((r) => r.standing === 'noPay')
  return (
    <Page
      title={t('positions')}
      width="wide"
      actions={
        (places.data?.legalEntities.length ?? 0) > 1 ? (
          <Select label={t('legalEntity')} value={entity} options={[{ value: ALL, label: t('allLegalEntities') }, ...(places.data?.legalEntities ?? []).map((e) => ({ value: e.ref, label: e.name }))]} onChange={setEntity} />
        ) : undefined
      }
    >
      <Section title={t('positionsTitle')} description={t('positionsHint')} actions={<Help terms={['position', 'compaRatio', 'fullTime', 'payRead']} />}>
        {noPay && <Banner tone="info" title={t('noPayTitle')}>{t('noPayHint')}</Banner>}
        {data.loading && !data.data ? (
          <Skeleton lines={6} />
        ) : rows.length ? (
          <Stack gap="md">
            <Table
              columns={[
                { key: 'name', label: t('person') },
                { key: 'job', label: t('job') },
                { key: 'entity', label: t('legalEntity'), type: 'subtitle' },
                { key: 'pay', label: t('payFullTime'), type: 'number' },
                { key: 'band', label: t('band') },
                { key: 'position', label: t('position'), type: 'number', width: 'sm' },
                { key: 'compa', label: t('compaRatio'), type: 'number', width: 'sm' },
                { key: 'standing', label: t('standing'), type: 'badge', width: 'md', tones: Object.fromEntries(Object.entries(STANDING_TONES).map(([k, tone]) => [t(standingKey(k)), tone])) },
              ]}
              rows={rows.map((r) => ({
                id: r.employment,
                name: r.name,
                job: r.jobName ?? r.jobTitle ?? '',
                entity: r.legalEntity ? (entityName.get(r.legalEntity) ?? '') : '',
                pay: r.pay ? money(r.pay) + (r.hourly ? ` (${t('fromHourly')})` : '') : '',
                band: r.band ? `${money(r.band.min)} – ${money(r.band.max)}` : '',
                position: percent(r.position),
                compa: percent(r.compaRatio),
                standing: t(standingKey(r.standing)),
              }))}
            />
          </Stack>
        ) : (
          <EmptyState icon="users" title={t('noPositions')} description={t('noPositionsHint')} />
        )}
      </Section>
      <OutOfBandSection rows={rows} />
    </Page>
  )
}

/** Who is below or above their band per job, and the cost to lift everyone below to the minimum (out-of-band report). */
function OutOfBandSection({ rows }: { rows: Positions['positions'] }) {
  const { t, money } = useT()
  const groups = outOfBand(rows)
  if (!groups.length) return null
  const name = new Map(rows.map((r) => [r.job ?? '', r.jobName ?? r.jobTitle ?? '']))
  return (
    <Section title={t('outOfBandTitle')} description={t('outOfBandHint')}>
      <Table
        columns={[
          { key: 'job', label: t('job') },
          { key: 'below', label: t('standing_below'), type: 'number', width: 'sm' },
          { key: 'above', label: t('standing_above'), type: 'number', width: 'sm' },
          { key: 'within', label: t('standing_within'), type: 'number', width: 'sm' },
          { key: 'cost', label: t('costToMin'), type: 'number' },
        ]}
        rows={groups.map((g) => ({ id: g.job, job: name.get(g.job) ?? '', below: String(g.below), above: String(g.above), within: String(g.within), cost: g.costToMin.map((m) => money(m)).join(' + ') || '–' }))}
      />
    </Section>
  )
}

/** The words of a standing, for code that needs them outside a badge column. */
export const standingKey = (s: string): Key => `standing_${s}` as Key
