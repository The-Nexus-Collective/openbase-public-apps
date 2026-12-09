import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, EmptyState, FileField, FileLink, notify, Page, Property, Properties, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Item } from '../../engine'
import { LOCALES } from '../../shared/onboarding'
import type { Key } from '../../shared/strings'
import { attempt, REASONS, useAccess, useT } from '../i18n'
import { legalBasis, legalCountry } from '../legal'
import { STATUS_TONE, type StepView } from '../views'

type Upload = { id: string; item: string; file: FileRef | null; by: string | null; filed: boolean }

/** One item of a step as a field; text and documents are shown, everything else answered (§2.1). */
function ItemField({ item, value, locked, uploads, onChange, onUpload }: { item: Item; value: string | boolean | null | undefined; locked: boolean; uploads: Upload[]; onChange: (v: string | boolean | null) => void; onUpload: (file: FileRef) => void }) {
  const { t, tx } = useT()
  const label = `${tx(item.label)}${item.required ? ' *' : ''}`
  switch (item.type) {
    case 'text':
      return (
        <Stack gap="xs">
          <Text weight="medium">{tx(item.label)}</Text>
          <Text>{tx(item.body)}</Text>
        </Stack>
      )
    case 'document':
      return (
        <Stack gap="xs">
          <Text weight="medium">{tx(item.label)}</Text>
          {uploads.filter((u) => u.item === item.key && u.file).map((u) => <FileLink key={u.id} file={u.file as FileRef} collection="uploads" record={u.id} field="file" />)}
        </Stack>
      )
    case 'checkbox':
    case 'detail':
      return <Checkbox label={item.type === 'detail' ? `${label} · ${t(item.target === 'payroll-data' ? 'detailHintPayroll' : 'detailHint')}` : label} checked={value === true} disabled={locked} onChange={(c) => onChange(c)} />
    case 'date':
      return <TextField label={label} type="date" value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v || null)} />
    case 'url':
      return <TextField label={label} type="url" value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v || null)} />
    case 'choice':
      return <Select label={label} value={typeof value === 'string' ? value : ''} disabled={locked} options={(item.options ?? []).map((o) => ({ value: o.key, label: tx(o.label) }))} onChange={(v) => onChange(v)} />
    case 'upload':
      return (
        <Stack gap="xs">
          {locked && <Text weight="medium">{label}</Text>}
          {uploads.filter((u) => u.item === item.key && u.file).map((u) => <FileLink key={u.id} file={u.file as FileRef} collection="uploads" record={u.id} field="file" />)}
          {!locked && <FileField label={label} collection="uploads" field="file" accept={['application/pdf', 'image/png', 'image/jpeg']} onChange={(f) => f && onUpload(f)} />}
        </Stack>
      )
    default:
      return <TextField label={label} multiline={item.multiline} value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v)} />
  }
}

type PayrollField = { area: string; key: string; kind: string; required: boolean; when?: { field: string; is: string[] }; labels: Record<string, string>; options: (Record<string, string> & { value: string })[] }
export type PayrollState = { state: string; mine: boolean; form: { areas: { area: string; labels: Record<string, string> }[]; fields: PayrollField[] } | null; proposals: { area: string }[]; problem: string | null }
type Values = Record<string, Record<string, string | number | boolean>>

/** One field of Payroll data's form, in the reader's language. */
function PayrollInput({ field, value, onChange }: { field: PayrollField; value: string | number | boolean | undefined; onChange: (v: string | number | boolean | null) => void }) {
  const { tx } = useT()
  const label = `${tx(field.labels)}${field.required ? ' *' : ''}`
  if (field.kind === 'boolean') return <Checkbox label={label} checked={value === true} onChange={(c) => onChange(c)} />
  if (field.kind === 'enum') return <Select label={label} value={typeof value === 'string' ? value : ''} options={field.options.map((o) => ({ value: o.value, label: tx(o) }))} onChange={(v) => onChange(v || null)} />
  if (field.kind === 'number') return <TextField label={label} type="number" value={typeof value === 'number' ? String(value) : ''} onChange={(v) => onChange(v === '' || Number.isNaN(Number(v)) ? null : Number(v))} />
  return <TextField label={label} type={field.kind === 'date' ? 'date' : undefined} value={typeof value === 'string' ? value : ''} onChange={(v) => onChange(v || null)} />
}

