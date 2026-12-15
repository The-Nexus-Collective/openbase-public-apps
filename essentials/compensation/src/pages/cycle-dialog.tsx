import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, Form, PeopleField, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { BUDGET_BASES, CYCLE_KINDS, proposedCurrency, rateExample } from '../../shared/cycles'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'
import type { BandData } from '../views'

export type CycleSettings = {
  id: string
  name: string
  state: string
  currency: string
  rates: Record<string, string>
  budgetPercent: number
  kind?: 'review' | 'bonus'
  budgetAmount?: string | null
  hiddenColumns?: string[] | null
  filters?: { relationships?: string[]; teams?: string[]; locations?: string[]; startedBy?: string | null; unchangedSince?: string | null } | null
  budgetBasis: string
  effectiveDate: string | null
  signOff: boolean
  legalEntities: string[]
  managers: string[]
  viewers: string[]
}

/** The employment relationships of HR Core a cycle may be limited to. */
const RELATIONSHIPS = ['employee', 'managing-director', 'apprentice', 'intern', 'working-student', 'contractor'] as const
const ALL = 'all'

/** Rates as one line per currency, "PLN = 0.23", read back into { PLN: "0.23" }. */
const ratesText = (rates: Record<string, string>) => Object.entries(rates).map(([c, r]) => `${c} = ${r}`).join('\n')
const ratesOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split(/\r?\n/)
      .map((l) => l.split('=').map((x) => x.trim()))
      .filter((p) => p.length === 2 && p[0] && p[1])
      .map(([c, r]) => [c!.toUpperCase(), r!.replace(',', '.')]),
  )

