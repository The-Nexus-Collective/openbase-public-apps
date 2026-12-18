import { useEffect, useState } from 'react'
import { useAction, useClient, useReadAction } from '@openbase/app-sdk/react'
import type { Money } from '@openbase/app-sdk'
import { Banner, Button, EmptyState, Page, Section, Select, Skeleton, Stack, Table, notify, saveFileDialog, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { outOfBand } from '../../shared/pay'
import type { PayAttributes } from '../../shared/pay-report'
import { CSV_TYPE, csvFileName, tableCsv, type CsvColumn } from '../../shared/table-csv'
import type { Key } from '../../shared/strings'
import { Help, NoPeople } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { STANDING_TONES, type BandData, type Positions } from '../views'

const ALL = 'all'

/** Where each person's pay sits in the band of their job, compared at full time (C17); HR only, pay as HR Core lets them read it (C7). */
export function PositionsPage() {
  const { t, money, percent, locale } = useT()
  const access = useAccess()
  const client = useClient(app)
  const report = useAction<Positions>(app, 'payReport')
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
  async function exportPay() {
    const target = await saveFileDialog({ name: csvFileName(t('payExportName'), places.data?.today ?? '') })
    if (!target) return
    await attempt(t, async () => {
      const data = await report.run(entity === ALL ? {} : { legalEntity: entity })
      await client.files.save(new Blob([tableCsv(payColumns(t, entityName), data.positions, locale)], { type: CSV_TYPE }), target)
      void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
    })
  }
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
      <Section
        title={t('positionsTitle')}
        description={t('positionsHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help terms={['position', 'compaRatio', 'fullTime', 'payRead']} />
            {rows.length ? <Button variant="secondary" icon="download" loading={report.loading} onPress={() => void exportPay()}>{t('exportPay')}</Button> : null}
          </Stack>
        }
      >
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
        ) : data.data?.people === false && entity === ALL ? (
          <NoPeople />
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

type Row = Positions['positions'][number] & { attributes?: PayAttributes }

/** HR's export of pay attributes: one row per person, amounts as numbers in their currency, in the reader's language. */
function payColumns(t: ReturnType<typeof useT>['t'], entityName: Map<string, string>): CsvColumn<Row>[] {
  const num = (m: Money | null | undefined) => (m ? Number(m.amount) : null)
  return [
    { header: t('person'), value: (r) => r.name },
    { header: t('job'), value: (r) => r.jobName ?? r.jobTitle },
    { header: t('legalEntity'), value: (r) => (r.legalEntity ? (entityName.get(r.legalEntity) ?? null) : null) },
    { header: t('currency'), value: (r) => r.pay?.currency ?? r.attributes?.asPaid?.currency ?? null },
    { header: t('fte'), value: (r) => r.attributes?.fte ?? null },
    { header: t('payAsPaid'), value: (r) => num(r.attributes?.asPaid) },
    { header: t('payFullTime'), value: (r) => num(r.pay) },
    { header: t('hourlyFullTime'), value: (r) => num(r.attributes?.hourly) },
    { header: t('recurringYear'), value: (r) => num(r.attributes?.recurring) },
    { header: t('oneTimeYear'), value: (r) => num(r.attributes?.oneTime) },
    { header: t('bonusYear'), value: (r) => num(r.attributes?.bonus) },
    { header: t('targetYear'), value: (r) => num(r.attributes?.target) },
    { header: t('ote'), value: (r) => num(r.attributes?.onTarget) },
    { header: t('totalPayout'), value: (r) => num(r.attributes?.totalPayout) },
    { header: t('minimum'), value: (r) => num(r.band?.min) },
    { header: t('maximum'), value: (r) => num(r.band?.max) },
    { header: t('position'), value: (r) => r.position },
    { header: t('compaRatio'), value: (r) => r.compaRatio },
  ]
}