/**
 * The new hire's tax, insurance and bank data for HR Payroll data (OPEN-245): they enter it here, also as a guest before
 * the start, and Onboarding hands it in as their proposal. Everyone else sees how far it is. Without Payroll data the
 * step's checkbox stays, with a hint.
 */
function PayrollPanel({ step, payroll }: { step: StepView; payroll: PayrollState }) {
  const { t, tx } = useT()
  const { hr } = useAccess()
  const send = useAction(app, 'handInPayrollData')
  const again = useAction(app, 'refreshPayrollForm')
  const [values, setValues] = useState<Values>({})
  const form = payroll.form
  if (payroll.state === 'unavailable' || !form)
    return (
      <Stack gap="sm">
        <Banner tone="info">{t('payrollUnavailable')}</Banner>
        {hr && step.state === 'open' && <Button variant="secondary" icon="refresh" onPress={() => void attempt(t, () => again.run({ step: step.id }))}>{t('payrollAskAgain')}</Button>}
      </Stack>
    )
  if (payroll.state === 'sent') return <Banner tone="success">{t('payrollSent')}</Banner>
  if (payroll.state === 'sending') return <Banner tone="info">{t('payrollSending')}</Banner>
  if (!payroll.mine) return <Banner tone={payroll.state === 'refused' ? 'warning' : 'info'}>{payroll.state === 'refused' ? t('payrollRefusedOther') : t('payrollWaiting')}</Banner>
  if (step.state !== 'open') return null
  const set = (area: string, key: string, v: string | number | boolean | null) => {
    const { [key]: _old, ...rest } = values[area] ?? {}
    setValues({ ...values, [area]: v === null ? rest : { ...rest, [key]: v } })
  }
  const shown = (f: PayrollField) => !f.when || f.when.is.includes(String(values[f.area]?.[f.when.field] ?? ''))
  return (
    <Stack gap="md">
      <Text>{t('payrollHint')}</Text>
      {payroll.state === 'refused' && <Banner tone="warning" title={t('payrollRefused')}>{payroll.problem ?? ''}</Banner>}
      {form.areas.map((a) => (
        <Stack key={a.area} gap="sm">
          <Text weight="medium">{tx(a.labels)}</Text>
          {form.fields.filter((f) => f.area === a.area && shown(f)).map((f) => (
            <PayrollInput key={f.key} field={f} value={values[a.area]?.[f.key]} onChange={(v) => set(a.area, f.key, v)} />
          ))}
        </Stack>
      ))}
      <Stack direction="horizontal" gap="sm">
        <Button variant="primary" icon="send" onPress={() => void attempt(t, async () => { await send.run({ step: step.id, values }); setValues({}) })}>{t('payrollSend')}</Button>
      </Stack>
    </Stack>
  )
}

type Preview = { subject: string; text: string; html: string }

/** The welcome mail as the new hire gets it, in one language (§12.2). */
export function PreviewDialog({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog open size="lg" title={t('preview')} onClose={onClose}>
      <Stack gap="sm">
        <Text weight="medium">{preview.subject}</Text>
        {preview.text.split('\n\n').map((p, i) => (
          <Text key={i}>{p}</Text>
        ))}
      </Stack>
    </Dialog>
  )
}

