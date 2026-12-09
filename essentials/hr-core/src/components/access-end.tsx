import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Banner, Button, Section, Select, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, usePersonZone } from '../hr'
import { useT } from '../i18n'
import { Help } from '../help'

const DELAYS = [0, 1, 2, 3, 5, 7, 14, 21, 30]

/** Settings: how many days after the last working day a person's Openbase access ends (ADR 0063, Q19). */
export function AccessEndSettings() {
  const { t } = useT()
  const settings = useCollection(app, 'accessSettings', { limit: 1 })
  const save = useAction(app, 'saveAccessSettings')
  const current = settings.items[0]?.endDelayDays ?? 0
  const choices = DELAYS.includes(current) ? DELAYS : [...DELAYS, current].sort((a, b) => a - b)
  return (
    <Section title={t('accessEnd')} description={t('accessEndHint')} actions={<Help area="accessEnd" />}>
      <Select
        label={t('accessEndDelay')}
        value={String(current)}
        options={choices.map((n) => ({ value: String(n), label: n === 0 ? t('accessEndDayAfter') : t('accessEndDaysAfter', { n }) }))}
        onChange={(v) => void attempt(() => save.run({ endDelayDays: Number(v) }))}
      />
    </Section>
  )
}

type Person = { id: string; accessEndsAt?: string | null; accessEndStatus?: 'ending' | 'held' | 'ended' | null }

/** On the person page: when their Openbase access ends, and confirming an end the workspace holds for a second HR person. */
export function AccessEndBanner({ person, hr }: { person: Person; hr: boolean }) {
  const { t, locale } = useT()
  const confirm = useAction<{ results: { employee: string; status: string }[] }>(app, 'confirmAccessEnds')
  const timeZone = usePersonZone(person.id)
  if (!person.accessEndStatus || !person.accessEndsAt) return null
  // The end is the start of a day where the person works; that day is what HR reads.
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).format(new Date(person.accessEndsAt))
  if (person.accessEndStatus === 'ended') return <Banner tone="info">{t('accessEnded', { date })}</Banner>
  if (person.accessEndStatus === 'ending') return <Banner tone="info">{t('accessEnds', { date })}</Banner>
  async function run() {
    const out: { r?: { results: { status: string }[] } } = {}
    await attempt(async () => {
      out.r = await confirm.run({ employees: [person.id] })
    })
    const status = out.r?.results[0]?.status
    if (status === 'not_allowed' || status === 'too_early') void notify({ message: t('accessEndNotYours'), tone: 'warning' })
  }
  return (
    <Banner tone="warning" title={t('accessEndHeld', { date })}>
      {t('accessEndHeldHint')}
      {hr ? (
        <Button onPress={() => void run()} loading={confirm.loading}>
          {t('accessEndConfirm')}
        </Button>
      ) : null}
    </Banner>
  )
}
