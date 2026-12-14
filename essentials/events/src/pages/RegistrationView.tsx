import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Canvas, Card, Dialog, Section, SegmentedControl, Select, Stack, Switch, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { cleanForm, type FormSpec } from '../../shared/doc'
import type { LandingModel } from '../../shared/render'
import { publicEventUrl } from '../../shared/settings'
import { ACCESS, formFor, seatLimit, type Variant } from '../../shared/variants'
import type { LandingMessage, LandingProps } from '../canvas/landing'
import { useStrings } from '../i18n'
import type { EventRow } from './event'
import { useGuests } from './guests'
import { QuestionEditor } from './QuestionEditor'

function LiveLink({ event, variant, url, count }: { event: EventRow; variant: Variant; url: string; count: number }) {
  const t = useStrings()
  const s = t.registration
  const change = useAction(app, 'setRegistrationAccess')
  const [confirm, setConfirm] = useState(false)
  const link = event.registrationLinks?.[variant.id]
  const [edited, setEmails] = useState<string>()
  const emails = edited ?? link?.emails?.join('\n') ?? ''
  if (!link) return null
  const href = variant.id === 'default' ? url : new URL('../i/' + event.slug + '/' + link.key, url).href
  const save = async (rotate: boolean) => {
    try {
      await change.run({ event: event.id, variant: variant.id, ...(rotate ? { rotate } : { emails }) })
      setConfirm(false)
      if (!rotate) setEmails(undefined)
      void notify(t.team.saved)
    } catch { void notify(t.common.error) }
  }
  return <Card padding="lg">
    <Stack gap="md">
      <Stack direction="horizontal" align="center" justify="between" wrap>
        <Stack gap="xs">
          <Text>{variant.label} · {s[variant.access]}</Text>
          <Text tone="muted" size="sm">{s.confirmed} · {count}</Text>
        </Stack>
        <Stack direction="horizontal" gap="sm" wrap>
          {variant.access !== 'public' && <Button size="sm" variant="secondary" onPress={() => setConfirm(true)}>{s.rotate}</Button>}
          <Button size="sm" variant="secondary" icon="copy" copy={href}>{s.copy}</Button>
        </Stack>
      </Stack>
      {variant.access === 'invite' && <>
        <TextField label={s.emails} value={emails} onChange={setEmails} multiline />
        <Button variant="secondary" disabled={edited === undefined} loading={change.loading} onPress={() => void save(false)}>{s.allow}</Button>
      </>}
      {confirm && <Dialog open title={s.rotate} description={s.warning} onClose={() => setConfirm(false)}
        actions={<Button variant="primary" loading={change.loading} onPress={() => void save(true)}>{s.rotate}</Button>} />}
    </Stack>
  </Card>
}

function LiveLinks({ event }: { event: EventRow }) {
  const t = useStrings()
  const { items, loading } = useCollection(app, 'settings', { where: { scope: 'site' }, limit: 1 })
  const { data } = useGuests(event.id)
  if (loading || !data) return null
  const url = publicEventUrl(items[0]?.siteUrl, document.baseURI, event.slug)
  return <Section title={t.registration.live}>
    {event.registrationForm?.variants?.map(v => <LiveLink key={v.id + v.access} event={event} variant={v} url={url}
      count={data.guests.filter(g => g.variantId === v.id && g.status === 'confirmed').length} />)}
  </Section>
}

