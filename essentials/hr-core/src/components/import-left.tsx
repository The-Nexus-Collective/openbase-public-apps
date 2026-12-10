import { useReadAction } from '@openbase/app-sdk/react'
import { Section, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT } from '../i18n'

type Status = { state: string; columns: string[]; mapping: Record<string, number> }

/** The columns of the file no field takes, so HR sees what stays behind (Personio's own id, a custom attribute). */
export function ImportLeft({ run }: { run: string }) {
  const { t } = useT()
  const status = useReadAction<Status>(app, 'importStatus', { run, limit: 1 }, { collections: ['importRuns'] })
  const s = status.data
  if (!s || !['ready', 'checked', 'stopped'].includes(s.state)) return null
  const used = new Set(Object.values(s.mapping))
  const left = s.columns.filter((c, i) => c && !used.has(i))
  return (
    <Section title={t('importLeft')} description={t('importLeftHint')}>
      <Text>{left.length ? left.join(' · ') : t('importLeftNone')}</Text>
    </Section>
  )
}
