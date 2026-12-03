import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, FileField, FileLink, Page, Properties, Property, Section, Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, formatNumber, periodText, typeName, useAccess, useT } from '../i18n'

type Step = 'approve' | 'reject' | 'withdraw' | 'cancel'

/** The sick note of a sick period (L10): the person sends it here; only they and HR (leave, health) read it. */
function SickNote({ absence, own }: { absence: string; own: boolean }) {
  const { t, locale } = useT()
  const { items } = useCollection(app, 'certificates', { where: { absence }, limit: 1 })
  const send = useAction(app, 'sendCertificate')
  const c = items[0]
  if (!c || c.state === 'none') return null
  return (
    <Section title={t('sickNote')}>
      <Properties>
        <Property label={t('state')} value={t(`certificate_${c.state}` as Key)} />
        {c.dueFrom ? <Property label={t('dueFrom')} value={formatDate(c.dueFrom, locale)} /> : null}
        {c.sentOn ? <Property label={t('sickNote')} value={t('sickNoteSent', { date: formatDate(c.sentOn, locale) })} /> : null}
      </Properties>
      {c.file ? <FileLink file={c.file} /> : null}
      {own && c.state === 'expected' && (
        <FileField
          label={t('sendSickNote')}
          collection="certificates"
          field="file"
          accept={['application/pdf', 'image/jpeg', 'image/png']}
          value={null}
          onChange={(file) => {
            if (file) void attempt(t, () => send.run({ absence, file }))
          }}
        />
      )}
    </Section>
  )
}

export function AbsencePage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const { hr, me, reports } = useAccess()
  const id = params.id ?? ''
  const { items, loading } = useCollection(app, 'absences', { where: { id }, limit: 1 })
  const types = useCollection(app, 'types', { limit: 200 })
  const decide = useAction(app, 'decideAbsence')
  const withdraw = useAction(app, 'withdrawAbsence')
  const cancel = useAction(app, 'cancelAbsence')
  const [step, setStep] = useState<Step | null>(null)
  const [note, setNote] = useState('')
  const a = items[0]
  if (!a) return <Page title={t('absence')} icon="calendar">{loading ? null : <EmptyState icon="lock" title={t('absence')} />}</Page>
  const own = a.person === me
  const lead = hr || reports.includes(a.person)
  const label = a.healthType || a.type || a.shownAs || null
  const unit = t(a.unit === 'hours' ? 'unit_hours' : 'unit_days')
  async function run() {
    if (!step) return
    const input = { absence: a!.id, note }
    const ok = await attempt(t, () =>
      step === 'withdraw' ? withdraw.run(input) : step === 'cancel' ? cancel.run(input) : decide.run({ ...input, decision: step }),
    )
    if (ok) {
      setStep(null)
      setNote('')
    }
  }
  return (
    <Page title={typeName(t, label, types.items.find((x) => x.key === a.type)?.name)} subtitle={periodText(a, locale)} icon="calendar">
      <Properties>
        <Property label={t('person')} type="person" value={a.person} />
        <Property label={t('state')} value={t(`state_${a.state}` as Key)} />
        <Property label={t('from')} value={formatDate(a.startDate, locale)} />
        <Property label={t('until')} value={formatDate(a.endDate, locale)} />
        {a.half && a.half !== 'none' ? <Property label={t('half')} value={t(`half_${a.half}` as Key)} /> : null}
        {typeof a.amount === 'number' && a.amount > 0 ? <Property label={t('takes')} value={t('amountUnit', { amount: formatNumber(a.amount, locale), unit })} /> : null}
        {a.comment ? <Property label={t('comment')} value={a.comment} /> : null}
        {a.decidedBy ? <Property label={t('decidedBy')} type="person" value={a.decidedBy} /> : null}
        {a.note ? <Property label={t('note')} value={a.note} /> : null}
      </Properties>
      {a.type === 'sick' && a.state === 'approved' ? <SickNote absence={a.id} own={own} /> : null}
      <Stack direction="horizontal" gap="sm">
        {a.state === 'requested' && lead && !own && (
          <>
            <Button variant="primary" onPress={() => setStep('approve')}>
              {t('approve')}
            </Button>
            <Button variant="danger" onPress={() => setStep('reject')}>
              {t('reject')}
            </Button>
          </>
        )}
        {a.state === 'requested' && (own || hr) && (
          <Button variant="secondary" onPress={() => setStep('withdraw')}>
            {t('withdraw')}
          </Button>
        )}
        {a.state === 'approved' && lead && (!own || hr) && (
          <Button variant="danger" onPress={() => setStep('cancel')}>
            {t('cancelApproved')}
          </Button>
        )}
      </Stack>
      <Dialog
        open={step !== null}
        title={step ? t(step === 'cancel' ? 'cancelApproved' : step) : ''}
        onClose={() => setStep(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setStep(null)}>
              {t('close')}
            </Button>
            <Button variant={step === 'approve' ? 'primary' : 'danger'} loading={decide.loading || withdraw.loading || cancel.loading} onPress={() => void run()}>
              {step ? t(step === 'cancel' ? 'cancelApproved' : step) : ''}
            </Button>
          </>
        }
      >
        <TextField label={t('note')} value={note} multiline onChange={setNote} />
      </Dialog>
    </Page>
  )
}
