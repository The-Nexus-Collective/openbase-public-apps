import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, FileLink, Form, List, ListItem, Section, Select, Skeleton, Stack, Stat, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { bandPosition, yearlyOf, COMPONENT_KINDS, type PayForManagers, MAX_PAYMENTS, MAX_PERCENT, MIN_PAYMENTS, MIN_PERCENT, PAY_INTERVALS, PAY_REASONS, RECURRENCES, type ComponentKind, type PayInterval, type PayReason, type Recurrence } from '../../shared/pay'
import { attempt, formatDate, formatMoney, formatPercent, formatShare, usePersonDay, type Rec } from '../hr'
import { useT, type T } from '../i18n'

type Money = { amount: string; currency: string }
type Entry = Rec<'payEntries'> & { yearly: Money | null; changePercent: number | null }
type Component = Rec<'payComponents'>
type EmploymentPay = {
  id: string
  startDate: string
  exitDate: string | null
  jobTitle: string | null
  canEdit: boolean
  managersSee: PayForManagers
  currency: string
  current: (Rec<'payEntries'> & { yearly: Money | null }) | null
  entries: Entry[]
  recurring: Component[]
  oneTime: Component[]
  recurringYearly: Money | null
  /** For HR who change pay, the band Compensation shares for the job and place, and the hours to compare at full time. */
  band?: { min: Money; max: Money } | null
  weeklyHours?: number | null
  fullTimeHours?: number | null
}
type Payslip = { id: string; title: string; date: string; file: Parameters<typeof FileLink>[0]['file'] }
type PersonPayData = { self: boolean; employments: EmploymentPay[]; payslips?: Payslip[] }

const PAY_COLLECTIONS = ['payEntries', 'payComponents', 'employments', 'workingTimes', 'locations', 'legalEntities', 'personnelDocuments'] as const

function span(from: string, to: string | null | undefined, locale: string, t: T): string {
  return to ? `${formatDate(from, locale)} – ${formatDate(to, locale)}` : t('fromDate', { date: formatDate(from, locale) })
}

export function perInterval(m: Money, interval: PayInterval, locale: string, t: T): string {
  return t(`pay_per_${interval}`, { amount: formatMoney(m, locale) })
}

