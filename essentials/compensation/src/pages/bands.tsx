import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, Section, Select, Skeleton, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { bandFromMid, fromCents } from '../../shared/pay'
import { Help } from '../help'
import { attempt, useAccess, useT } from '../i18n'
import { levelLabel, type BandData, type BandView } from '../views'

const EVERYWHERE = 'everywhere'

/** Salary bands per job of HR Core's catalog and place, from a day (C2). */
export function BandsPage() {
  const { t, money } = useT()
  const access = useAccess()
  const data = useReadAction<BandData>(app, 'bandData', access.hr ? {} : null, { collections: ['bands'] })
  const remove = useAction(app, 'deleteBand')
  const [open, setOpen] = useState<BandView | 'new' | null>(null)
  if (access.loading) return <Page title={t('bands')}><Skeleton lines={6} /></Page>
  if (!access.hr) return <Page title={t('bands')}><EmptyState icon="lock" title={t('forHrTitle')} description={t('forHrHint')} /></Page>
  const d = data.data
  const jobs = new Map((d?.jobs ?? []).map((j) => [j.ref, j]))
  const placeName = new Map([...(d?.legalEntities ?? []), ...(d?.locations ?? [])].map((p) => [p.ref, p.name]))
  const where = (b: BandView) => (b.location ? placeName.get(b.location) : b.legalEntity ? placeName.get(b.legalEntity) : t('everywhere')) ?? ''
  return (
    <Page title={t('bands')} width="wide">
      <Section
        title={t('bandsTitle')}
        description={t('bandsHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            <Help terms={['band', 'fullTime']} />
            {d?.jobs.length ? <Button icon="add" onPress={() => setOpen('new')}>{t('newBand')}</Button> : null}
          </Stack>
        }
      >
        {!d ? (
          <Skeleton lines={6} />
        ) : !d.jobs.length ? (
          <EmptyState icon="briefcase" title={t('noJobsTitle')} description={t('noJobsHint')} />
        ) : d.bands.length ? (
          <Table
            columns={[
              { key: 'job', label: t('job') },
              { key: 'family', label: t('jobFamily') },
              { key: 'level', label: t('level') },
              { key: 'where', label: t('appliesTo') },
              { key: 'min', label: t('minimum'), type: 'number' },
              { key: 'mid', label: t('midpoint'), type: 'number' },
              { key: 'max', label: t('maximum'), type: 'number' },
              { key: 'from', label: t('from'), type: 'date', width: 'sm' },
            ]}
            rows={d.bands.map((b) => {
              const j = jobs.get(b.job)
              return { id: b.id, job: j?.name ?? b.jobName ?? '', family: j?.family ?? '', level: j ? levelLabel(j) : '', where: where(b), min: money(b.min), mid: money(b.mid), max: money(b.max), from: b.validFrom }
            })}
            onRowPress={(id) => setOpen(d.bands.find((b) => b.id === id) ?? null)}
            rowMenu={[{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' }]}
            onRowAction={({ rowId }) => void attempt(t, () => remove.run({ band: rowId }))}
          />
        ) : (
          <EmptyState icon="sliders" title={t('noBandsTitle')} description={t('noBandsHint')} />
        )}
      </Section>
      {d ? <BandDialog band={open} data={d} onClose={() => setOpen(null)} /> : null}
    </Page>
  )
}

function BandDialog({ band, data, onClose }: { band: BandView | 'new' | null; data: BandData; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveBand')
  const existing = band && band !== 'new' ? band : null
  // The currency follows the place: a location's, else its legal entity's; everywhere takes the main legal entity's.
  const main = data.legalEntities.find((e) => e.isDefault) ?? data.legalEntities[0]
  const currencyOf = (where: string): string | null => {
    const location = data.locations.find((l) => l.ref === where)
    const entity = data.legalEntities.find((e) => e.ref === (location ? location.legalEntity : where))
    return location?.currency ?? entity?.currency ?? (where === EVERYWHERE ? (main?.currency ?? null) : null)
  }
  const firstCurrency = main?.currency ?? 'EUR'
  const empty = { job: data.jobs[0]?.ref ?? '', where: EVERYWHERE, currency: firstCurrency, min: '', mid: '', max: '', validFrom: data.today, note: '', spread: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    setForm(
      existing
        ? {
            job: existing.job,
            where: existing.location ?? existing.legalEntity ?? EVERYWHERE,
            currency: existing.min.currency,
            min: existing.min.amount,
            mid: existing.midGiven ? existing.mid.amount : '',
            max: existing.max.amount,
            validFrom: existing.validFrom,
            note: existing.note ?? '',
            spread: '',
          }
        : empty,
    )
    // Filled when another band is opened, not on every live update of the open one.
  }, [band === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const isLocation = data.locations.some((l) => l.ref === form.where)
  const amount = (v: string) => v.trim().replace(',', '.')
  const ready = Boolean(form.job && form.min.trim() && form.max.trim() && form.validFrom && /^[A-Z]{3}$/.test(form.currency.trim().toUpperCase()))
  async function submit() {
    const currency = form.currency.trim().toUpperCase()
    const ok = await attempt(t, () =>
      save.run({
        ...(existing ? { band: existing.id } : {}),
        job: form.job,
        legalEntity: form.where !== EVERYWHERE && !isLocation ? form.where : null,
        location: isLocation ? form.where : null,
        min: { amount: amount(form.min), currency },
        mid: form.mid.trim() ? { amount: amount(form.mid), currency } : null,
        max: { amount: amount(form.max), currency },
        validFrom: form.validFrom,
        note: form.note.trim() || null,
      }),
    )
    if (ok) onClose()
  }
  const places = [
    { value: EVERYWHERE, label: t('everywhere') },
    ...data.legalEntities.map((e) => ({ value: e.ref, label: e.name })),
    ...data.locations.map((l) => ({ value: l.ref, label: t('locationOption', { name: l.name }) })),
  ]
  return (
    <Dialog
      open={band !== null}
      size="md"
      title={existing ? (existing.jobName ?? t('band')) : t('newBand')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Text tone="muted">{t('bandDialogHint')}</Text>
          <Select label={t('job')} value={form.job} searchable options={data.jobs.map((j) => ({ value: j.ref, label: j.name, description: [j.family, levelLabel(j)].filter(Boolean).join(' · ') }))} onChange={set('job')} />
          <Select label={t('appliesTo')} value={form.where} options={places} onChange={(v) => setForm((f) => ({ ...f, where: v, currency: currencyOf(v) ?? f.currency }))} />
          <TextField label={t('currency')} description={t('currencyHint')} value={form.currency} onChange={set('currency')} required />
          <TextField label={t('minimum')} type="number" min="0" step="100" value={form.min} onChange={set('min')} required />
          <TextField label={t('midpoint')} description={t('midpointHint')} type="number" min="0" step="100" value={form.mid} onChange={set('mid')} />
          <Stack direction="horizontal" gap="sm" align="end">
            <TextField label={t('rangeSpread')} description={t('rangeSpreadHint')} type="number" min="1" max="300" step="5" value={form.spread} onChange={set('spread')} />
            <Button
              variant="secondary"
              disabled={!(Number(amount(form.mid)) > 0 && Number(amount(form.spread)) > 0)}
              onPress={() => {
                const b = bandFromMid(Math.round(Number(amount(form.mid)) * 100), Number(amount(form.spread)))
                setForm((f) => ({ ...f, min: fromCents(b.min), max: fromCents(b.max) }))
              }}
            >
              {t('fromMidAndSpread')}
            </Button>
          </Stack>
          <TextField label={t('maximum')} type="number" min="0" step="100" value={form.max} onChange={set('max')} required />
          <TextField label={t('from')} type="date" value={form.validFrom} onChange={set('validFrom')} required />
          <TextField label={t('note')} multiline value={form.note} onChange={set('note')} />
        </Stack>
      </Form>
    </Dialog>
  )
}
