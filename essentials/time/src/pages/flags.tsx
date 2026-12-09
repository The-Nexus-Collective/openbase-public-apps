import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, PersonSelect, Select, Stack, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { FLAG_KINDS } from '../../rules/registry'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, useT, useTimeAdmin } from '../i18n'
import { Help } from '../help'
import { useToday } from '../day'
import { Table } from '../table'

const kindKey = (kind: string) => `flag_${kind.replace(/-/g, '_')}` as Key

function FlagDialog({ onClose }: { onClose: () => void }) {
  const { t } = useT()
  const set = useAction(app, 'setFlag')
  const [person, setPerson] = useState('')
  const [kind, setKind] = useState(FLAG_KINDS[0] ?? '')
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
        <Select label={t('kind')} value={kind} options={FLAG_KINDS.map((k) => ({ value: k, label: t(kindKey(k)) }))} onChange={setKind} />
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
  const { admin } = useTimeAdmin()
  const [open, setOpen] = useState(false)
  const end = useAction(app, 'endFlag')
  const { items } = useCollection(app, 'flags', { orderBy: { field: 'from', direction: 'desc' }, limit: 500 })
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
      {items.length ? (
        <Table
          columns={[
            { key: 'person', label: t('person'), type: 'person' },
            { key: 'kind', label: t('kind') },
            { key: 'from', label: t('from'), width: 'sm' },
            { key: 'to', label: t('until'), width: 'sm' },
          ]}
          rows={items.map((f) => ({ id: f.id, person: f.person, kind: t(kindKey(f.kind)), from: formatDate(f.from, locale), to: formatDate(f.to, locale) }))}
          rowActions={admin ? [{ id: 'end', label: t('endFlag'), icon: 'x' }] : []}
          onRowAction={(detail) => {
            if (detail.actionId === 'end') void attempt(t, () => end.run({ id: detail.rowId, to: day }))
          }}
        />
      ) : (
        <EmptyState icon="flag" title={t('noFlags')} description={t('noFlagsHint')} />
      )}
      {open && <FlagDialog onClose={() => setOpen(false)} />}
    </Page>
  )
}
