import { Popover, Stack, Text } from '@openbase/app-sdk/ui'
import type { Key } from '../shared/strings'
import { useT } from './i18n'

/**
 * In-product help in an HR person's words (Till, 2026-12-09): every page and term says what it is, when you need it
 * and when not. A labelled popover, so the page stays short and the answer is one press away.
 */
export function Help({ label, texts }: { label: Key; texts: Key[] }) {
  const { t } = useT()
  return (
    <Popover label={t(label)} variant="ghost" size="sm" width="md">
      <Stack gap="sm">
        {texts.map((k) => (
          <Text key={k}>{t(k)}</Text>
        ))}
      </Stack>
    </Popover>
  )
}
