import { useState } from 'react'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, Stack, Table, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Key } from '../shared/strings'
import { useT } from './i18n'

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

/** One step of the setup: done or open, required or optional, and where it is set. */
export type SetupStep = { id: string; title: Key; why: Key; done: boolean; optional: boolean; path: string }

/** Whether the signed-in person hid the setup checklist, and how to change that. */
export function useChecklistHidden(): { hidden: boolean; ready: boolean; setHidden: (hidden: boolean) => Promise<void> } {
  const { user } = useMe(app)
  const prefs = useCollection(app, 'prefs', { where: { person: user?.id ?? '' }, limit: 1 })
  const record = prefs.items[0] ?? null
  return {
    hidden: record?.setupHidden === true,
    ready: Boolean(user) && !prefs.loading,
    setHidden: async (hidden) => {
      if (record) await prefs.update(record.id, { setupHidden: hidden })
      else if (user) await prefs.insert({ person: user.id, setupHidden: hidden })
    },
  }
}

/** What HR sets up, in order, with what they may skip; at the top of Settings until it is done or HR hides it. */
export function SetupChecklist({ steps, onOpen, onHide }: { steps: SetupStep[]; onOpen: (path: string) => void; onHide: () => void }) {
  const { t } = useT()
  const done = steps.filter((s) => s.done).length
  const state = (s: SetupStep) => t(s.done ? 'setupDone' : s.optional ? 'setupOptional' : 'setupOpen')
  return (
    <Card padding="md">
      <Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="center" gap="sm">
          <Stack gap="xs">
            <Text weight="semibold">{t('setupTitle')}</Text>
            <Text tone="muted" size="sm">
              {t('setupProgress', { done: String(done), total: String(steps.length) })}
            </Text>
          </Stack>
          <Button variant="ghost" size="sm" icon="x" onPress={onHide}>
            {t('setupHide')}
          </Button>
        </Stack>
        <Text size="sm">{t('setupIntro')}</Text>
        <Table
          columns={[
            { key: 'n', label: '#', width: 'sm' },
            { key: 'title', label: t('setupStep'), wrap: true },
            { key: 'why', label: '', type: 'subtitle' },
            { key: 'state', label: t('state'), type: 'badge', width: 'sm', tones: { [t('setupDone')]: 'success', [t('setupOpen')]: 'warning', [t('setupOptional')]: 'neutral' } },
          ]}
          rows={steps.map((s, i) => ({ id: s.id, n: String(i + 1), title: t(s.title), why: t(s.why), state: state(s) }))}
          onRowPress={(id) => {
            const step = steps.find((s) => s.id === id)
            if (step) onOpen(step.path)
          }}
        />
      </Stack>
    </Card>
  )
}
