import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, FileLink, Section, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { FileRef } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { DOCUMENT_DELIVERY, LOCALES } from '../../shared/offboarding'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'

type Field = { key: string; type: 'text' | 'number' | 'date'; source: string; required: boolean; multiline: boolean; health: boolean; onRequest: boolean; value: string | number | null; auto: string | number | null; edited: boolean }
type DocView = { id: string; kind: string; state: 'draft' | 'rendering' | 'issued' | 'failed'; language: string; unit: string | null; sickDetails: boolean; fields: Field[]; missing: string[]; unanswered: ('hrCore' | 'leave' | 'leaveNotHr' | 'workingTime' | 'payroll' | 'payrollNotHr' | 'payrollOpen' | 'payrollGarnishment')[]; pdf: FileRef | null; issuedOn: string | null; filed: boolean; deliveredOn: string | null; delivery: string | null; error: string | null }

const TONE = { draft: 'neutral', rendering: 'info', issued: 'success', failed: 'danger' } as const

/** An exit document of a document step (O12): drafted from the apps, completed by HR, issued as a PDF into the personnel file. HR (offboarding) only. */
export function DocumentPanel({ step }: { step: string }) {
  const { t, date, language } = useT()
  const res = useReadAction<{ items: DocView[] }>(app, 'documentsOf', { step }, { collections: ['documents'] })
  const draft = useAction<{ document: DocView }>(app, 'draftDocument')
  const save = useAction(app, 'saveDocument')
  const issue = useAction(app, 'issueDocument')
  const fileAgain = useAction(app, 'fileExitDocument')
  const deliver = useAction(app, 'recordDelivery')
  const doc = res.data?.items[0]
  const [edits, setEdits] = useState<Record<string, string | number | null>>({})
  const [handed, setHanded] = useState({ on: '', how: 'handedOver' })
  useEffect(() => setEdits({}), [doc?.id])
  const label = (k: string) => t(`docField_${k}` as Key)
  if (!doc)
    return (
      <Stack direction="horizontal" gap="xs" align="center">
        <Button variant="primary" onPress={() => void attempt(t, () => draft.run({ step }))}>{t('draftDocument')}</Button>
        <Help terms={['exitDocument']} />
      </Stack>
    )
  const locked = doc.state === 'issued' || doc.state === 'rendering'
  return (
    <Section title={t('exitDocument')} description={t('exitDocumentHint')} actions={<Stack direction="horizontal" gap="xs" align="center"><Badge tone={TONE[doc.state]}>{t(`docState_${doc.state}` as Key)}</Badge><Help terms={['exitDocument']} /></Stack>}>
      <Stack gap="sm">
        {doc.error && <Banner tone="danger">{doc.error}</Banner>}
        {!locked && doc.unanswered.map((u) => <Banner key={u} tone="warning">{t(`docUnanswered_${u}`)}</Banner>)}
        {!locked && doc.missing.length > 0 && <Banner tone="warning">{t('docMissing', { n: doc.missing.map(label).join(', ') })}</Banner>}
        {!locked && !doc.sickDetails && doc.fields.some((f) => f.health) && <Text tone="muted">{t('docSickHidden')}</Text>}
        {!locked && <Select label={t('docLanguage')} value={doc.language} options={LOCALES.map((l) => ({ value: l, label: language(l) }))} onChange={(v) => void attempt(t, () => save.run({ document: doc.id, language: v }))} />}
        {doc.fields.map((f) => {
          const value = f.key in edits ? edits[f.key] : f.value
          const text = value === null || value === undefined ? '' : String(value)
          const hint =
            f.onRequest && !f.edited && f.auto !== null
              ? t('docOnRequest', { value: String(f.auto) })
              : f.edited && f.auto !== null
                ? `${t('docEnteredByHr')} · ${t('docFromApps', { value: String(f.auto) })}`
                : f.edited || f.source === 'hr'
                  ? t('docEnteredByHr')
                  : f.source === 'payroll' && f.auto !== null
                    ? t('docFromPayroll')
                    : undefined
          return (
            <Stack key={f.key} gap="xs">
            <TextField
              label={`${label(f.key)}${f.required ? ' *' : ''}`}
              type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
              multiline={f.multiline}
              description={hint}
              value={text}
              disabled={locked}
              onChange={(v) => setEdits({ ...edits, [f.key]: v === '' ? null : f.type === 'number' ? Number(v.replace(',', '.')) : v })}
            />
              {!locked && f.onRequest && !f.edited && f.auto !== null && !(f.key in edits) && (
                <Button variant="ghost" onPress={() => setEdits({ ...edits, [f.key]: f.auto })}>{t('docTakeOver')}</Button>
              )}
            </Stack>
          )
        })}
        {!locked && (
          <Stack direction="horizontal" gap="sm" wrap>
            {Object.keys(edits).length > 0 && <Button variant="secondary" onPress={() => void attempt(t, async () => { await save.run({ document: doc.id, fields: edits }); setEdits({}) })}>{t('save')}</Button>}
            <Button variant="ghost" onPress={() => void attempt(t, () => draft.run({ step }))}>{t('refreshDocument')}</Button>
            <Button variant="primary" disabled={doc.missing.length > 0 || Object.keys(edits).length > 0} onPress={() => void attempt(t, () => issue.run({ document: doc.id }))}>{t('issueDocument')}</Button>
          </Stack>
        )}
        {doc.pdf && <FileLink file={doc.pdf} collection="documents" record={doc.id} field="pdf" />}
        {doc.state === 'issued' && (
          <Stack gap="sm">
            <Stack direction="horizontal" gap="sm" align="center">
              <Text>{doc.filed ? t('docFiled') : t('docNotFiled')}</Text>
              {!doc.filed && <Button variant="secondary" onPress={() => void attempt(t, () => fileAgain.run({ document: doc.id }))}>{t('fileAgain')}</Button>}
            </Stack>
            {doc.deliveredOn ? (
              <Text>{`${t('docDeliveredOn', { date: date(doc.deliveredOn) })} · ${t(`docDelivery_${doc.delivery ?? 'handedOver'}` as Key)}`}</Text>
            ) : (
              <Stack direction="horizontal" gap="sm" align="end" wrap>
                <TextField label={t('deliveredOn')} type="date" value={handed.on} onChange={(on) => setHanded({ ...handed, on })} />
                <Select label={t('deliveryHow')} value={handed.how} options={DOCUMENT_DELIVERY.map((x) => ({ value: x, label: t(`docDelivery_${x}` as Key) }))} onChange={(how) => setHanded({ ...handed, how })} />
                <Button variant="secondary" onPress={() => void attempt(t, () => deliver.run({ document: doc.id, on: handed.on, how: handed.how }))}>{t('recordDelivery')}</Button>
              </Stack>
            )}
          </Stack>
        )}
      </Stack>
    </Section>
  )
}
