import type { ImportMappingShown } from '@openbase/app-sdk/import/ui'
import { Section, Text } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'

/**
 * The columns of the file no field takes, so HR sees what stays behind (Personio's own id, a custom attribute). It
 * reads the mapping the import screen shows, so it follows HR's changes before the dry run saves them (OPEN-384).
 */
export function ImportLeft({ run, shown }: { run: string; shown: ImportMappingShown | null }) {
  const { t } = useT()
  if (!shown || shown.run !== run || !['ready', 'checked', 'stopped'].includes(shown.state)) return null
  return (
    <Section title={t('importLeft')} description={t('importLeftHint')}>
      <Text>{shown.unused.length ? shown.unused.join(' · ') : t('importLeftNone')}</Text>
    </Section>
  )
}