function FormEditor({ event, version, initial }: { event: EventRow; version: number; initial: FormSpec }) {
  const t = useStrings()
  const s = t.registration
  const edit = useAction(app, 'editRegistration')
  const [draft, setDraft] = useState(initial)
  const [selected, select] = useState('default')
  const [qid, pick] = useState('')
  const [device, setDevice] = useState<'mobile' | 'desktop'>('desktop')
  const [preview, show] = useState(false)
  const { data } = useReadAction<{ model: LandingModel }>(app, 'preview', preview ? { event: event.id, version } : null,
    { collections: ['events', 'ticketTypes', 'assets'] })
  const variants = draft.variants ?? [{ id: 'default', label: s.default, access: 'public' } as Variant]
  const current = variants.find(v => v.id === selected) ?? variants[0]!
  const questions = draft.questions
  const question = questions.find(q => q.id === qid) ?? questions[0]
  const change = (patch: Partial<FormSpec>) => setDraft({ ...draft, ...patch })
  const changeVariant = (patch: Partial<Variant>) => change({ variants: variants.map(v => v === current ? { ...v, ...patch } : v) })
  const issues: string[] = []
  const cleaned = cleanForm(draft, issues)
  const invalid = !!issues.length || cleaned.questions.length !== questions.length ||
    questions.some(q => !q.label.trim() || (q.options && new Set(q.options).size !== q.options.length))
  const form = formFor(cleaned, current.id)
  const blocked = questions.some(q => q.variants?.length === 1 && q.variants.includes(current.id))
  const remove = () => {
    const remaining = variants.filter(v => v !== current)
    change({ variants: remaining.length > 1 ? remaining : undefined, questions: questions.map(q => ({
      ...q, variants: remaining.length > 1 ? q.variants?.filter(id => id !== current.id) : undefined,
    })) })
    select('default')
  }
  const save = async () => {
    try {
      await edit.run({ event: event.id, version, form: cleaned })
      void notify(s.saved)
    } catch { void notify(t.common.error) }
  }
  return <Stack gap="lg">
    <Section title={s.names}>
      <SegmentedControl label={s.names} value={draft.splitName ? 'split' : 'single'}
        options={[{ value: 'single', label: s.single }, { value: 'split', label: s.split }]}
        onChange={value => change({ splitName: value === 'split' })} />
    </Section>
    <Section title={s.contact}>
      <Stack gap="sm">
        <Switch label={s.noEmail} checked={!!draft.noEmail} onChange={noEmail => change({ noEmail })} />
        {draft.noEmail && <Text tone="muted">{s.noEmailHint}</Text>}
        <Switch label={s.hideAvailability} checked={!!draft.hideAvailability} onChange={hideAvailability => change({ hideAvailability })} />
      </Stack>
    </Section>
    <Section title={s.variants}>
      <Card padding="lg">
        <Stack gap="md">
          <Text tone="muted">{s.hint}</Text>
          <Stack direction="horizontal" align="end" gap="md" wrap>
            {draft.variants && <Select label={s.variant} value={current.id} options={variants.map(v => ({ value: v.id, label: v.label }))} onChange={select} />}
            <Button icon="plus" variant="secondary" disabled={variants.length >= 12} onPress={() => {
              const id = 'v_' + crypto.randomUUID().slice(0, 12)
              change({ variants: [...variants, { id, label: s.variant + ' ' + (variants.length + 1), access: 'link' }] })
              select(id)
            }}>{s.add}</Button>
          </Stack>
          {draft.variants && <>
            <TextField label={t.guests.name} value={current.label} onChange={label => changeVariant({ label })} required />
            {current.id === 'default' ? <Text tone="muted">{s.public}</Text> : <>
              <Select label={t.team.access} value={current.access} options={ACCESS.map(value => ({ value, label: s[value] }))}
                onChange={value => changeVariant({ access: value as Variant['access'] })} />
              {current.access !== 'public' && <Text tone="muted">{current.access === 'link' ? s.linkHint : s.privateHint}</Text>}
              <Button variant="secondary" size="sm" disabled={blocked} onPress={remove}>{t.team.remove}</Button>
              {blocked && <Text tone="muted" size="sm">{s.removeHint}</Text>}
            </>}
            {current.id !== 'default' && variants.length === 2 && questions.length > 0 && questions.every(q => !q.variants) &&
              <Button variant="secondary" size="sm" onPress={() => change({ questions: questions.map(q => ({ ...q, variants: [current.id] })) })}>
                {s.assign} · {current.label}
              </Button>}
            <Text>{s.questions} · {form.questions.length}</Text>
            {form.questions.length > 0 && <Text tone="muted">{form.questions.map(q => q.label).join(' · ')}</Text>}
          </>}
        </Stack>
      </Card>
    </Section>
    <Section title={s.questions}>
      <Stack gap="md">
        <Stack direction="horizontal" align="end" gap="sm" wrap>
          {question && <Select label={s.question} value={question.id} onChange={pick}
            options={questions.map((q, i) => ({ value: q.id, label: (i + 1) + '. ' + q.label }))} />}
          <Button icon="plus" variant="secondary" disabled={questions.length >= 10} onPress={() => {
            const id = 'q_' + crypto.randomUUID().replaceAll('-', '')
            change({ questions: [...questions, { id, type: 'text', label: s.question + ' ' + (questions.length + 1), ...(draft.variants && { variants: [current.id] }) }] })
            pick(id)
          }}>{s.addQuestion}</Button>
        </Stack>
        {question && <QuestionEditor key={question.id} question={question} questions={questions} variants={draft.variants} update={questions => change({ questions })} />}
      </Stack>
    </Section>
    {invalid && <Banner tone="warning">{s.invalid}</Banner>}
    <Stack direction="horizontal" wrap gap="sm">
      <Button variant="primary" loading={edit.loading} disabled={invalid || draft === initial} onPress={() => void save()}>{s.draft}</Button>
      <Button variant="secondary" disabled={invalid} onPress={() => show(!preview)}>{preview ? t.common.close : t.design.preview} · {current.label}</Button>
    </Stack>
    {preview && data && !invalid && <>
      <SegmentedControl label={t.design.preview} value={device}
        options={[{ value: 'desktop', label: t.design.desktop, icon: 'monitor' }, { value: 'mobile', label: t.design.mobile, icon: 'phone' }]}
        onChange={value => setDevice(value === 'mobile' ? 'mobile' : 'desktop')} />
      <Canvas<LandingProps, LandingMessage> key={current.id} entry="landing" height={760} label={t.design.preview}
        props={{ mode: 'edit', device, model: { ...data.model, doc: { ...data.model.doc, form },
          event: { ...data.model.event, maxSeats: seatLimit(cleaned, form, event.maxSeats ?? 1) } } }} onMessage={() => undefined} />
    </>}
  </Stack>
}

export function RegistrationView({ event }: { event: EventRow }) {
  const { items } = useCollection(app, 'designs', { where: { event: event.id, status: 'ready' }, orderBy: { field: 'number', direction: 'desc' }, limit: 1 })
  const latest = items[0]
  return <Stack gap="lg">
    {event.published && event.registrationForm?.variants && <LiveLinks event={event} />}
    {latest?.doc && <FormEditor key={latest.id} event={event} version={latest.number} initial={latest.doc.form} />}
  </Stack>
}
