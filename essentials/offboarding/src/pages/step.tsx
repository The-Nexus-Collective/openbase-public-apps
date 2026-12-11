import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, EmptyState, FileField, FileLink, Page, Property, Properties, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import type { Item } from '../../engine'
import type { Key } from '../../shared/strings'
import { attempt, useAccess, useT } from '../i18n'
import { legalBasis, legalCountry } from '../legal'
import { DocumentPanel } from './document'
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
      return <Text>{tx(item.label)}</Text>
    case 'checkbox':
    case 'detail':
      return <Checkbox label={item.type === 'detail' ? `${label} · ${t('detailHint')}` : label} checked={value === true} disabled={locked} onChange={(c) => onChange(c)} />
    case 'date':
      return <TextField label={label} type="date" value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v || null)} />
    case 'url':
      return <TextField label={label} type="url" value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v || null)} />
    case 'choice':
      return <Select label={label} value={typeof value === 'string' ? value : ''} disabled={locked} options={(item.options ?? []).map((o) => ({ value: o.key, label: tx(o.label) }))} onChange={(v) => onChange(v)} />
    case 'upload':
      return (
        <Stack gap="xs">
          {uploads.filter((u) => u.item === item.key && u.file).map((u) => <FileLink key={u.id} file={u.file as FileRef} collection="uploads" record={u.id} field="file" />)}
          {!locked && <FileField label={label} collection="uploads" field="file" accept={['application/pdf', 'image/png', 'image/jpeg']} onChange={(f) => f && onUpload(f)} />}
        </Stack>
      )
    default:
      return <TextField label={label} multiline={item.multiline} value={typeof value === 'string' ? value : ''} disabled={locked} onChange={(v) => onChange(v)} />
  }
}

export function StepPage({ params }: { params: Record<string, string> }) {
  const { t, tx, date } = useT()
  const res = useReadAction<{ step: StepView & { germanReference?: boolean }; uploads: Upload[] }>(app, 'getStep', { step: params.id }, { collections: ['steps', 'uploads'] })
  const save = useAction(app, 'saveAnswers')
  const complete = useAction(app, 'completeStep')
  const send = useAction(app, 'sendMail')
  const upload = useAction(app, 'attachUpload')
  const askRef = useAction<{ asked: boolean }>(app, 'askReference')
  const sign = useAction(app, 'sendForSigning')
  const { hr } = useAccess()
  const [draft, setDraft] = useState<Record<string, string | boolean | null>>({})
  const step = res.data?.step
  if (!step) return <Page title={t('step')} icon="check">{!res.loading && <EmptyState icon="lock" title={t('stepNotFound')} />}</Page>
  const locked = step.state !== 'open'
  const answers = { ...step.answers, ...draft }
  const values = step.values ?? {}
  return (
    <Page title={tx(step.name)} subtitle={values.name ?? ''} icon="check">
      <Stack gap="md">
        <Properties>
          <Property label={t('status')} type="badge" value={t(`status_${step.status}` as Key)} tones={{ [t(`status_${step.status}` as Key)]: STATUS_TONE[step.status] }} />
          {step.due && <Property label={t('due')} value={date(step.due)} />}
          {values.exitDate && <Property label={t('exitDate')} value={date(values.exitDate)} />}
          {values.lastWorkingDay && values.lastWorkingDay !== values.exitDate && <Property label={t('lastWorkingDay')} value={date(values.lastWorkingDay)} />}
          {values.jobTitle && <Property label={t('jobTitle')} value={values.jobTitle} />}
          {values.location && <Property label={t('location')} value={values.location} />}
          {values.workEmail && <Property label={t('workEmail')} value={values.workEmail} />}
          {step.legal && <Property label={t('legalBasisHeading')} type="badge" value={`${t('legalBadge', { country: legalCountry(step.legal) })} · ${t(legalBasis(step.legal))}`} tones={{ [`${t('legalBadge', { country: legalCountry(step.legal) })} · ${t(legalBasis(step.legal))}`]: 'info' }} />}
        </Properties>
        {step.reason && <Banner tone="info" title={t('skippedBecause')}>{step.reason.startsWith('does-not-apply:') ? t('doesNotApply', { fact: t(`fact_${step.reason.slice('does-not-apply:'.length)}` as Key) }) : step.reason}</Banner>}
        {step.waitingFor.length > 0 && <Banner tone="info">{t('waitsFor')}</Banner>}
        {step.kind === 'document' && hr && <DocumentPanel step={step.id} />}
        {step.kind === 'sign' && !locked && (
          step.answers.signing ? (
            <Banner tone="info">{t('outForSigning')}</Banner>
          ) : (
            <Stack direction="horizontal" gap="sm">
              <Button variant="primary" onPress={() => void attempt(t, () => sign.run({ step: step.id }))}>{t('sendForSigning')}</Button>
            </Stack>
          )
        )}
        {step.kind === 'reference' && hr && !locked && step.germanReference === false && <Text tone="muted">{t('referenceHintNoStatute')}</Text>}
        {step.kind === 'reference' && hr && !locked && step.germanReference !== false && (
          step.answers.reference ? (
            <Banner tone="info">{t('referenceAsked')}</Banner>
          ) : (
            <Stack gap="xs">
              <Text tone="muted">{t('referenceHint')}</Text>
              <Button variant="secondary" onPress={() => void attempt(t, async () => { const out = await askRef.run({ step: step.id }); if (out && !out.asked) void notify({ message: t('noReferencesApp'), tone: 'warning' }) })}>{t('askReference')}</Button>
            </Stack>
          )
        )}
        {step.items.map((item) => (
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
        {!locked && step.kind !== 'document' && step.kind !== 'sign' && (
          <Stack direction="horizontal" gap="sm">
            {step.mailMode === 'manual' ? (
              <Button variant="primary" icon="send" onPress={() => void attempt(t, () => send.run({ step: step.id }))}>{t('sendMail')}</Button>
            ) : (
              <Button variant="primary" onPress={() => void attempt(t, async () => { await complete.run({ step: step.id, answers: draft }); setDraft({}) })}>{t('complete')}</Button>
            )}
            {Object.keys(draft).length > 0 && <Button variant="secondary" onPress={() => void attempt(t, async () => { await save.run({ step: step.id, answers: draft }); setDraft({}) })}>{t('save')}</Button>}
          </Stack>
        )}
      </Stack>
    </Page>
  )
}
