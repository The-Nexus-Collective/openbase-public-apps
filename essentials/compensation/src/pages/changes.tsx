import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Page, Section, Select, Skeleton, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import type { Money } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Change = {
  id: string
  name: string
  jobTitle: string | null
  state: string
  requestedBy: string | null
  base: Money | null
  interval: string | null
  fullTime: Money | null
  position: number | null
  newBase: Money | null
  raisePercent: number | null
  newJobName: string | null
  targetBonus: Money | null
  newTargetBonus: Money | null
  oneTime: Money | null
  effectiveDate: string
  note: string | null
  problem: string | null
  mayWithdraw: boolean
  mayWrite: boolean
}
type Candidates = { today: string; jobs: { ref: string; name: string }[]; people: { employment: string; name: string; jobTitle: string | null; job: string | null; payVisible: boolean; currency: string | null }[] }

const STATE_TONES = { inApproval: 'warning', toCheck: 'warning', approved: 'info', rejected: 'danger', withdrawn: 'neutral', written: 'success' } as const
const NONE = 'none'

/** Pay changes outside a review cycle (C8): asked by HR or a manager, approved in the Approvals app, written to HR Core by HR. */
export function ChangesPage() {
  const { t, money, percent } = useT()
  const list = useReadAction<{ hr: boolean; changes: Change[] }>(app, 'changeList', {}, { collections: ['changes'] })
  const [asking, setAsking] = useState(false)
  const [open, setOpen] = useState<Change | null>(null)
  const rows = list.data?.changes ?? []
  const state = (s: string) => t(`changeState_${s}` as Key)
  const what = (c: Change) =>
    [c.newBase ? `${money(c.newBase)} ${t(`per_${c.interval ?? 'month'}` as Key)} (${percent(c.raisePercent)})` : null, c.newJobName ? t('promotionTo') + ' ' + c.newJobName : null, c.newTargetBonus ? t('targetBonusShort', { amount: money(c.newTargetBonus) }) : null, c.oneTime ? t('oneTimeShort', { amount: money(c.oneTime) }) : null]
      .filter(Boolean)
      .join(' · ')
  return (
    <Page title={t('changes')} width="wide">
      <Section title={t('changesTitle')} description={t('changesHint')} actions={<Stack direction="horizontal" gap="sm" align="center"><Help terms={['change']} /><Button icon="add" onPress={() => setAsking(true)}>{t('askChange')}</Button></Stack>}>
        {list.loading && !list.data ? (
          <Skeleton lines={5} />
        ) : rows.length ? (
          <Table
            columns={[
              { key: 'name', label: t('person') },
              { key: 'what', label: t('changeWhat') },
              { key: 'from', label: t('effectiveFrom'), type: 'date', width: 'sm' },
              { key: 'state', label: t('state'), type: 'badge', tones: Object.fromEntries(Object.entries(STATE_TONES).map(([k, tone]) => [state(k), tone])) },
              { key: 'by', label: t('askedBy'), type: 'person' },
            ]}
            rows={rows.map((c) => ({ id: c.id, name: c.name, what: what(c), from: c.effectiveDate, state: state(c.state), by: c.requestedBy ?? '' }))}
            onRowPress={(id) => setOpen(rows.find((c) => c.id === id) ?? null)}
          />
        ) : (
          <EmptyState icon="edit" title={t('noChangesTitle')} description={t('noChangesHint')} />
        )}
      </Section>
      <AskDialog open={asking} onClose={() => setAsking(false)} />
      <ChangeDialog change={open} what={open ? what(open) : ''} onClose={() => setOpen(null)} />
    </Page>
  )
}

