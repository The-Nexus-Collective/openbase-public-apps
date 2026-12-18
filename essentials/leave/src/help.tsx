import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Dialog, EmptyState, Heading, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Key } from '../shared/strings'
import { attempt, useT } from './i18n'

/** A term and what it means to an HR person: what it is, when one needs it, when not, and an example. */
export type Term = { term: Key; text: Key }

/**
 * The terms of one section, behind an info button at its heading. A dialog, not a tooltip or popover: it opens on a
 * tap, scrolls when the terms are many, and is a sheet on a phone.
 */
export function Help({ topic, terms }: { topic: string; terms: Term[] }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" icon="info" label={t('helpAbout', { topic })} onPress={() => setOpen(true)} />
      <Dialog
        open={open}
        title={topic}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onPress={() => setOpen(false)}>
            {t('close')}
          </Button>
        }
      >
        <Stack gap="md">
          {terms.map((x) => (
            <Stack key={x.term} gap="xs">
              <Text weight="semibold">{t(x.term)}</Text>
              <Text>{t(x.text)}</Text>
            </Stack>
          ))}
        </Stack>
      </Dialog>
    </>
  )
}

/**
 * One step of the setup: done or open, when one needs it and when not, and where it is set: a path of HR Leave, or
 * `where`, what to do in another app. The SDK has no link to another app or its store page, so such a step's button
 * says where instead of going there.
 */
export type SetupStep = { id: string; title: Key; need: Key; skip: Key; done: boolean; path: string; where?: Key }

/** What to do in another app, behind a step's button, since an app cannot open another app's page. */
function Where({ title, text, onClose }: { title: Key; text: Key | null; onClose: () => void }) {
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

/** Whether HR Core has people HR Leave can count for; null while it loads or for anyone but HR. */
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

/**
 * What HR sets up, in order, each with when it is needed and when to skip it, and an "Open" to its place (Till,
 * 2026-12-09). On Settings until HR marks the setup done; `finishSetup` keeps that for everyone. The same card as
 * HR Time, HR Core and HR Onboarding.
 */
export function SetupChecklist({ steps, onOpen }: { steps: SetupStep[]; onOpen: (path: string) => void }) {
  const { t } = useT()
  const finish = useAction(app, 'finishSetup')
  const [where, setWhere] = useState<SetupStep | null>(null)
  const done = steps.filter((s) => s.done).length
  return (
    <Card padding="lg">
      <Stack gap="md">
        <Stack direction="horizontal" align="center" justify="between" wrap>
          <Heading level={3}>{t('setupTitle')}</Heading>
          <Text tone="muted">{t('setupProgress', { done: String(done), total: String(steps.length) })}</Text>
        </Stack>
        <Text>{t('setupIntro')}</Text>
        {steps.map((s, i) => (
          <Stack key={s.id} direction="horizontal" align="start" justify="between" gap="md" wrap>
            <Stack gap="xs" grow>
              <Stack direction="horizontal" gap="sm" align="center" wrap>
                <Badge tone={s.done ? 'success' : 'neutral'}>{t(s.done ? 'stepDone' : 'stepOpen')}</Badge>
                <Text weight="medium">{`${i + 1}. ${t(s.title)}`}</Text>
              </Stack>
              <Text tone="muted" size="sm">{t(s.need)}</Text>
              <Text tone="muted" size="sm">{t(s.skip)}</Text>
            </Stack>
            <Button variant="secondary" size="sm" onPress={() => (s.where ? setWhere(s) : onOpen(s.path))}>
              {t('setupOpen')}
            </Button>
          </Stack>
        ))}
        <Stack direction="horizontal" justify="end">
          <Button variant="primary" icon="check" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: true }))}>
            {t('setupFinish')}
          </Button>
        </Stack>
      </Stack>
      <Where title={where?.title ?? 'setupTitle'} text={where?.where ?? null} onClose={() => setWhere(null)} />
    </Card>
  )
}
