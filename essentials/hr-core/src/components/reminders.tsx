import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, List, ListItem, PeopleField, Section, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { PRIVATE_DATES, REMINDER_DATES, YEARLY_DATES, type ReminderDate } from '../../shared/reminders'
import { attempt, formatDate } from '../hr'
import { pluralKey, useT, type Language, type T } from '../i18n'
import { Help } from '../help'

export type ReminderRow = {
  id: string
  title: string
  note: string | null
  about: ReminderDate
  date: string | null
  field: string | null
  daysBefore: number
  yearly: boolean
  toHr: boolean
  toManager: boolean
  toPerson: boolean
  people: string[]
  done: boolean
  everyone: boolean
  next: { date: string; sendOn: string; years: number | null } | null
}

type Automatic = { kind: 'contractEnd' | 'probationEnd' | 'workPermit'; date: string; sendOn: string[] }
type Listed = { reminders: ReminderRow[]; automatic: Automatic[]; fields: { key: string; label: string }[] }

/** Days before or after, in words: "3 days before", "on the day", "1 week after". */
function offsetText(days: number, t: T, lang: Language): string {
  if (days === 0) return t('onTheDay')
  const n = Math.abs(days)
  return t(pluralKey(lang, days > 0 ? 'daysBefore' : 'daysAfter', n), { n })
}

function aboutText(r: Pick<ReminderRow, 'about' | 'field'>, t: T, fields: Listed['fields']): string {
  if (r.about === 'field') return fields.find((f) => f.key === r.field)?.label ?? t('about_field')
  return t(`about_${r.about}`)
}

/**
 * The reminders of one person, or with no person the ones for everyone: what
 * comes next, who hears of it, and the ones HR Core sends by itself.
 */
