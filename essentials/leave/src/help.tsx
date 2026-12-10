import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Badge, Button, Card, Dialog, Heading, Stack, Text } from '@openbase/app-sdk/ui'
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

/** One step of the setup: done or open, when one needs it and when not, and where it is set. */
export type SetupStep = { id: string; title: Key; need: Key; skip: Key; done: boolean; path: string }

/**
 * What HR sets up, in order, each with when it is needed and when to skip it, and an "Open" to its place (Till,
 * 2026-12-09). On Settings until HR marks the setup done; `finishSetup` keeps that for everyone. The same card as
 * HR Time, HR Core and HR Onboarding.
 */
export function SetupChecklist({ steps, onOpen }: { steps: SetupStep[]; onOpen: (path: string) => void }) {
  const { t } = useT()
  const finish = useAction(app, 'finishSetup')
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
            <Button variant="secondary" size="sm" onPress={() => onOpen(s.path)}>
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
    </Card>
  )
}
