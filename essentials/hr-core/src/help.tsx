import { Popover, Stack, Text } from '@openbase/app-sdk/ui'
import { useT, type Key } from './i18n'

/** The areas HR sets up, each with when it is needed and when to skip it; the setup checklist and the sections' help say the same. */
export type Area =
  | 'legalEntities'
  | 'locations'
  | 'teams'
  | 'hrTeams'
  | 'jobTitles'
  | 'jobCatalog'
  | 'costCenters'
  | 'templates'
  | 'companyDays'
  | 'reminders'
  | 'retention'
  | 'genderFigures'
  | 'accessEnd'
  | 'workspaceTeams'
  | 'workspaceGroups'
  | 'appAccess'
  | 'fields'
  | 'people'
  | 'representation'

/** What a term means, for the areas whose name alone does not say it. */
const TERMS: Partial<Record<Area, Key>> = { companyDays: 'term_companyDay', templates: 'term_template', jobTitles: 'term_jobTitle' }

export const needOf = (area: Area): Key => `need_${area}`
export const skipOf = (area: Area): Key => `skip_${area}`

/**
 * In-product help in an HR person's words (Till, 2026-12-09), as HR Time has it: what the thing is, when you need it
 * and when not, one press away so the page stays short.
 */
export function Help({ area }: { area: Area }) {
  const { t } = useT()
  const term = TERMS[area]
  return (
    <Popover label={t('help')} variant="ghost" size="sm" width="md">
      <Stack gap="sm">
        {term ? <Text>{t(term)}</Text> : null}
        <Text>{t(needOf(area))}</Text>
        <Text>{t(skipOf(area))}</Text>
      </Stack>
    </Popover>
  )
}

/** The one sentence a page or tab starts with, and its help beside it. */
export function Intro({ text, area }: { text: string; area: Area }) {
  return (
    <Stack direction="horizontal" gap="sm" align="start" justify="between">
      <Stack grow>
        <Text tone="muted">{text}</Text>
      </Stack>
      <Help area={area} />
    </Stack>
  )
}
