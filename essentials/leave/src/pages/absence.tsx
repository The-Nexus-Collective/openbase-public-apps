import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, FileField, FileLink, Page, Properties, Property, Section, Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, formatNumber, periodText, typeName, useAccess, useT } from '../i18n'
import { RequestDialog, type Account } from './mine'

type Step = 'approve' | 'reject' | 'withdraw' | 'cancel' | 'askCancel' | 'approveCancel' | 'keepAbsence'

/** The sick note of a sick period (L10): the person sends it here; only they and HR (leave, health) read it. */
function SickNote({ absence, own }: { absence: string; own: boolean }) {
  const { t, locale } = useT()
  const { items } = useCollection(app, 'certificates', { where: { absence }, limit: 1 })
  const send = useAction(app, 'sendCertificate')
  const c = items[0]
  if (!c || c.state === 'none') return null
  return (
    <Section title={t('sickNote')} description={t('sickNoteHint')}>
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
  const askCancel = useAction(app, 'askCancellation')
  const decideCancel = useAction(app, 'decideCancellation')
  const setEnd = useAction(app, 'endAbsence')
  const [step, setStep] = useState<Step | null>(null)
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  const [ending, setEnding] = useState(false)
  const [lastDay, setLastDay] = useState('')
  const a = items[0]
  const account = useReadAction<Account>(app, 'account', editing && a ? { person: a.person, employment: a.employment } : null, { collections: [] })
  if (!a) return <Page title={t('absence')} icon="calendar">{loading ? null : <EmptyState icon="lock" title={t('absenceGone')} description={t('absenceGoneHint')} />}</Page>
  const own = a.person === me
  const lead = hr || reports.includes(a.person)
  // A request Approvals holds is decided there; in Leave only HR steps in (decideAbsence).
  const inApprovals = Boolean(a.state === 'requested' ? a.approval : a.cancelAsked && a.cancelApproval)
  const decides = lead && !own && (!inApprovals || hr)
  const label = a.healthType || a.type || a.shownAs || null
  const unit = t(a.unit === 'hours' ? 'unit_hours' : 'unit_days')
  async function run() {
    if (!step) return
    const input = { absence: a!.id, note }
    const ok = await attempt(t, () =>
      step === 'withdraw'
        ? withdraw.run(input)
        : step === 'cancel'
          ? cancel.run(input)
          : step === 'askCancel'
            ? askCancel.run(input)
            : step === 'approveCancel' || step === 'keepAbsence'
              ? decideCancel.run({ ...input, decision: step === 'approveCancel' ? 'approve' : 'reject' })
              : decide.run({ ...input, decision: step }),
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
        {a.openEnd ? <Property label={t('openEnd')} value={t('openEndHint')} /> : null}
        {a.cancelAsked ? <Property label={t('cancellation')} value={t('cancelAsked')} /> : null}
        {a.companyLeave ? <Property label={t('type_company-leave')} value={t(a.splitFrom ? 'splitByCompanyLeave' : 'gaveWayToCompanyLeave')} /> : null}
      </Properties>
      {inApprovals && lead && !own ? <Banner tone="info" title={t(hr ? 'inApprovalsHr' : 'inApprovals')} /> : null}
      {a.type === 'sick' && a.state === 'approved' ? <SickNote absence={a.id} own={own} /> : null}
      <Stack direction="horizontal" gap="sm" wrap>
        {a.state === 'requested' && decides && (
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
        {a.state === 'requested' && (own || hr || a.bookedBy === me) && (
          <Button variant="secondary" icon="edit" onPress={() => setEditing(true)}>
            {t('edit')}
          </Button>
        )}
        {a.openEnd && (a.state === 'approved' || a.state === 'requested') && (own || lead) && (
          <Button variant="secondary" onPress={() => setEnding(true)}>
            {t('setLastDay')}
          </Button>
        )}
        {a.state === 'approved' && own && !hr && !a.cancelAsked && (
          <Button variant="secondary" onPress={() => setStep('askCancel')}>
            {t('askCancel')}
          </Button>
        )}
        {a.state === 'approved' && a.cancelAsked && decides && (
          <>
            <Button variant="danger" onPress={() => setStep('approveCancel')}>
              {t('approveCancel')}
            </Button>
            <Button variant="secondary" onPress={() => setStep('keepAbsence')}>
              {t('keepAbsence')}
            </Button>
          </>
        )}
        {a.state === 'approved' && lead && (!own || hr) && (
          <Button variant="danger" onPress={() => setStep('cancel')}>
            {t('cancelApproved')}
          </Button>
        )}
      </Stack>
      {editing && account.data && (
        <RequestDialog
          open
          account={account.data}
          {...(own ? {} : { person: a.person })}
          editing={{ id: a.id, type: a.healthType || a.type, startDate: a.startDate, endDate: a.endDate, half: a.half, comment: a.comment, planned: a.planned, child: a.child, openEnd: a.openEnd }}
          onClose={() => setEditing(false)}
        />
      )}
      <Dialog
        open={ending}
        title={t('setLastDay')}
        onClose={() => setEnding(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setEnding(false)}>
              {t('close')}
            </Button>
            <Button
              variant="primary"
              loading={setEnd.loading}
              disabled={!lastDay}
              onPress={() => void attempt(t, () => setEnd.run({ absence: a.id, endDate: lastDay })).then((ok) => ok && setEnding(false))}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        <TextField label={t('lastDay')} type="date" value={lastDay} min={a.startDate} onChange={setLastDay} />
      </Dialog>
      <Dialog
        open={step !== null}
        title={step ? t(step === 'cancel' ? 'cancelApproved' : step) : ''}
        {...(step ? { description: t(`stepHint_${step}`) } : {})}
        onClose={() => setStep(null)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setStep(null)}>
              {t('close')}
            </Button>
            <Button variant={step === 'approve' || step === 'keepAbsence' ? 'primary' : 'danger'} loading={decide.loading || withdraw.loading || cancel.loading || askCancel.loading || decideCancel.loading} onPress={() => void run()}>
              {step ? t(step === 'cancel' ? 'cancelApproved' : step) : ''}
            </Button>
          </>
        }
      >
        <TextField label={t('note')} description={t('noteHint')} value={note} multiline onChange={setNote} />
      </Dialog>
    </Page>
  )
}
