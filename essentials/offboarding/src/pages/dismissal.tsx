import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Checkbox, Property, Properties, Section, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DELIVERY, HEARING_ANSWERS, HEARING_KINDS } from '../../shared/offboarding'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { legalBasis } from '../legal'
import type { RunView, StopCheckView } from '../views'

const TONE = { ok: 'success', open: 'warning', unknown: 'danger' } as const

/** The stop checks before "Dismissal sent" (OD19, OD20) and the record of the notice on paper (OD18). HR (offboarding) only. */
export function DismissalSection({ run }: { run: RunView }) {
  const { t, date } = useT()
  const res = useReadAction<{
    checks: StopCheckView[]
    blocking: string[]
    claimEnd: string | null
    noticePeriod: { n: number; unit: 'workingDays' | 'weeks' | 'months'; end: string } | null
    representation: 'worksCouncil' | 'union' | null
    forms: ('paper' | 'qualified')[]
  }>(app, 'stopChecks', { run: run.id }, { collections: ['runs', 'steps'] })
  const hearing = useAction(app, 'recordHearing')
  const consent = useAction(app, 'recordConsent')
  const send = useAction(app, 'recordDismissal')
  const h = run.hearing
  const [heard, setHeard] = useState({ heardOn: h?.heardOn ?? '', kind: h?.kind ?? 'ordinary', answer: h?.answer ?? 'none', answerOn: h?.answerOn ?? '' })
  const sent = run.dismissal
  const [d, setD] = useState({ signedAs: sent ? (sent.form ?? 'paper') : '', sentOn: sent?.sentOn ?? '', how: sent?.how ?? 'handedOver', deliveredOn: sent?.deliveredOn ?? '' })
  const [reasons, setReasons] = useState<Record<string, string>>(sent?.reasons ?? {})
  const checks = res.data?.checks ?? []
  // Who is heard decides the words: the works council in Germany, the company union in Poland (art. 38 KP).
  const body = res.data?.representation ?? 'none'
  const hears = checks.some((c) => c.code.endsWith('.worksCouncil') || c.code.endsWith('.union'))
  const forms = res.data?.forms ?? ['paper']
  return (
    <Section title={t('dismissal')} description={t(`dismissalIntro_${body}` as Key)} actions={<Help terms={['dismissal']} />}>
      <Stack gap="md">
        {(res.data?.blocking.length ?? 0) > 0 && <Banner tone="warning" title={t('dismissalNotReady')}>{t('dismissalHint', { n: res.data?.blocking.length ?? 0 })}</Banner>}
        {checks.length === 0 && !res.loading && <Text tone="muted">{t('noStopChecks')}</Text>}
        {res.data?.noticePeriod && <Text>{t(`noticePeriod_${res.data.noticePeriod.unit}` as Key, { count: res.data.noticePeriod.n, date: date(res.data.noticePeriod.end) })}</Text>}
        {checks.map((c) => (
          <Stack key={c.code} gap="xs">
            <Stack direction="horizontal" gap="sm" align="center" wrap>
              <Badge tone={TONE[c.state]}>{t(`check_${c.state}` as Key)}</Badge>
              <Text weight="medium">{t(`check_${c.code.replace(/[.-]/g, '_')}` as Key)}</Text>
              <Text tone="muted">{t(legalBasis(c.code))}</Text>
            </Stack>
            {c.needs && <Text tone="muted">{t(`needs_${c.needs}` as Key, { date: c.until ? date(c.until) : '' })}</Text>}
            {c.consent && c.state !== 'unknown' && !sent && (
              <TextField label={t(`consent_${c.consent}` as Key)} type="date" value={run.consents?.[c.code.slice(c.code.lastIndexOf('.') + 1) as keyof NonNullable<RunView['consents']>] ?? ''} onChange={(on) => void attempt(t, () => consent.run({ run: run.id, kind: c.code.slice(c.code.lastIndexOf('.') + 1), on: on || null }))} />
            )}
            {c.state === 'unknown' && !sent && <TextField label={t('whyItMayGo')} value={reasons[c.code] ?? ''} onChange={(v) => setReasons({ ...reasons, [c.code]: v })} />}
          </Stack>
        ))}
        {hears && !sent && (
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <TextField label={t(`heardOn_${body}` as Key)} type="date" value={heard.heardOn} onChange={(heardOn) => setHeard({ ...heard, heardOn })} />
            <Select label={t('hearingKind')} value={heard.kind} options={HEARING_KINDS.map((k) => ({ value: k, label: t(`hearing_${k}` as Key) }))} onChange={(kind) => setHeard({ ...heard, kind: kind as typeof heard.kind })} />
            <Select label={t(`hearingAnswer_${body}` as Key)} value={heard.answer} options={HEARING_ANSWERS.map((a) => ({ value: a, label: t(`answer_${a}` as Key) }))} onChange={(answer) => setHeard({ ...heard, answer: answer as typeof heard.answer })} />
            {heard.answer !== 'none' && <TextField label={t('answerOn')} type="date" value={heard.answerOn} onChange={(answerOn) => setHeard({ ...heard, answerOn })} />}
            <Button variant="secondary" onPress={() => void attempt(t, () => hearing.run({ run: run.id, heardOn: heard.heardOn, kind: heard.kind, answer: heard.answer, answerOn: heard.answerOn || null }))}>{t('save')}</Button>
          </Stack>
        )}
        {sent ? (
          <Properties>
            <Property label={t('sentOn')} value={date(sent.sentOn)} />
            <Property label={t('signedAs')} value={t(`signedAs_${sent.form ?? 'paper'}` as Key)} />
            <Property label={t('deliveryHow')} value={t(`delivery_${sent.how}` as Key)} />
            {sent.deliveredOn && <Property label={t('deliveredOn')} value={date(sent.deliveredOn)} />}
            {sent.claimEnd && <Property label={t('claimEnd')} value={date(sent.claimEnd)} />}
          </Properties>
        ) : null}
        {run.state === 'open' && (
          <Stack gap="sm">
            {forms.length > 1 ? (
              <Select label={t('signedAs')} value={d.signedAs} options={[{ value: '', label: t('signedAs_choose') }, ...forms.map((x) => ({ value: x, label: t(`signedAs_${x}` as Key) }))]} onChange={(signedAs) => setD({ ...d, signedAs })} />
            ) : (
              <Checkbox label={t('signedOnPaper')} checked={d.signedAs === 'paper'} onChange={(on) => setD({ ...d, signedAs: on ? 'paper' : '' })} />
            )}
            <Stack direction="horizontal" gap="sm" align="end" wrap>
              <TextField label={t('sentOn')} type="date" value={d.sentOn} onChange={(sentOn) => setD({ ...d, sentOn })} />
              <Select label={t('deliveryHow')} value={d.how} options={DELIVERY.map((x) => ({ value: x, label: t(`delivery_${x}` as Key) }))} onChange={(how) => setD({ ...d, how })} />
              <TextField label={t('deliveredOn')} type="date" value={d.deliveredOn} onChange={(deliveredOn) => setD({ ...d, deliveredOn })} />
              <Button variant="primary" onPress={() => void attempt(t, () => send.run({ run: run.id, ...(d.signedAs ? { signedAs: d.signedAs } : {}), sentOn: d.sentOn, how: d.how, deliveredOn: d.deliveredOn || null, reasons }))}>{t('recordDismissal')}</Button>
            </Stack>
          </Stack>
        )}
      </Stack>
    </Section>
  )
}