function ChangeDialog({ change, what, onClose }: { change: Change | null; what: string; onClose: () => void }) {
  const { t, money, percent, date } = useT()
  const withdraw = useAction(app, 'withdrawChange')
  const write = useAction(app, 'writeChange')
  if (!change) return null
  const run = async (a: typeof withdraw, ok?: () => void) => {
    if (await attempt(t, () => a.run({ change: change.id }))) (ok ?? onClose)()
  }
  return (
    <Dialog
      open
      size="md"
      title={change.name}
      description={t(`changeState_${change.state}` as Key)}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          {change.mayWithdraw ? <Button variant="danger" loading={withdraw.loading} onPress={() => void run(withdraw)}>{t('withdraw')}</Button> : null}
          {change.mayWrite ? <Button variant="primary" icon="upload" loading={write.loading} onPress={() => void run(write)}>{t('writeBack')}</Button> : null}
          <Button variant="secondary" onPress={onClose}>{t('close')}</Button>
        </Stack>
      }
    >
      <Stack gap="sm">
        {change.problem ? <Banner tone="warning" title={t(`problem_${change.problem}` as Key)}>{t('problemsHint')}</Banner> : null}
        <Text>{what}</Text>
        <Text tone="muted">{t('changeToday', { pay: `${money(change.base)} ${t(`per_${change.interval ?? 'month'}` as Key)}`, fullTime: money(change.fullTime), position: percent(change.position) })}</Text>
        <Text tone="muted">{t('effectiveOn', { date: date(change.effectiveDate) })}</Text>
        {change.note ? <Text>{change.note}</Text> : null}
      </Stack>
    </Dialog>
  )
}

function AskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  const data = useReadAction<Candidates>(app, 'changeCandidates', open ? {} : null, { collections: [] })
  const ask = useAction(app, 'requestChange')
  const empty = { employment: '', newBase: '', newJob: NONE, target: '', oneTime: '', effectiveDate: '', note: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (open) setForm({ ...empty, effectiveDate: data.data?.today ?? '' })
    // Filled when the dialog opens.
  }, [open, data.data?.today])
  const people = data.data?.people ?? []
  const chosen = people.find((p) => p.employment === form.employment)
  const num = (v: string) => v.trim().replace(',', '.')
  const m = (v: string) => (v.trim() && chosen?.currency ? { amount: num(v), currency: chosen.currency } : null)
  const ready = Boolean(chosen?.payVisible && form.effectiveDate && (form.newBase.trim() || form.newJob !== NONE || form.target.trim() || form.oneTime.trim()))
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attempt(t, () =>
      ask.run({
        employment: form.employment,
        newBase: m(form.newBase),
        newJob: form.newJob === NONE ? null : form.newJob,
        newTargetBonus: m(form.target),
        oneTime: m(form.oneTime),
        effectiveDate: form.effectiveDate,
        note: form.note.trim() || null,
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      size="md"
      title={t('askChange')}
      description={t('askChangeHint')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button variant="secondary" onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready} loading={ask.loading} onPress={() => void submit()}>{t('askChangeSend')}</Button>
        </Stack>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('person')} value={form.employment} searchable placeholder={t('choosePerson')} options={people.map((p) => ({ value: p.employment, label: p.name, description: [p.jobTitle, p.payVisible ? null : t('noPayVisible')].filter(Boolean).join(' · ') }))} onChange={set('employment')} />
          {chosen && !chosen.payVisible ? <Banner tone="info" title={t('noPayTitle')}>{t('noPayChangeHint')}</Banner> : null}
          <TextField label={t('newBase')} description={t('newBaseHint')} type="number" min="0" step="10" prefix={chosen?.currency ?? undefined} value={form.newBase} onChange={set('newBase')} />
          <Select label={t('promotionTo')} value={form.newJob} options={[{ value: NONE, label: t('noPromotion') }, ...(data.data?.jobs ?? []).filter((j) => j.ref !== chosen?.job).map((j) => ({ value: j.ref, label: j.name }))]} onChange={set('newJob')} />
          <TextField label={t('newTargetBonus')} type="number" min="0" step="100" prefix={chosen?.currency ?? undefined} value={form.target} onChange={set('target')} />
          <TextField label={t('oneTime')} type="number" min="0" step="100" prefix={chosen?.currency ?? undefined} value={form.oneTime} onChange={set('oneTime')} />
          <TextField label={t('effectiveFrom')} type="date" value={form.effectiveDate} onChange={set('effectiveDate')} required />
          <TextField label={t('changeWhy')} multiline value={form.note} onChange={set('note')} />
        </Stack>
      </Form>
    </Dialog>
  )
}
