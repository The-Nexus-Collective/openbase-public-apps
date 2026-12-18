import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Popover, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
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

/** What to do in another app, behind a button: the SDK has no link to another app or its store page. */
export function Where({ title, text, onClose }: { title: Key; text: Key | null; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog
      open={text !== null}
      title={t(title)}
      description={text ? t(text) : undefined}
      onClose={onClose}
      actions={
        <Button variant="secondary" onPress={onClose}>
          {t('close')}
        </Button>
      }
    />
  )
}

/** Whether HR Core has people HR Time can record for; null while it loads or for anyone but HR. */
export function usePeopleReady(hr: boolean): boolean | null {
  const ready = useReadAction<{ people: boolean }>(app, 'peopleReady', hr ? {} : null, { collections: [] })
  return hr && ready.data ? ready.data.people : null
}

/** In place of an empty table while HR Core has no people: why, and where to add them. */
export function NoPeople() {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <Stack gap="sm" align="center">
      <EmptyState icon="users" title={t('noPeople')} description={t('noPeopleHint')} />
      <Button variant="primary" icon="info" onPress={() => setOpen(true)}>
        {t('noPeopleHow')}
      </Button>
      <Where title="setup_people" text={open ? 'setup_people_where' : null} onClose={() => setOpen(false)} />
    </Stack>
  )
}