/** Adds a review cycle or changes one; once launched only the rates and the effective date change. */
export function CycleDialog({ open, cycle, onClose, onSaved }: { open: boolean; cycle: CycleSettings | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const { t } = useT()
  const save = useAction<{ id: string }>(app, 'saveCycle')
  const places = useReadAction<BandData>(app, 'bandData', open ? {} : null, { collections: [] })
  const draft = !cycle || cycle.state === 'draft'
  const proposed = places.data ? proposedCurrency(places.data.legalEntities, places.data.own ?? []) : null
  const currencies = [...new Set((places.data?.legalEntities ?? []).map((e) => e.currency).filter((c): c is string => Boolean(c)))].sort()
  const empty = { kind: 'review', name: '', currency: 'EUR', rates: '', percent: '3', amount: '', basis: 'fullTime', effective: '', signOff: false, entities: [] as string[], managers: [] as string[], viewers: [] as string[], relationships: [] as string[], team: ALL, location: ALL, startedBy: '', unchangedSince: '' }
  const [form, setForm] = useState(empty)
  const example = rateExample(form.currency, currencies)
  useEffect(() => {
    if (!open) return
    setForm(
      cycle
        ? { kind: cycle.kind ?? 'review', name: cycle.name, currency: cycle.currency, rates: ratesText(cycle.rates), percent: String(cycle.budgetPercent), amount: cycle.budgetAmount ?? '', basis: cycle.budgetBasis, effective: cycle.effectiveDate ?? '', signOff: cycle.signOff, entities: [...cycle.legalEntities], managers: [...cycle.managers], viewers: [...(cycle.viewers ?? [])], relationships: [...(cycle.filters?.relationships ?? [])], team: cycle.filters?.teams?.[0] ?? ALL, location: cycle.filters?.locations?.[0] ?? ALL, startedBy: cycle.filters?.startedBy ?? '', unchangedSince: cycle.filters?.unchangedSince ?? '' }
        : { ...empty, effective: places.data?.today ?? '', currency: proposed ?? '' },
    )
    // Filled when the dialog opens, not on every live update.
  }, [open, cycle?.id ?? 'new', places.data?.today, proposed])
  const ready = Boolean(form.name.trim() && form.effective && /^[A-Za-z]{3}$/.test(form.currency.trim()) && Number(form.percent) >= 0)
  async function submit() {
    let id = cycle?.id ?? ''
    const ok = await attempt(t, async () => {
      const saved = await save.run({
        ...(cycle ? { cycle: cycle.id } : {}),
        kind: form.kind,
        name: form.name.trim(),
        legalEntities: form.entities,
        currency: form.currency.trim().toUpperCase(),
        rates: ratesOf(form.rates),
        budgetPercent: Number(form.percent.replace(',', '.')),
        budgetAmount: form.amount.trim() || null,
        filters: { relationships: form.relationships, teams: form.team === ALL ? [] : [form.team], locations: form.location === ALL ? [] : [form.location], startedBy: form.startedBy || null, unchangedSince: form.unchangedSince || null },
        budgetBasis: form.basis,
        effectiveDate: form.effective,
        signOff: form.signOff,
        managers: form.managers,
        viewers: form.viewers,
      })
      id = saved?.id ?? id
    })
    if (ok) {
      onClose()
      if (!cycle && id) onSaved?.(id)
    }
  }
  const toggle = (ref: string, on: boolean) => setForm((f) => ({ ...f, entities: on ? [...f.entities, ref] : f.entities.filter((x) => x !== ref) }))
  return (
    <Dialog
      open={open}
      size="md"
      title={cycle ? cycle.name : t('newCycle')}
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
          {!draft ? <Text tone="muted">{t('cycleLaunchedHint')}</Text> : null}
          <Select label={t('cycleKind')} value={form.kind} disabled={!draft} options={CYCLE_KINDS.map((k) => ({ value: k, label: t(`cycleKind_${k}` as Key), description: t(`cycleKindHint_${k}` as Key) }))} onChange={(v) => setForm((f) => ({ ...f, kind: v }))} />
          <TextField label={t('name')} placeholder={t('cycleExample')} value={form.name} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required autoFocus />
          {(places.data?.legalEntities.length ?? 0) > 1 ? (
            <Stack gap="xs">
              <Text weight="medium">{t('cycleEntities')}</Text>
              <Text tone="muted" size="sm">{t('cycleEntitiesHint')}</Text>
              {places.data!.legalEntities.map((e) => (
                <Checkbox key={e.ref} label={e.name} checked={form.entities.includes(e.ref)} disabled={!draft} onChange={(on) => toggle(e.ref, on)} />
              ))}
            </Stack>
          ) : null}
          <TextField label={t('currency')} description={!cycle && !proposed && currencies.length > 1 ? t('cycleCurrencyAsk', { currencies: currencies.join(', ') }) : t('cycleCurrencyHint')} value={form.currency} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, currency: v }))} required />
          <TextField label={t('rates')} description={example ? t('ratesHint', { example }) : t('ratesHintPlain')} multiline placeholder={example ?? undefined} value={form.rates} onChange={(v) => setForm((f) => ({ ...f, rates: v }))} />
          <TextField label={t('budgetPercent')} description={t('budgetPercentHint')} type="number" min="0" max="50" step="0.5" suffix="%" value={form.percent} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, percent: v }))} required />
          <TextField label={t('budgetAmount')} description={t('budgetAmountHint')} type="number" min="0" step="1000" value={form.amount} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, amount: v }))} />
          <Select label={t('budgetBasis')} value={form.basis} options={BUDGET_BASES.map((b) => ({ value: b, label: t(`basisBudget_${b}` as Key) }))} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, basis: v }))} />
          <Stack gap="xs">
            <Text weight="medium">{t('whoTakesPart')}</Text>
            <Text tone="muted" size="sm">{t('whoTakesPartHint')}</Text>
            {RELATIONSHIPS.map((r) => (
              <Checkbox key={r} label={t(`relationship_${r}` as Key)} checked={form.relationships.includes(r)} disabled={!draft} onChange={(on) => setForm((f) => ({ ...f, relationships: on ? [...f.relationships, r] : f.relationships.filter((x) => x !== r) }))} />
            ))}
          </Stack>
          {places.data?.teams?.length ? <Select label={t('team')} value={form.team} searchable={places.data.teams.length > 12} disabled={!draft} options={[{ value: ALL, label: t('everyTeam') }, ...places.data.teams.map((x) => ({ value: x.ref, label: x.name }))]} onChange={(v) => setForm((f) => ({ ...f, team: v }))} /> : null}
          {places.data?.locations.length ? <Select label={t('location')} value={form.location} disabled={!draft} options={[{ value: ALL, label: t('everyLocation') }, ...places.data.locations.map((x) => ({ value: x.ref, label: x.name }))]} onChange={(v) => setForm((f) => ({ ...f, location: v }))} /> : null}
          <TextField label={t('startedBy')} description={t('startedByHint')} type="date" value={form.startedBy} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, startedBy: v }))} />
          <TextField label={t('unchangedSince')} description={t('unchangedSinceHint')} type="date" value={form.unchangedSince} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, unchangedSince: v }))} />
          <TextField label={t('effectiveFrom')} description={t('effectiveHint')} type="date" value={form.effective} onChange={(v) => setForm((f) => ({ ...f, effective: v }))} required />
          <Switch label={t('signOff')} description={t('signOffHint')} checked={form.signOff} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, signOff: v }))} />
          <PeopleField label={t('cycleManagers')} description={t('cycleManagersHint')} value={form.managers} disabled={!draft} onChange={(v) => setForm((f) => ({ ...f, managers: v }))} />
          <PeopleField label={t('cycleViewers')} description={t('cycleViewersHint')} value={form.viewers} onChange={(v) => setForm((f) => ({ ...f, viewers: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}
