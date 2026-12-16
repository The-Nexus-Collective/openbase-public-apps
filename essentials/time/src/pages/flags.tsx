import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, PersonSelect, Section, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { FLAG_KINDS, PACKS } from '../../rules/registry'
import type { Key } from '../../shared/strings'
import { attempt, countryName, formatDate, useAccess, useT } from '../i18n'
import { Confirm } from '../confirm'
import { Help } from '../help'
import { useToday } from '../day'
import { Table } from '../table'

const kindKey = (kind: string) => `flag_${kind.replace(/-/g, '_')}` as Key

/** The countries whose rules read a flag: all of them, or the ones named after the flag ("7-hour norm (Poland)"). */
function countriesOf(kind: string): string[] {
  const all = Object.keys(PACKS)
  const reading = all.filter((c) => PACKS[c as keyof typeof PACKS]?.flags.includes(kind))
  return reading.length === all.length ? [] : reading
}

function FlagDialog({ onClose }: { onClose: () => void }) {
  const { t, locale } = useT()
  const set = useAction(app, 'setFlag')
  const label = (k: string) => {
    const where = countriesOf(k).map((c) => countryName(c, locale))
    return where.length ? `${t(kindKey(k))} (${where.join(', ')})` : t(kindKey(k))
  }
  const kinds = FLAG_KINDS.map((k) => ({ value: k, label: label(k) })).sort((a, b) => a.label.localeCompare(b.label, locale))
  const [kind, setKind] = useState(kinds[0]?.value ?? '')
  const [person, setPerson] = useState('')
  const day = useToday('company')
  const [picked, setFrom] = useState<string | null>(null)
  const from = picked ?? day
  const [to, setTo] = useState('')
  async function submit() {
    if (await attempt(t, () => set.run({ person, kind, from, ...(to ? { to } : {}) }))) onClose()
  }
  return (
    <Dialog
      open
      title={t('addFlag')}
      description={t('flagsHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={set.loading} disabled={!person || !kind}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />
        <Select label={t('kind')} value={kind} options={kinds} onChange={setKind} />
        {kind === 'exempt-from-hour-records' ? (
          <Text size="sm" tone="muted">
            {t('flag_exempt_from_hour_records_hint')}
          </Text>
        ) : null}
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
          <TextField label={t('until')} type="date" value={to} min={from} onChange={setTo} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** HR's list of flags (T7): who falls under stricter rules, from when, never why. */
export function FlagsPage() {
  const { t, locale } = useT()
  const day = useToday('company')
  const { admin, loading } = useAccess()
  const [open, setOpen] = useState(false)
  const [ending, setEnding] = useState<string | null>(null)
  const end = useAction(app, 'endFlag')
  const { items } = useCollection(app, 'flags', { orderBy: { field: 'from', direction: 'desc' }, limit: 500 })
  if (!loading && !admin)
    return (
      <Page title={t('flags')} icon="flag">
        <EmptyState icon="lock" title={t('hrOnly')} description={t('hrOnlyHint')} />
      </Page>
    )
  return (
    <Page
      title={t('flags')}
      subtitle={t('flagsHint')}
      icon="flag"
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          <Help label="helpWhen" texts={['when_flags']} />
          {admin && (
            <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
              {t('addFlag')}
            </Button>
          )}
        </Stack>
      }
    >
      <Section title={t('flags')} description={t('flagsListHint')}>
      {items.length ? (
        <Table
          columns={[
            { key: 'person', label: t('person'), type: 'person' },
            { key: 'kind', label: t('kind') },
            { key: 'from', label: t('from') },
            { key: 'to', label: t('until') },
          ]}
          rows={items.map((f) => ({ id: f.id, person: f.person, kind: t(kindKey(f.kind)), from: formatDate(f.from, locale), to: formatDate(f.to, locale) }))}
          rowActions={admin ? [{ id: 'end', label: t('endFlag'), icon: 'x' }] : []}
          onRowAction={(detail) => {
            const f = items.find((x) => x.id === detail.rowId)
            if (!f || detail.actionId !== 'end') return
            if (f.to && f.to <= day) return void notify({ message: t('endedAlready'), tone: 'neutral' })
            if (f.from > day) return void notify({ message: t('startsLater'), tone: 'neutral' })
            setEnding(f.id)
          }}
        />
      ) : (
        <EmptyState icon="flag" title={t('noFlags')} description={t('noFlagsHint')} />
      )}
      </Section>
      {open && <FlagDialog onClose={() => setOpen(false)} />}
      {ending && (
        <Confirm
          title={t('endFlagTitle')}
          text={t('endFlagText', { day: formatDate(day, locale) })}
          action={t('endFlag')}
          loading={end.loading}
          onConfirm={() => attempt(t, () => end.run({ id: ending, to: day }))}
          onClose={() => setEnding(null)}
        />
      )}
    </Page>
  )
}
