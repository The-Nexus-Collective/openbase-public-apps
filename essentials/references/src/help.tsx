import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Popover, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Key } from '../shared/strings'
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

/** Whether HR Core has people HR References can write for; null while it loads or for anyone but HR. */
export function usePeopleReady(hr: boolean): boolean | null {
  const ready = useReadAction<{ people: boolean }>(app, 'peopleReady', hr ? {} : null, { collections: [] })
  return hr && ready.data ? ready.data.people : null
}

/**
 * A button that says what to do in HR Core: the SDK has no link to another app or its store page, so the app says
 * where instead of going there.
 */
export function HowButton({ title, label, text, variant }: { title: Key; label: Key; text: Key; variant: 'primary' | 'secondary' }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant={variant} icon="info" onPress={() => setOpen(true)}>
        {t(label)}
      </Button>
      <Dialog
        open={open}
        title={t(title)}
        description={t(text)}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onPress={() => setOpen(false)}>
            {t('close')}
          </Button>
        }
      />
    </>
  )
}

/** In place of an empty list while HR Core has no people: why, and where to add them. */
export function NoPeople() {
  const { t } = useT()
  return (
    <Stack gap="sm" align="center">
      <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
      <HowButton variant="primary" title="setup_people" label="noPeopleHow" text="setup_people_where" />
    </Stack>
  )
}
