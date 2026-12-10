import { useState } from 'react'
import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Stack, Text } from '@openbase/app-sdk/ui'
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
function AboutContent() {
  const { t } = useT()
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { limit: 500 })
  const entities = listed.data?.items ?? []
  return (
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
              ...(entities.some((e) => e.country === 'DE') ? [{ key: 'breaks', label: t('set_de_time_autoBreaks'), width: 'sm' as const }] : []),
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
                // A German setting: a legal entity in another country has no such choice.
                breaks: e.country !== 'DE' ? '–' : values['de.time.autoBreaks'] === true ? t('yes') : t('no'),
                agreement: mine?.reference ?? '',
              }
            })}
          />
        </Stack>
      )}
    </Stack>
  )
}

/**
 * Information only, so no page of its own (Till, 2026-12-09): a labelled button in the header of My time, for
 * everyone it is about, and of Settings for HR. `initiallyOpen` serves old links to `/about`.
 */
export function AboutButton({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const { t } = useT()
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <>
      <Button variant="ghost" icon="eye" onPress={() => setOpen(true)}>
        {t('aboutLink')}
      </Button>
      {open && (
        <Dialog open title={t('about')} description={t('aboutHint')} size="lg" onClose={() => setOpen(false)}>
          <AboutContent />
        </Dialog>
      )}
    </>
  )
}
