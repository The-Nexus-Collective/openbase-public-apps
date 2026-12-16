import { useEffect, useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Grid, Page, Section, SegmentedControl, Select, Skeleton, Stack, Switch, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { HoursEditor, defaultHours, hoursValid } from '../components/hours-editor'
import { QuestionsEditor, questionsValid } from '../components/questions-editor'
import { minutesLabel } from '../format'
import { attempt, useT } from '../i18n'
import type { Location, Question, WeeklyHours } from '../types'
import { useMyHost, usePublicBase } from './home'

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/
const DURATIONS = [15, 20, 30, 45, 60, 90, 120]
const STEPS = [5, 10, 15, 20, 30, 60]
const BUFFERS = [0, 5, 10, 15, 30, 60]
const NOTICE = [0, 60, 120, 240, 720, 1440, 2880]
const HORIZON = [7, 14, 30, 60, 90, 180, 365]
const REMINDER = [0, 15, 30, 60, 120, 1440]

type Draft = {
  title: string
  slug: string
  description: string
  duration: number
  bufferBefore: number
  bufferAfter: number
  notice: number
  horizon: number
  step: number
  hours: WeeklyHours
  location: Location
  place: string
  questions: Question[]
  reminder: number
  active: boolean
  color?: string | null
}

const blank = (): Draft => ({ title: '', slug: '', description: '', duration: 30, bufferBefore: 0, bufferAfter: 0, notice: 240, horizon: 60, step: 30, hours: defaultHours(), location: 'video', place: '', questions: [], reminder: 60, active: true })

const slugFrom = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)

