import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Checkbox, Property, Properties, Section, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CONSENT_KINDS, DELIVERY, HEARING_ANSWERS, HEARING_KINDS } from '../../shared/offboarding'
import type { Key } from '../../shared/strings'
import { attempt, useT } from '../i18n'
import type { RunView, StopCheckView } from '../views'

const TONE = { ok: 'success', open: 'warning', unknown: 'danger' } as const

/** The stop checks before "Dismissal sent" (OD19, OD20) and the record of the notice on paper (OD18). HR (offboarding) only. */
export function DismissalSection({ run }: { run: RunView }) {
  const { t, date } = useT()
  const res = useReadAction<{ checks: StopCheckView[]; blocking: string[]; claimEnd: string | null; noticePeriod: { n: number; unit: 'workingDays' | 'weeks' | 'months'; end: string } | null }>(app, 'stopChecks', { run: run.id }, { collections: ['runs', 'steps'] })
  const hearing = useAction(app, 'recordHearing')
  const consent = useAction(app, 'recordConsent')
  const send = useAction(app, 'recordDismissal')
  const h = run.hearing
  const [heard, setHeard] = useState({ heardOn: h?.heardOn ?? '', kind: h?.kind ?? 'ordinary', answer: h?.answer ?? 'none', answerOn: h?.answerOn ?? '' })
  const sent = run.dismissal
  const [d, setD] = useState({ signedOnPaper: Boolean(sent), sentOn: sent?.sentOn ?? '', how: sent?.how ?? 'handedOver', deliveredOn: sent?.deliveredOn ?? '' })
  const [reasons, setReasons] = useState<Record<string, string>>(sent?.reasons ?? {})
  const checks = res.data?.checks ?? []
  const worksCouncil = checks.some((c) => c.code.endsWith('.worksCouncil') || c.code.endsWith('.union'))
  return (
    <Section title={t('dismissal')} description={t('dismissalIntro')}>
      <Stack gap="md">
        {(res.data?.blocking.length ?? 0) > 0 && <Banner tone="warning" title={t('dismissalNotReady')}>{t('dismissalHint', { n: res.data?.blocking.length ?? 0 })}</Banner>}
        {checks.length === 0 && !res.loading && <Text tone="muted">{t('noStopChecks')}</Text>}
        {res.data?.noticePeriod && <Text>{t('noticePeriodValue', { n: res.data.noticePeriod.n, unit: t(`noticeUnit_${res.data.noticePeriod.unit}` as Key), date: date(res.data.noticePeriod.end) })}</Text>}
        {checks.map((c) => (
          <Stack key={c.code} gap="xs">
            <Stack direction="horizontal" gap="sm" align="center">
              <Badge tone={TONE[c.state]}>{t(`check_${c.state}` as Key)}</Badge>
              <Text weight="medium">{`${t(`check_${c.code.replace(/[.-]/g, '_')}` as Key)} · ${c.obligation}`}</Text>
            </Stack>
            {c.needs && <Text tone="muted">{t(`needs_${c.needs}` as Key, { date: c.until ? date(c.until) : '' })}</Text>}
            {c.state === 'unknown' && !sent && <TextField label={t('whyItMayGo')} value={reasons[c.code] ?? ''} onChange={(v) => setReasons({ ...reasons, [c.code]: v })} />}
          </Stack>
        ))}
        {worksCouncil && !sent && (
          <Stack direction="horizontal" gap="sm" align="end" wrap>
            <TextField label={t('heardOn')} type="date" value={heard.heardOn} onChange={(heardOn) => setHeard({ ...heard, heardOn })} />
            <Select label={t('hearingKind')} value={heard.kind} options={HEARING_KINDS.map((k) => ({ value: k, label: t(`hearing_${k}` as Key) }))} onChange={(kind) => setHeard({ ...heard, kind: kind as typeof heard.kind })} />
            <Select label={t('hearingAnswer')} value={heard.answer} options={HEARING_ANSWERS.map((a) => ({ value: a, label: t(`answer_${a}` as Key) }))} onChange={(answer) => setHeard({ ...heard, answer: answer as typeof heard.answer })} />
            {heard.answer !== 'none' && <TextField label={t('answerOn')} type="date" value={heard.answerOn} onChange={(answerOn) => setHeard({ ...heard, answerOn })} />}
            <Button variant="secondary" onPress={() => void attempt(t, () => hearing.run({ run: run.id, heardOn: heard.heardOn, kind: heard.kind, answer: heard.answer, answerOn: heard.answerOn || null }))}>{t('save')}</Button>
          </Stack>
        )}
        {!sent &&
          CONSENT_KINDS.filter((k) => checks.some((c) => c.code.endsWith(`.${k}`) && c.state !== 'unknown')).map((k) => (
            <TextField key={k} label={t(`consent_${k}` as Key)} type="date" value={run.consents?.[k] ?? ''} onChange={(on) => void attempt(t, () => consent.run({ run: run.id, kind: k, on: on || null }))} />
          ))}
        {sent ? (
          <Properties>
            <Property label={t('sentOn')} value={date(sent.sentOn)} />
            <Property label={t('deliveryHow')} value={t(`delivery_${sent.how}` as Key)} />
            {sent.deliveredOn && <Property label={t('deliveredOn')} value={date(sent.deliveredOn)} />}
            {sent.claimEnd && <Property label={t('claimEnd')} value={date(sent.claimEnd)} />}
          </Properties>
        ) : null}
        {run.state === 'open' && (
          <Stack gap="sm">
            <Checkbox label={t('signedOnPaper')} checked={d.signedOnPaper} onChange={(signedOnPaper) => setD({ ...d, signedOnPaper })} />
            <Stack direction="horizontal" gap="sm" align="end" wrap>
              <TextField label={t('sentOn')} type="date" value={d.sentOn} onChange={(sentOn) => setD({ ...d, sentOn })} />
              <Select label={t('deliveryHow')} value={d.how} options={DELIVERY.map((x) => ({ value: x, label: t(`delivery_${x}` as Key) }))} onChange={(how) => setD({ ...d, how })} />
              <TextField label={t('deliveredOn')} type="date" value={d.deliveredOn} onChange={(deliveredOn) => setD({ ...d, deliveredOn })} />
              <Button variant="primary" onPress={() => void attempt(t, () => send.run({ run: run.id, signedOnPaper: d.signedOnPaper, sentOn: d.sentOn, how: d.how, deliveredOn: d.deliveredOn || null, reasons }))}>{t('recordDismissal')}</Button>
            </Stack>
          </Stack>
        )}
      </Stack>
    </Section>
  )
}