/** HR sends a welcome with the account invitation now, or on a day and time they pick (§12.2). */
function WelcomePanel({ step }: { step: StepView }) {
  const { t, language, locale } = useT()
  const { hr } = useAccess()
  const send = useAction<{ scheduled: string | null; invite: string }>(app, 'sendWelcome')
  const show = useAction<Preview>(app, 'previewWelcome')
  const [lang, setLang] = useState<string>((LOCALES as readonly string[]).includes(locale) ? locale : 'en')
  const [day, setDay] = useState(step.due ?? '')
  const [time, setTime] = useState('08:00')
  const [preview, setPreview] = useState<Preview | null>(null)
  const scheduled = typeof step.answers.scheduledAt === 'string' ? step.answers.scheduledAt : null
  const invite = typeof step.answers.invite === 'string' ? step.answers.invite : null
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  return (
    <Stack gap="sm">
      {invite && <Banner tone={invite === 'invited' || invite === 'none' || invite === 'guest' ? 'info' : 'warning'} title={t(`invite_${invite}` as Key)} />}
      {scheduled && step.state === 'open' && <Banner tone="info" title={t('welcomeScheduled', { date: when(scheduled) })} />}
      <Stack direction="horizontal" gap="sm" align="end" wrap>
        <Select label={t('welcomeLanguage')} value={lang} options={LOCALES.map((l) => ({ value: l, label: language(l) }))} onChange={setLang} />
        <Button variant="secondary" icon="eye" onPress={() => void attempt(t, async () => setPreview(await show.run({ step: step.id, language: lang })))}>{t('preview')}</Button>
      </Stack>
      {step.state === 'open' && !hr && <Text tone="muted">{t('welcomeOnlyHr')}</Text>}
      {step.state === 'open' && hr && (
        <Stack direction="horizontal" gap="sm" align="end" wrap>
          <Button variant="primary" icon="send" onPress={() => void attempt(t, () => send.run({ step: step.id, language: lang }))}>{t('sendWelcomeNow')}</Button>
          <TextField label={t('sendWelcomeAt')} type="date" value={day} onChange={setDay} />
          <TextField label={t('sendWelcomeTime')} type="time" value={time} onChange={setTime} />
          <Button variant="secondary" icon="clock" onPress={() => void attempt(t, () => send.run({ step: step.id, language: lang, at: new Date(`${day}T${time}`).toISOString() }))}>{t('scheduleWelcome')}</Button>
        </Stack>
      )}
      {preview && <PreviewDialog preview={preview} onClose={() => setPreview(null)} />}
    </Stack>
  )
}

