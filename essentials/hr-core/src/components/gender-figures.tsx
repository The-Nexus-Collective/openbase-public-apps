import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Section, Select } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEFAULT_MIN_GROUP, MIN_GROUP_CEILING, MIN_GROUP_FLOOR } from '../../shared/gender-figures'
import { attempt } from '../hr'
import { pluralKey, useT } from '../i18n'
import { Help } from '../help'

const CHOICES = [3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 50].filter((n) => n >= MIN_GROUP_FLOOR && n <= MIN_GROUP_CEILING)

/** The fewest people of one gender a count by gender shows to other apps; HR of the workspace sets it. */
export function GenderFigures() {
  const { t, lang } = useT()
  const settings = useCollection(app, 'figureSettings', { limit: 1 })
  const save = useAction(app, 'saveFigureSettings')
  const current = settings.items[0]?.minGroupSize ?? DEFAULT_MIN_GROUP
  const choices = CHOICES.includes(current) ? CHOICES : [...CHOICES, current].sort((a, b) => a - b)
  return (
    <Section title={t('genderFigures')} description={t('genderFiguresHint', { n: DEFAULT_MIN_GROUP })} actions={<Help area="genderFigures" />}>
      <Select
        label={t('minGroupSize')}
        value={String(current)}
        options={choices.map((n) => ({ value: String(n), label: t(pluralKey(lang, 'minGroupSizeValue', n), { n }) }))}
        onChange={(v) => void attempt(() => save.run({ minGroupSize: Number(v) }))}
      />
    </Section>
  )
}