/** One booking page: how long, when, where, and what the guest is asked. */
export function TypePage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const id = params.id ?? 'new'
  const isNew = id === 'new'
  const { host, loading: hostLoading } = useMyHost()
  const base = usePublicBase()
  const existing = useCollection(app, 'eventTypes', { where: { id: isNew ? '' : id }, limit: 1 })
  const save = useAction(app, 'saveEventType')
  const remove = useAction(app, 'deleteEventType')
  const [draft, setDraft] = useState<Draft | null>(isNew ? blank() : null)
  const [slugTouched, setSlugTouched] = useState(!isNew)
  const [asking, setAsking] = useState(false)

  const record = existing.items[0] as (Partial<Draft> & { id: string; place?: string | null; description?: string | null }) | undefined
  useEffect(() => {
    if (isNew || draft || !record) return
    setDraft({ ...blank(), ...record, description: record.description ?? '', place: record.place ?? '', questions: record.questions ?? [], hours: record.hours ?? defaultHours(), active: record.active ?? true })
  }, [isNew, draft, record])

  const crumbs = [{ label: t('yourPages'), path: '/' }]
  if (hostLoading || (!isNew && existing.loading)) return <Page title={t('appName')} breadcrumbs={crumbs}><Skeleton lines={6} /></Page>
  if (!host) return <Page title={t('appName')}><EmptyState title={t('welcomeTitle')} description={t('welcomeText')} icon="calendar" /></Page>
  if (!draft) return <Page title={t('appName')} breadcrumbs={crumbs}><EmptyState title={t('errorNotFound')} icon="calendar" /></Page>

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const slugError = draft.slug && !SLUG.test(draft.slug) ? t('slugRule') : undefined
  const ready = Boolean(draft.title.trim() && SLUG.test(draft.slug) && hoursValid(draft.hours) && questionsValid(draft.questions) && (draft.location !== 'place' || draft.place.trim()))
  const link = base && record?.active && draft.active && record.slug === draft.slug ? `${base.replace(/\/$/, '')}/b/${host.handle}/${draft.slug}` : null
  const options = (values: number[], label: (n: number) => string) => values.map((n) => ({ value: String(n), label: label(n) }))
  const minutes = (n: number) => (n === 0 ? t('none') : minutesLabel(n, locale))
  const days = (n: number) => new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(n)

  const submit = async () => {
    if (!ready) return
    const ok = await attempt(t, () =>
      save.run({
        ...(isNew ? {} : { id }),
        title: draft.title.trim(),
        slug: draft.slug,
        description: draft.description.trim() || null,
        duration: draft.duration,
        bufferBefore: draft.bufferBefore,
        bufferAfter: draft.bufferAfter,
        notice: draft.notice,
        horizon: draft.horizon,
        step: draft.step,
        hours: draft.hours,
        location: draft.location,
        place: draft.location === 'place' ? draft.place.trim() : null,
        questions: draft.questions.map((q) => ({ ...q, label: q.label.trim() })),
        reminder: draft.reminder,
        active: draft.active,
        color: draft.color ?? null,
      }),
    )
    if (ok) {
      void notify({ message: t('saved'), tone: 'success' })
      navigate('/')
    }
  }

  const confirmDelete = async () => {
    setAsking(false)
    if (await attempt(t, () => remove.run({ id }))) navigate('/')
  }

  return (
    <Page
      title={isNew ? t('newType') : draft.title}
      breadcrumbs={crumbs}
      actions={link ? <Button variant="secondary" icon="copy" copy={link}>{t('copyLink')}</Button> : undefined}
    >
      <Stack gap="xl">
        {!host.calendar ? <Banner tone="warning">{t('noCalendarText')}</Banner> : null}
        <Section title={t('basics')}>
          <Stack gap="md">
            <TextField label={t('title')} size="lg" required value={draft.title} onChange={(title) => set({ title, ...(slugTouched ? {} : { slug: slugFrom(title) }) })} />
            <TextField
              label={t('slug')}
              value={draft.slug}
              required
              error={slugError}
              description={`${base ? base.replace(/^https?:\/\//, '').replace(/\/$/, '') : ''}/b/${host.handle}/${draft.slug || '…'}`}
              onChange={(slug) => {
                setSlugTouched(true)
                set({ slug: slug.toLowerCase() })
              }}
            />
            <TextField label={t('description')} multiline value={draft.description} description={t('descriptionHint')} onChange={(description) => set({ description })} />
            <Switch label={t('activeLabel')} description={t('activeHint')} checked={draft.active} onChange={(active) => set({ active })} />
          </Stack>
        </Section>
        <Section title={t('lengthAndPlace')}>
          <Stack gap="md">
            <Grid columns={2} gap="md">
              <Select label={t('duration')} value={String(draft.duration)} options={options(DURATIONS, (n) => minutesLabel(n, locale))} onChange={(v) => set({ duration: Number(v) })} />
              <Select label={t('step')} value={String(draft.step)} options={options(STEPS, (n) => t('every', { time: minutesLabel(n, locale) }))} onChange={(v) => set({ step: Number(v) })} />
            </Grid>
            <SegmentedControl
              label={t('location')}
              value={draft.location}
              options={[
                { value: 'video', label: t('locationVideo') },
                { value: 'phone', label: t('locationPhone') },
                { value: 'place', label: t('locationPlace') },
              ]}
              onChange={(v) => set({ location: v as Location })}
            />
            {draft.location === 'place' ? <TextField label={t('placeLabel')} multiline required value={draft.place} onChange={(place) => set({ place })} /> : null}
          </Stack>
        </Section>
        <Section title={t('availability')} description={t('availabilityHint', { zone: host.timeZone ?? 'UTC' })}>
          <Stack gap="lg">
            <HoursEditor value={draft.hours} onChange={(hours) => set({ hours })} />
            <Grid columns={2} gap="md">
              <Select label={t('bufferBefore')} value={String(draft.bufferBefore)} options={options(BUFFERS, minutes)} onChange={(v) => set({ bufferBefore: Number(v) })} />
              <Select label={t('bufferAfter')} value={String(draft.bufferAfter)} options={options(BUFFERS, minutes)} onChange={(v) => set({ bufferAfter: Number(v) })} />
              <Select label={t('notice')} value={String(draft.notice)} options={options(NOTICE, minutes)} onChange={(v) => set({ notice: Number(v) })} />
              <Select label={t('horizon')} value={String(draft.horizon)} options={options(HORIZON, days)} onChange={(v) => set({ horizon: Number(v) })} />
            </Grid>
          </Stack>
        </Section>
        <Section title={t('questionsTitle')} description={t('questionsHint')}>
          <QuestionsEditor value={draft.questions} onChange={(questions) => set({ questions })} />
        </Section>
        <Section title={t('reminderTitle')}>
          <Select label={t('reminder')} value={String(draft.reminder)} options={options(REMINDER, (n) => (n === 0 ? t('noReminder') : t('before', { time: minutesLabel(n, locale) })))} onChange={(v) => set({ reminder: Number(v) })} />
        </Section>
        <Stack direction="horizontal" justify="between" wrap>
          <Button variant="primary" disabled={!ready} loading={save.loading} onPress={() => void submit()}>{t('save')}</Button>
          {!isNew ? <Button variant="danger" onPress={() => setAsking(true)}>{t('deleteType')}</Button> : null}
        </Stack>
      </Stack>
      <Dialog
        open={asking}
        title={t('deleteType')}
        description={t('deleteTypeConfirm')}
        size="sm"
        onClose={() => setAsking(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setAsking(false)}>{t('keep')}</Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void confirmDelete()}>{t('deleteType')}</Button>
          </>
        }
      />
    </Page>
  )
}