export function Reminders({ employee, privateDates }: { employee: string | null; privateDates: boolean }) {
  const { t, locale, lang } = useT()
  const { data, loading } = useReadAction<Listed>(app, 'listReminders', employee ? { employee } : {}, { collections: ['reminders', 'employments', 'personalDetails'] })
  const remove = useAction(app, 'deleteReminder')
  const save = useAction(app, 'saveReminder')
  const [open, setOpen] = useState<ReminderRow | 'new' | null>(null)
  const rows = data?.reminders ?? []
  const fields = data?.fields ?? []
  const recipients = (r: ReminderRow) =>
    [r.toHr ? t('to_hr') : null, r.toManager ? t('to_manager') : null, r.toPerson ? t('to_person') : null, r.people.length ? t('to_people', { n: r.people.length }) : null].filter(Boolean).join(', ')
  return (
    <Stack gap="lg">
      <Section
        title={employee ? t('reminders') : t('remindersForEveryone')}
        description={employee ? t('remindersHint') : t('remindersForEveryoneHint')}
        actions={
          <Stack direction="horizontal" gap="sm" align="center">
            {employee ? null : <Help area="reminders" />}
            <Button icon="add" onPress={() => setOpen('new')}>
              {t('newReminder')}
            </Button>
          </Stack>
        }
      >
        {rows.length ? (
          <List>
            {rows.map((r) => (
              <ListItem
                key={r.id}
                icon="bell"
                title={r.title}
                subtitle={[r.about === 'date' ? formatDate(r.date, locale) : `${offsetText(r.daysBefore, t, lang)} · ${aboutText(r, t, fields)}`, recipients(r)].filter(Boolean).join(' · ')}
                meta={r.next && !r.done ? t('nextOn', { date: formatDate(r.next.sendOn, locale) }) : undefined}
                {...(r.everyone && employee
                  ? { caption: t('forEveryone') }
                  : {
                      done: r.done,
                      onDoneChange: (done: boolean) => void attempt(() => save.run({ reminder: r.id, done })),
                      onPress: () => setOpen(r),
                      menu: [{ id: 'delete', label: t('delete'), icon: 'trash' as const, tone: 'danger' as const }],
                      onMenuSelect: () => void attempt(() => remove.run({ reminder: r.id })),
                    })}
              />
            ))}
          </List>
        ) : loading ? null : (
          <EmptyState icon="bell" title={t('noReminders')} description={employee ? t('noRemindersHint') : t('noRulesHint')} />
        )}
      </Section>
      {employee && data?.automatic.length ? (
        <Section title={t('automaticReminders')} description={t('automaticRemindersHint')}>
          <List>
            {data.automatic.map((a) => (
              <ListItem
                key={a.kind}
                icon="clock"
                title={`${t(`about_${a.kind}`)}: ${formatDate(a.date, locale)}`}
                subtitle={a.kind === 'workPermit' ? t('to_hr') : `${t('to_hr')}, ${t('to_manager')}`}
                meta={a.sendOn.map((d) => formatDate(d, locale)).join(', ')}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <ReminderDialog open={open} employee={employee} privateDates={privateDates} fields={fields} onClose={() => setOpen(null)} />
    </Stack>
  )
}

function ReminderDialog({ open, employee, privateDates, fields, onClose }: { open: ReminderRow | 'new' | null; employee: string | null; privateDates: boolean; fields: Listed['fields']; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveReminder')
  const existing = open && open !== 'new' ? open : null
  const blank = { title: '', note: '', about: (employee ? 'date' : 'anniversary') as ReminderDate, date: '', field: '', days: '7', when: 'before' as 'before' | 'after' | 'on', yearly: false, toHr: true, toManager: false, toPerson: false, people: [] as string[] }
  const [form, setForm] = useState(blank)
  useEffect(() => {
    if (!existing) return setForm(blank)
    const d = existing.daysBefore
    setForm({
      title: existing.title,
      note: existing.note ?? '',
      about: existing.about,
      date: existing.date ?? '',
      field: existing.field ?? '',
      days: String(Math.abs(d) || 7),
      when: d === 0 ? 'on' : d > 0 ? 'before' : 'after',
      yearly: existing.yearly,
      toHr: existing.toHr,
      toManager: existing.toManager,
      toPerson: existing.toPerson,
      people: existing.people,
    })
    // Filled when another reminder is opened, not on every live update of the open one.
  }, [open === null ? null : (existing?.id ?? 'new')])
  const set = <K extends keyof typeof form>(k: K) => (v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))
  const choices = REMINDER_DATES.filter((d) => (employee || d !== 'date') && (privateDates || !PRIVATE_DATES.includes(d)) && (d !== 'field' || fields.length))
  const daysBefore = form.about === 'date' || form.when === 'on' ? 0 : (form.when === 'before' ? 1 : -1) * Math.max(0, Math.round(Number(form.days) || 0))
  const ready = Boolean(form.title.trim()) && (form.about !== 'date' || Boolean(form.date)) && (form.about !== 'field' || Boolean(form.field)) && (form.toHr || form.toManager || form.toPerson || form.people.length > 0)
  const isPrivate = PRIVATE_DATES.includes(form.about)
  async function submit() {
    const ok = await attempt(() =>
      save.run({
        ...(existing ? { reminder: existing.id } : { employee }),
        title: form.title.trim(),
        note: form.note.trim() || null,
        about: form.about,
        date: form.about === 'date' ? form.date : null,
        field: form.about === 'field' ? form.field : null,
        daysBefore,
        yearly: YEARLY_DATES.includes(form.about) || form.yearly,
        toHr: form.toHr,
        toManager: form.toManager,
        toPerson: form.toPerson,
        people: form.people,
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open !== null}
      size="sm"
      title={existing ? existing.title : t('newReminder')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!ready} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('reminderTitle')} value={form.title} placeholder={t('reminderExample')} onChange={set('title')} required />
          <Select label={t('remindAbout')} value={form.about} options={choices.map((d) => ({ value: d, label: t(`about_${d}`) }))} onChange={(v) => set('about')(v as ReminderDate)} />
          {form.about === 'field' ? <Select label={t('dateField')} value={form.field} options={fields.map((f) => ({ value: f.key, label: f.label }))} onChange={set('field')} /> : null}
          {form.about === 'date' ? (
            <TextField label={t('date')} type="date" value={form.date} onChange={set('date')} required />
          ) : (
            <Stack direction="horizontal" gap="sm">
              {form.when === 'on' ? null : <TextField label={t('days')} type="number" min="1" max="365" step="1" value={form.days} onChange={set('days')} />}
              <Select
                label={t('when')}
                value={form.when}
                options={[
                  { value: 'before', label: t('before') },
                  { value: 'on', label: t('onTheDay') },
                  { value: 'after', label: t('after') },
                ]}
                onChange={(v) => set('when')(v as 'before' | 'after' | 'on')}
              />
            </Stack>
          )}
          {YEARLY_DATES.includes(form.about) ? <Text tone="muted">{t('comesEveryYear')}</Text> : <Switch label={t('everyYear')} checked={form.yearly} onChange={set('yearly')} />}
          <Stack gap="xs">
            <Text weight="medium">{t('remindWho')}</Text>
            <Checkbox label={t('to_hr')} checked={form.toHr} onChange={set('toHr')} />
            <Checkbox label={t('to_manager')} checked={form.toManager} onChange={set('toManager')} />
            <Checkbox label={t('to_person')} checked={form.toPerson} onChange={set('toPerson')} />
          </Stack>
          <PeopleField label={t('alsoTo')} value={form.people} onChange={set('people')} />
          {isPrivate ? <Text tone="muted">{t(form.about === 'birthday' ? 'birthdayReminderHint' : 'permitReminderHint')}</Text> : null}
          <TextField label={t('note')} value={form.note} multiline onChange={set('note')} />
        </Stack>
      </Form>
    </Dialog>
  )
}