export function StepPage({ params }: { params: Record<string, string> }) {
  const { t, tx, date } = useT()
  const res = useReadAction<{ step: StepView; uploads: Upload[] }>(app, 'getStep', { step: params.id }, { collections: ['steps', 'uploads'] })
  const save = useAction(app, 'saveAnswers')
  const complete = useAction(app, 'completeStep')
  const send = useAction(app, 'sendMail')
  const upload = useAction(app, 'attachUpload')
  const file = useAction(app, 'fileUploads')
  const invite = useAction(app, 'inviteAsGuest')
  const sign = useAction(app, 'sendForSigning')
  const { hr } = useAccess()
  const [draft, setDraft] = useState<Record<string, string | boolean | null>>({})
  const payroll = useReadAction<PayrollState>(app, 'payrollForm', { step: params.id }, { collections: ['payrollEntries', 'steps'] }).data
  const step = res.data?.step
  if (!step) return <Page title={t('step')} icon="check">{!res.loading && <EmptyState icon="lock" title={t('stepNotFound')} />}</Page>
  const locked = step.state !== 'open'
  // The new hire enters their payroll data in the form and the hand-over completes the step; HR may still tick it.
  const enters = !!payroll?.mine && !!payroll.form && payroll.state !== 'unavailable'
  const answers = { ...step.answers, ...draft }
  const values = step.values ?? {}
  return (
    <Page title={tx(step.name)} subtitle={values.name ?? ''} icon="check">
      <Stack gap="md">
        <Properties>
          <Property label={t('status')} type="badge" value={t(`status_${step.status}` as Key)} tones={{ [t(`status_${step.status}` as Key)]: STATUS_TONE[step.status] }} />
          {step.due && <Property label={t('due')} value={date(step.due)} />}
          {values.startDate && <Property label={t('startDate')} value={date(values.startDate)} />}
          {values.jobTitle && <Property label={t('jobTitle')} value={values.jobTitle} />}
          {values.location && <Property label={t('location')} value={values.location} />}
          {values.workEmail && <Property label={t('workEmail')} value={values.workEmail} />}
          {step.legal && <Property label={t('legalBasisHeading')} type="badge" value={`${t('legalBadge', { country: legalCountry(step.legal) })} · ${t(legalBasis(step.legal))}`} tones={{ [`${t('legalBadge', { country: legalCountry(step.legal) })} · ${t(legalBasis(step.legal))}`]: 'info' }} />}
        </Properties>
        {step.reason && <Banner tone="info" title={t('skippedBecause')}>{step.reason.startsWith('does-not-apply:') ? t('doesNotApply', { fact: t(`fact_${step.reason.slice('does-not-apply:'.length)}` as Key) }) : step.reason === 'paper-form' ? t('reasonPaperForm') : step.reason}</Banner>}
        {step.waitingFor.length > 0 && <Banner tone="info" title={t('waitsFor')}>{step.waitingForNames.map((n) => tx(n)).join(', ')}</Banner>}
        {step.kind === 'guest' && !locked && <Text>{t('inviteGuestHint')}</Text>}
        {step.kind === 'welcome' && <WelcomePanel step={step} />}
        {step.kind === 'sign' && !locked && answers.signing && <Banner tone="info">{t(step.signer ? 'signNow' : 'outForSigning')}</Banner>}
        {step.kind === 'sign' && !locked && !answers.signing && step.signer && <Banner tone="info">{t('signWait')}</Banner>}
        {payroll && payroll.state !== 'none' && <PayrollPanel step={step} payroll={payroll} />}
        {step.kind !== 'sign' && step.items.filter((item) => !(enters && item.type === 'detail' && item.target === 'payroll-data')).map((item) => (
          <ItemField
            key={item.key}
            item={item}
            value={answers[item.key]}
            locked={locked}
            uploads={res.data?.uploads ?? []}
            onChange={(v) => setDraft({ ...draft, [item.key]: v })}
            onUpload={(file) => void attempt(t, () => upload.run({ step: step.id, item: item.key, file }))}
          />
        ))}
        {hr && (res.data?.uploads ?? []).some((u) => u.file && !u.filed) && (
          <Button variant="secondary" icon="archive" onPress={() => void attempt(t, () => file.run({ step: step.id }))}>{t('fileUploads')}</Button>
        )}
        {!locked && !enters && (
          <Stack direction="horizontal" gap="sm">
            {step.kind === 'welcome' || (step.kind === 'sign' && (answers.signing || step.signer)) ? null : step.kind === 'sign' ? (
              <Button variant="primary" icon="send" onPress={() => void attempt(t, () => sign.run({ step: step.id }))}>{t('sendForSigning')}</Button>
            ) : step.kind === 'guest' && hr ? (
              <Button variant="primary" icon="send" onPress={() => void attempt(t, () => invite.run({ run: step.run }))}>{t('inviteGuest')}</Button>
            ) : step.mailMode === 'manual' ? (
              <Button variant="primary" icon="send" onPress={() => void attempt(t, () => send.run({ step: step.id }))}>{t('sendMail')}</Button>
            ) : (
              <Button variant="primary" onPress={() => void attempt(t, async () => {
                    const done = (await complete.run({ step: step.id, answers: draft })) as { handover?: string | null }
                    setDraft({})
                    const why = done.handover ? REASONS.get(done.handover) : undefined
                    if (why) void notify({ message: t(why), tone: 'warning' })
                  })}>{t('complete')}</Button>
            )}
            {Object.keys(draft).length > 0 && <Button variant="secondary" onPress={() => void attempt(t, async () => { await save.run({ step: step.id, answers: draft }); setDraft({}) })}>{t('save')}</Button>}
          </Stack>
        )}
      </Stack>
    </Page>
  )
}
