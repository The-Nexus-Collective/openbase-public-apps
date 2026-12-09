import { Popover, Stack, Text } from '@openbase/app-sdk/ui'
import { useT } from './i18n'
import { termKeys, WHEN, type Term } from './terms'

/**
 * In-product help in an HR person's words (Till, 2026-12-09), as HR Time has it: a labelled popover next to what it
 * explains. Each term says what it is, when you need it and when not, with an example; several terms are listed under
 * their names.
 */
export function Help({ terms }: { terms: Term[] }) {
  const { t } = useT()
  const [first] = terms
  const label = terms.length > 1 ? 'helpTerms' : first && WHEN.has(first) ? 'helpWhen' : 'helpMeaning'
  return (
    <Popover label={t(label)} variant="ghost" size="sm" width="md">
      <Stack gap="md">
        {terms.map((term) => {
          const [name, text, example] = termKeys(term).map((k) => t(k))
          return (
            <Stack key={term} gap="xs">
              {terms.length > 1 && <Text weight="semibold">{name}</Text>}
              <Text>{text}</Text>
              <Text tone="muted">{example}</Text>
            </Stack>
          )
        })}
      </Stack>
    </Popover>
  )
}
