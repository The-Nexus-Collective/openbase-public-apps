import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, Stack, Table, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LegalEntity } from '../../shared/hr'
import { DEFAULTS, settingsOn, type Settings } from '../../shared/settings'
import { attempt, formatDate, useT, useTimeAdmin } from '../i18n'

const todayIso = () => new Date().toISOString().slice(0, 10)

function SettingsDialog({ entity, current, onClose }: { entity: LegalEntity; current: Settings; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveSettings')
  const [validFrom, setValidFrom] = useState(todayIso())
  const [closeDay, setCloseDay] = useState(String(current.closeDay))
  const [editDays, setEditDays] = useState(String(current.editDays))
  const [splitHours, setSplitHours] = useState(String(current.splitHours))
  const [livePresence, setLivePresence] = useState(current.livePresence)
  const [note, setNote] = useState('')
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({ legalEntity: entity.ref, validFrom, closeDay: Number(closeDay), editDays: Number(editDays), splitHours: Number(splitHours), livePresence, note }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={entity.name}
      description={t('settingsHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('validFrom')} type="date" value={validFrom} onChange={setValidFrom} />
        <Stack direction="horizontal" gap="md">
          <TextField label={t('closeDay')} description={t('closeDayHint')} type="number" min="1" max="28" value={closeDay} onChange={setCloseDay} />
          <TextField label={t('editDays')} description={t('editDaysHint')} type="number" min="0" max="62" value={editDays} onChange={setEditDays} />
        </Stack>
        <TextField label={t('splitHours')} type="number" min="2" max="14" value={splitHours} onChange={setSplitHours} />
        <Checkbox label={`${t('livePresence')} (${t('livePresenceHint')})`} checked={livePresence} onChange={setLivePresence} />
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

export function SettingsPage() {
  const { t, locale } = useT()
  const { admin } = useTimeAdmin()
  const [editing, setEditing] = useState<string | null>(null)
  const listed = useReadAction<{ items: LegalEntity[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const entities = listed.data?.items ?? []
  const day = todayIso()
  const table = entities.map((e) => {
    const s = settingsOn(rows, e.ref, day)
    const since = rows.filter((r) => r.legalEntity === e.ref && r.validFrom <= day).map((r) => r.validFrom).sort().pop()
    return {
      id: e.ref,
      name: e.name,
      country: e.country ?? t('noCountry'),
      closeDay: String(s.closeDay),
      editDays: String(s.editDays),
      splitHours: String(s.splitHours),
      livePresence: s.livePresence ? t('yes') : t('no'),
      validFrom: since ? formatDate(since, locale) : t('defaults'),
    }
  })
  const open = entities.find((e) => e.ref === editing)
  return (
    <Page title={t('settings')} subtitle={t('settingsHint')} icon="settings">
      {table.length ? (
        <Table
          columns={[
            { key: 'name', label: t('legalEntity') },
            { key: 'country', label: t('country'), width: 'sm' },
            { key: 'closeDay', label: t('closeDay'), width: 'sm' },
            { key: 'editDays', label: t('editDays'), width: 'sm' },
            { key: 'splitHours', label: t('splitHours'), width: 'sm' },
            { key: 'livePresence', label: t('livePresence'), width: 'sm' },
            { key: 'validFrom', label: t('validFrom'), width: 'sm' },
          ]}
          rows={table}
          rowActions={admin ? [{ id: 'edit', label: t('edit'), icon: 'edit' }] : []}
          onRowAction={(detail) => {
            if (detail.actionId === 'edit') setEditing(detail.rowId)
          }}
        />
      ) : (
        <EmptyState icon="settings" title={t('noEntities')} description={t('noEntitiesHint')} />
      )}
      {open && <SettingsDialog entity={open} current={settingsOn(rows, open.ref, day) ?? DEFAULTS} onClose={() => setEditing(null)} />}
    </Page>
  )
}