/** `onDocuments` opens the person's file, where all payslips are. */
export function PersonPay({ employee, onDocuments }: { employee: string; onDocuments?: () => void }) {
  const personToday = usePersonDay(employee)
  const { t, locale } = useT()
  const { data, loading } = useReadAction<PersonPayData>(app, 'personPay', { employee }, { collections: PAY_COLLECTIONS })
  const [chosen, setChosen] = useState('')
  const [dialog, setDialog] = useState<null | { kind: 'base' } | { kind: 'component'; once: boolean; component: Component | null }>(null)
  const removeEntry = useAction(app, 'removePay')
  const removeComponent = useAction(app, 'removePayComponent')
  if (loading && !data) return <Skeleton lines={6} />
  if (!data?.employments.length) return <EmptyState icon="briefcase" title={t('noEmployment')} />
  const employment = data.employments.find((e) => e.id === chosen) ?? data.employments[0]!
  const today = personToday
  const componentItem = (c: Component) => (
    <ListItem
      key={c.id}
      icon={c.recurrence === 'once' ? 'gift' : 'refresh'}
      title={[c.name || t(`pay_kind_${c.kind}`), c.recurrence === 'once' ? formatMoney(c.amount, locale) : t(`pay_every_${c.recurrence}`, { amount: formatMoney(c.amount, locale) })].join(' · ')}
      subtitle={[typeof c.percent === 'number' ? t('pay_percentOf', { percent: formatShare(c.percent, locale) }) : null, c.name ? t(`pay_kind_${c.kind}`) : null, c.recurrence === 'once' ? t('pay_paidOn', { date: formatDate(c.validFrom, locale) }) : span(c.validFrom, c.validTo, locale, t)].filter(Boolean).join(' · ')}
      preview={c.note ?? undefined}
      menu={
        employment.canEdit
          ? [
              { id: 'edit', label: t('edit'), icon: 'edit' },
              { id: 'remove', label: t('pay_remove'), icon: 'trash', tone: 'danger' },
            ]
          : undefined
      }
      onMenuSelect={(id) => (id === 'edit' ? setDialog({ kind: 'component', once: c.recurrence === 'once', component: c }) : void attempt(() => removeComponent.run({ component: c.id })))}
    />
  )
  return (
    <Stack gap="lg">
      <Text tone="muted">{data.self && !employment.canEdit ? t(`pay_ownHint_${employment.managersSee}`) : t(`pay_hrHint_${employment.managersSee}`)}</Text>
      {data.employments.length > 1 ? (
        <Select
          label={t('employment')}
          value={employment.id}
          options={data.employments.map((e) => ({ value: e.id, label: [e.jobTitle, span(e.startDate, e.exitDate, locale, t)].filter(Boolean).join(' · ') }))}
          onChange={setChosen}
        />
      ) : null}
      <Section
        title={t('pay_base')}
        description={t('pay_baseHint')}
        actions={employment.canEdit ? <Button icon="edit" onPress={() => setDialog({ kind: 'base' })}>{t('pay_change')}</Button> : undefined}
      >
        {employment.current ? (
          <Stack direction="horizontal" gap="lg" wrap>
            <Stat label={t(`pay_interval_${employment.current.interval}`)} value={formatMoney(employment.current.amount, locale)} hint={employment.current.interval === 'month' ? t('pay_salaries', { n: employment.current.paymentsPerYear ?? MIN_PAYMENTS }) : undefined} />
            {employment.current.yearly ? <Stat label={t('pay_yearly')} value={formatMoney(employment.current.yearly, locale)} /> : null}
            {employment.recurringYearly ? <Stat label={t('pay_recurringYearly')} value={formatMoney(employment.recurringYearly, locale)} /> : null}
          </Stack>
        ) : null}
        {employment.entries.length ? (
          <List>
            {employment.entries.map((x) => (
              <ListItem
                key={x.id}
                icon={x.validFrom > today ? 'clock' : 'history'}
                title={[span(x.validFrom, x.validTo, locale, t), perInterval(x.amount, x.interval, locale, t)].join(' · ')}
                subtitle={[
                  x.reason ? t(`pay_reason_${x.reason}`) : null,
                  x.changePercent !== null ? t('pay_vsBefore', { p: formatPercent(x.changePercent, locale) }) : null,
                  x.interval === 'month' ? t('pay_salaries', { n: x.paymentsPerYear ?? MIN_PAYMENTS }) : null,
                  x.yearly ? t('pay_yearlyValue', { amount: formatMoney(x.yearly, locale) }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                preview={x.note ?? undefined}
                meta={x.validFrom > today ? t('planned') : undefined}
                menu={employment.canEdit && x.validFrom > today ? [{ id: 'remove', label: t('cancelChange'), icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={() => void attempt(() => removeEntry.run({ entry: x.id }))}
              />
            ))}
          </List>
        ) : (
          <Banner tone="info" title={t('pay_none')}>
            {employment.canEdit ? t('pay_noneHint') : t('pay_noneAsk')}
          </Banner>
        )}
      </Section>
      <Section
        title={t('pay_recurring')}
        description={t('pay_recurringHint')}
        actions={employment.canEdit ? <Button icon="add" onPress={() => setDialog({ kind: 'component', once: false, component: null })}>{t('pay_addComponent')}</Button> : undefined}
      >
        {employment.recurring.length ? <List>{employment.recurring.map(componentItem)}</List> : <Text tone="muted">{t('pay_noRecurring')}</Text>}
      </Section>
      <Section
        title={t('pay_oneTime')}
        description={t('pay_oneTimeHint')}
        actions={employment.canEdit ? <Button icon="add" onPress={() => setDialog({ kind: 'component', once: true, component: null })}>{t('pay_addPayment')}</Button> : undefined}
      >
        {employment.oneTime.length ? <List>{employment.oneTime.map(componentItem)}</List> : <Text tone="muted">{t('pay_noOneTime')}</Text>}
      </Section>
      {data.payslips?.length ? (
        <Section title={t('pay_payslips')} description={t('pay_payslipsHint')} actions={onDocuments ? <Button icon="folder" onPress={onDocuments}>{t('pay_allDocuments')}</Button> : undefined}>
          <Stack gap="sm">
            {data.payslips.map((p) => (
              <Stack key={p.id} gap="xs">
                <Text weight="medium">{[p.title, formatDate(p.date, locale)].join(' · ')}</Text>
                <FileLink file={p.file} />
              </Stack>
            ))}
          </Stack>
        </Section>
      ) : null}
      {employment.canEdit ? (
        <>
          <BasePayDialog open={dialog?.kind === 'base'} today={today} employment={employment} onClose={() => setDialog(null)} />
          <ComponentDialog
            open={dialog?.kind === 'component'}
            once={dialog?.kind === 'component' ? dialog.once : false}
            component={dialog?.kind === 'component' ? dialog.component : null}
            employment={employment}
            today={today}
            onClose={() => setDialog(null)}
          />
        </>
      ) : null}
    </Stack>
  )
}

/** A base pay change that goes along with an org change (assign): off until HR switches it on. */
export type PayDraft = { on: boolean; amount: string; currency: string; interval: PayInterval; payments: string; reason: string }

/** The pay of one employment when the viewer may change it, else null: only then may pay go along with an org change. */
export function useEditablePay(employee: string, employment: string, open: boolean): EmploymentPay | null {
  const { data } = useReadAction<PersonPayData>(app, 'personPay', open && employee ? { employee } : null, { collections: PAY_COLLECTIONS })
  return data?.employments.find((e) => e.id === employment && e.canEdit) ?? null
}

export function payDraftOf(pay: EmploymentPay | null): PayDraft {
  const now = pay?.current
  return { on: false, amount: '', currency: now?.amount.currency ?? pay?.currency ?? 'EUR', interval: now?.interval ?? 'month', payments: String(now?.paymentsPerYear ?? MIN_PAYMENTS), reason: 'raise' }
}

/** What assign takes for a pay change switched on; nothing while it is off or the amount is not one. */
export function payInputOf(draft: PayDraft) {
  const value = draft.on ? amountOf(draft.amount) : null
  if (!value) return {}
  return {
    payAmount: { amount: value, currency: draft.currency.trim().toUpperCase() },
    payInterval: draft.interval,
    ...(draft.interval === 'month' ? { payPaymentsPerYear: Number(draft.payments) } : {}),
    ...(draft.reason ? { payReason: draft.reason as PayReason } : {}),
  }
}

export const payDraftReady = (draft: PayDraft) => !draft.on || (Boolean(amountOf(draft.amount)) && /^[A-Za-z]{3}$/.test(draft.currency.trim()))

/** The base pay part of an org change: from the same date, never with a temporary change. */
export function PayChangeFields({ draft, temporary, onChange }: { draft: PayDraft; temporary: boolean; onChange: (draft: PayDraft) => void }) {
  const { t } = useT()
  const set = (patch: Partial<PayDraft>) => onChange({ ...draft, ...patch })
  return (
    <Stack gap="md">
      <Switch label={t('pay_alongWithChange')} description={temporary ? t('pay_notTemporary') : t('pay_alongHint')} checked={draft.on && !temporary} disabled={temporary} onChange={(on) => set({ on })} />
      {draft.on && !temporary ? (
        <>
          <Select label={t('pay_kindOfPay')} value={draft.interval} options={PAY_INTERVALS.map((i) => ({ value: i, label: t(`pay_interval_${i}`) }))} onChange={(v) => set({ interval: v as PayInterval })} />
          <TextField label={t('pay_amount')} description={t('pay_amountHint')} value={draft.amount} onChange={(amount) => set({ amount })} required error={draft.amount && !amountOf(draft.amount) ? t('pay_amountInvalid') : undefined} />
          <TextField label={t('currency')} value={draft.currency} onChange={(currency) => set({ currency })} required />
          {draft.interval === 'month' ? (
            <TextField label={t('pay_paymentsPerYear')} description={t('pay_paymentsHint')} type="number" min={String(MIN_PAYMENTS)} max={String(MAX_PAYMENTS)} step="1" value={draft.payments} onChange={(payments) => set({ payments })} />
          ) : null}
          <Select label={t('pay_reason')} value={draft.reason} placeholder={t('none')} options={PAY_REASONS.map((r) => ({ value: r, label: t(`pay_reason_${r}`) }))} onChange={(reason) => set({ reason })} />
        </>
      ) : null}
    </Stack>
  )
}

/** "4.250,50" or "4250.5" as the amount the actions take, "4250.50"; null when it is no positive amount. */
function amountOf(text: string): string | null {
  const clean = text.trim().replace(/\s/g, '')
  const normal = clean.includes(',') && !clean.includes('.') ? clean.replace(',', '.') : clean.replace(/,/g, '')
  const n = Number(normal)
  return normal && Number.isFinite(n) && n > 0 ? n.toFixed(2) : null
}

/** A base pay as a year at full time, as Compensation compares it: an hourly wage times the full-time week and 52; else the year scaled by the FTE. */
function fullTimeOf(pay: { amount: Money; interval: PayInterval; paymentsPerYear?: number | null }, weekly: number | null | undefined, full: number | null | undefined): Money | null {
  if (pay.interval === 'hour') return yearlyOf(pay, full ?? weekly)
  const year = yearlyOf(pay)
  if (!year) return null
  const factor = weekly && full && weekly > 0 ? full / weekly : 1
  return { amount: (Number(year.amount) * factor).toFixed(2), currency: year.currency }
}

function BasePayDialog({ open, today, employment, onClose }: { open: boolean; today: string; employment: EmploymentPay; onClose: () => void }) {
  const { t, locale } = useT()
  const setPay = useAction(app, 'setPay')
  const [validFrom, setValidFrom] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('')
  const [interval, setInterval] = useState<PayInterval>('month')
  const [payments, setPayments] = useState(String(MIN_PAYMENTS))
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    if (!open) return
    const now = employment.current
    setValidFrom(today)
    setAmount('')
    setCurrency(now?.amount.currency ?? employment.currency)
    setInterval(now?.interval ?? 'month')
    setPayments(String(now?.paymentsPerYear ?? MIN_PAYMENTS))
    setReason(employment.entries.length ? 'raise' : 'hire')
    setNote('')
  }, [open])
  const value = amountOf(amount)
  // How the new pay moves the person in the band Compensation shares, at full time as Compensation compares it.
  const band = employment.band ?? null
  const now = employment.current ? fullTimeOf(employment.current, employment.weeklyHours, employment.fullTimeHours) : null
  const next = value ? fullTimeOf({ amount: { amount: value, currency: currency.trim().toUpperCase() }, interval, paymentsPerYear: Number(payments) }, employment.weeklyHours, employment.fullTimeHours) : null
  const from = band && now ? bandPosition(now, band) : null
  const to = band && next ? bandPosition(next, band) : null
  async function submit() {
    if (!value) return
    const ok = await attempt(() =>
      setPay.run({
        employment: employment.id,
        validFrom,
        amount: { amount: value, currency: currency.trim().toUpperCase() },
        interval,
        ...(interval === 'month' ? { paymentsPerYear: Number(payments) } : {}),
        ...(reason ? { reason: reason as PayReason } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('pay_change')}
      description={t('pay_changeHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!validFrom || !value || !/^[A-Za-z]{3}$/.test(currency.trim())} loading={setPay.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('validFrom')} type="date" value={validFrom} onChange={setValidFrom} required />
          <Select label={t('pay_kindOfPay')} value={interval} options={PAY_INTERVALS.map((i) => ({ value: i, label: t(`pay_interval_${i}`) }))} onChange={(v) => setInterval(v as PayInterval)} />
          <TextField label={t('pay_amount')} description={t('pay_amountHint')} value={amount} onChange={setAmount} required error={amount && !value ? t('pay_amountInvalid') : undefined} />
          <TextField label={t('currency')} value={currency} onChange={setCurrency} required />
          {band ? <Text tone="muted" size="sm">{to === null ? t('pay_band', { min: formatMoney(band.min, locale), max: formatMoney(band.max, locale) }) : from === null ? t('pay_bandNew', { min: formatMoney(band.min, locale), max: formatMoney(band.max, locale), to: formatShare(to, locale) }) : t('pay_bandMove', { min: formatMoney(band.min, locale), max: formatMoney(band.max, locale), from: formatShare(from, locale), to: formatShare(to, locale) })}</Text> : null}
          {interval === 'month' ? (
            <TextField label={t('pay_paymentsPerYear')} description={t('pay_paymentsHint')} type="number" min={String(MIN_PAYMENTS)} max={String(MAX_PAYMENTS)} step="1" value={payments} onChange={setPayments} />
          ) : null}
          <Select label={t('pay_reason')} value={reason} placeholder={t('none')} options={PAY_REASONS.map((r) => ({ value: r, label: t(`pay_reason_${r}`) }))} onChange={setReason} />
          <TextField label={t('pay_note')} multiline value={note} onChange={setNote} />
        </Stack>
      </Form>
    </Dialog>
  )
}

const ONCE_KINDS: readonly ComponentKind[] = ['bonus', 'commission', 'special-payment', 'other']
const RECURRING_KINDS: readonly ComponentKind[] = ['allowance', 'benefit', 'company-car', 'bonus', 'commission', 'target-bonus', 'other']

/** A percent as typed, with a comma or a point, or null when it is not one HR Core takes. */
function typedPercent(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() && Number.isFinite(n) && n >= MIN_PERCENT && n <= MAX_PERCENT && Math.round(n * 100) === n * 100 ? n : null
}

function ComponentDialog({ open, once, component, employment, today, onClose }: { open: boolean; once: boolean; component: Component | null; employment: EmploymentPay; today: string; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'savePayComponent')
  const [kind, setKind] = useState<ComponentKind>(once ? 'bonus' : 'allowance')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [byPercent, setByPercent] = useState(false)
  const [percent, setPercent] = useState('')
  const [currency, setCurrency] = useState('')
  const [recurrence, setRecurrence] = useState<Recurrence>(once ? 'once' : 'monthly')
  const [validFrom, setValidFrom] = useState('')
  const [validTo, setValidTo] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    if (!open) return
    setKind(component?.kind ?? (once ? 'bonus' : 'allowance'))
    setName(component?.name ?? '')
    setAmount(component ? component.amount.amount : '')
    setByPercent(typeof component?.percent === 'number')
    setPercent(typeof component?.percent === 'number' ? String(component.percent) : '')
    setCurrency(component?.amount.currency ?? employment.current?.amount.currency ?? employment.currency)
    setRecurrence(component?.recurrence ?? (once ? 'once' : 'monthly'))
    setValidFrom(component?.validFrom ?? today)
    setValidTo(component?.validTo ?? '')
    setNote(component?.note ?? '')
  }, [open])
  const value = amountOf(amount)
  const share = typedPercent(percent)
  const isOnce = recurrence === 'once'
  const ready = byPercent ? share !== null : Boolean(value)
  async function submit() {
    if (!ready) return
    const ok = await attempt(() =>
      save.run({
        ...(component ? { component: component.id } : { employment: employment.id }),
        kind,
        name: name.trim() || null,
        ...(byPercent ? { percent: share } : { amount: { amount: value!, currency: currency.trim().toUpperCase() }, ...(typeof component?.percent === 'number' ? { percent: null } : {}) }),
        recurrence,
        validFrom,
        ...(isOnce ? {} : { validTo: validTo || null }),
        note: note.trim() || null,
      }),
    )
    if (ok) onClose()
  }
  const kinds = isOnce ? ONCE_KINDS : RECURRING_KINDS
  return (
    <Dialog
      open={open}
      title={component ? t(isOnce ? 'pay_editPayment' : 'pay_editComponent') : t(isOnce ? 'pay_addPayment' : 'pay_addComponent')}
      description={isOnce ? t('pay_oneTimeHint') : t('pay_recurringHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!validFrom || !ready || (!byPercent && !/^[A-Za-z]{3}$/.test(currency.trim())) || (!isOnce && Boolean(validTo) && validTo < validFrom)} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('kind')} value={kind} options={kinds.map((k) => ({ value: k, label: t(`pay_kind_${k}`) }))} onChange={(v) => setKind(v as ComponentKind)} />
          <TextField label={t('name')} description={t('pay_nameHint')} value={name} onChange={setName} />
          <Select label={t('pay_howMuch')} value={byPercent ? 'percent' : 'amount'} options={[{ value: 'amount', label: t('pay_byAmount') }, { value: 'percent', label: t('pay_byPercent') }]} onChange={(v) => setByPercent(v === 'percent')} />
          {byPercent ? (
            <TextField label={t('pay_percent')} description={t('pay_percentHint')} value={percent} onChange={setPercent} required error={percent && share === null ? t('pay_percentInvalid') : undefined} />
          ) : (
            <>
              <TextField label={t('pay_amount')} description={kind === 'benefit' || kind === 'company-car' ? t('pay_taxableHint') : t('pay_amountHint')} value={amount} onChange={setAmount} required error={amount && !value ? t('pay_amountInvalid') : undefined} />
              <TextField label={t('currency')} value={currency} onChange={setCurrency} required />
            </>
          )}
          {!isOnce ? (
            <Select label={t('pay_paid')} value={recurrence} options={RECURRENCES.filter((r) => r !== 'once').map((r) => ({ value: r, label: t(`pay_recurrence_${r}`) }))} onChange={(v) => setRecurrence(v as Recurrence)} />
          ) : null}
          <TextField label={isOnce ? t('pay_paidOnLabel') : t('validFrom')} type="date" value={validFrom} onChange={setValidFrom} required />
          {!isOnce ? <TextField label={t('pay_until')} description={t('pay_untilHint')} type="date" value={validTo} onChange={setValidTo} /> : null}
          <TextField label={t('pay_note')} multiline value={note} onChange={setNote} />
        </Stack>
      </Form>
    </Dialog>
  )
}

