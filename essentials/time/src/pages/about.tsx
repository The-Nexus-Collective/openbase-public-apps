import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Page, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { today } from '../../shared/day'
import type { LegalEntity } from '../../shared/hr'
import { settingsOn } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import { useT } from '../i18n'
import { Table } from '../table'

type Entity = LegalEntity & { timeZone: string; rules: 'reviewed' | 'not-reviewed' | 'no-rules' | 'no-country' }
const RULES_TEXT: Record<Entity['rules'], Key> = { reviewed: 'rulesReviewed', 'not-reviewed': 'rulesNotReviewed', 'no-rules': 'rulesNone', 'no-country': 'rulesNoCountry' }

/** What Time records and who sees it, per legal entity with the agreements it follows (G11, G12): for everyone, works councils included. */
export function AboutPage() {
  const { t } = useT()
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { limit: 500 })
  const entities = listed.data?.items ?? []
  return (
    <Page title={t('about')} icon="info">
      <Stack gap="md">
        <Text>{t('aboutIntro')}</Text>
        <Text>{t('aboutWho')}</Text>
        <Text>{t('aboutKeep')}</Text>
        {entities.length > 0 && (
          <Stack gap="sm">
            <Text weight="medium">{t('aboutEntities')}</Text>
            <Table
              columns={[
                { key: 'name', label: t('legalEntity') },
                { key: 'rules', label: t('rules') },
                { key: 'live', label: t('livePresence'), width: 'sm' },
                { key: 'breaks', label: t('set_de_time_autoBreaks'), width: 'sm' },
                { key: 'agreement', label: t('agreement') },
              ]}
              rows={entities.map((e) => {
                const day = today(e.timeZone)
                const mine = rows.filter((r) => r.legalEntity === e.ref && r.validFrom <= day).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]
                const values = (mine?.values as Record<string, unknown> | null) ?? {}
                return {
                  id: e.ref,
                  name: e.name,
                  rules: t(RULES_TEXT[e.rules]),
                  live: settingsOn(rows, e.ref, day).livePresence ? t('yes') : t('no'),
                  breaks: values['de.time.autoBreaks'] === true ? t('yes') : t('no'),
                  agreement: mine?.reference ?? '',
                }
              })}
            />
          </Stack>
        )}
      </Stack>
    </Page>
  )
}
