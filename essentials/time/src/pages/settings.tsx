import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, Section, Select, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { today } from '../../shared/day'
import { SETTING_BASES, type SettingBasis } from '../../rules/core'
import type { Settable } from '../../rules/time'
import type { LegalEntity } from '../../shared/hr'
import type { Key } from '../../shared/strings'
import { DEFAULTS, settingsOn, type Settings } from '../../shared/settings'
import { attempt, countryName, formatDate, useAccess, useT } from '../i18n'
import { Help } from '../help'
import { AboutButton } from './about'
import { HrScopes } from './scopes'
import { Connections } from './connections'
import { SetupChecklist } from './setup-checklist'
import { Table } from '../table'


type Entity = LegalEntity & { timeZone: string; rules: 'reviewed' | 'not-reviewed' | 'no-rules' | 'no-country'; settable: Settable[] }
type Window = { from: string; to: string }
type LawValue = number | boolean | string | Window

const RULES_TEXT: Record<Entity['rules'], Key> = { reviewed: 'rulesReviewed', 'not-reviewed': 'rulesNotReviewed', 'no-rules': 'rulesNone', 'no-country': 'rulesNoCountry' }
const settingKey = (key: string) => `set_${key.replace(/\./g, '_')}` as Key
const basisKey = (b: SettingBasis) => `basis_${b.replace(/-/g, '_')}` as Key

/** One value the country rules let the company set, drawn by its kind. */
function LawField({ item, value, onChange }: { item: Settable; value: LawValue | undefined; onChange: (v: LawValue | undefined) => void }) {
  const { t } = useT()
  const label = t(settingKey(item.key))
  if (item.kind === 'boolean') return <Checkbox label={label} checked={value === true} onChange={(on) => onChange(on)} />
  if (item.kind === 'window') {
    const w = (typeof value === 'object' ? value : { from: '', to: '' }) as Window
    return (
      <Stack direction="horizontal" wrap gap="md">
        <TextField label={label} type="time" value={w.from} onChange={(from) => onChange(from ? { ...w, from } : undefined)} />
        <TextField label={t('until')} type="time" value={w.to} onChange={(to) => onChange({ ...w, to })} />
      </Stack>
    )
  }
  return (
    <TextField
      label={label}
      type={item.kind === 'time' ? 'time' : 'number'}
      value={value === undefined ? '' : String(value)}
      onChange={(v) => onChange(v === '' ? undefined : item.kind === 'number' ? Number(v) : v)}
    />
  )
}

function SettingsDialog({ entity, current, row, onClose }: { entity: Entity; current: Settings; row: { values?: unknown; basis?: string | null; reference?: string | null } | undefined; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveSettings')
  const [validFrom, setValidFrom] = useState(today(entity.timeZone))
  const [closeDay, setCloseDay] = useState(String(current.closeDay))
  const [editDays, setEditDays] = useState(String(current.editDays))
  const [splitHours, setSplitHours] = useState(String(current.splitHours))
  const [livePresence, setLivePresence] = useState(current.livePresence)
  const [liveAnnouncedOn, setLiveAnnouncedOn] = useState('')
  const [weekly, setWeekly] = useState(current.weekly)
  const [expiry, setExpiry] = useState(String(current.approvalExpiryDays))
  const [note, setNote] = useState('')
  const [values, setValues] = useState<Record<string, LawValue>>(row?.values && typeof row.values === 'object' ? (row.values as Record<string, LawValue>) : {})
  const [basis, setBasis] = useState<SettingBasis>((row?.basis as SettingBasis) ?? 'company')
  const [reference, setReference] = useState(row?.reference ?? '')
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({ legalEntity: entity.ref, validFrom, closeDay: Number(closeDay), editDays: Number(editDays), splitHours: Number(splitHours), livePresence, ...(liveAnnouncedOn ? { liveAnnouncedOn } : {}), weekly, approvalExpiryDays: Number(expiry), values, basis, reference, note }),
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
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('closeDay')} description={t('closeDayHint')} type="number" min="1" max="28" value={closeDay} onChange={setCloseDay} />
          <TextField label={t('editDays')} description={t('editDaysHint')} type="number" min="0" max="62" value={editDays} onChange={setEditDays} />
        </Stack>
        <TextField label={t('splitHours')} description={t('splitHoursHint')} type="number" min="2" max="14" value={splitHours} onChange={setSplitHours} />
        <Stack gap="xs">
          <Checkbox label={t('livePresence')} checked={livePresence} onChange={setLivePresence} />
          <Text tone="muted" size="sm">{t('livePresenceHint')}</Text>
        </Stack>
        {livePresence && <TextField label={t('liveAnnouncedOn')} type="date" value={liveAnnouncedOn} onChange={setLiveAnnouncedOn} />}
        <Checkbox label={t('set_weekly')} checked={weekly} onChange={setWeekly} />
        <TextField label={t('approvalExpiryDays')} description={t('approvalExpiryHint')} type="number" min="0" max="365" value={expiry} onChange={setExpiry} />
        {entity.settable.length > 0 && (
          <Stack gap="sm">
            <Text weight="medium">{t('lawValues')}</Text>
            <Text tone="muted">{t('lawValuesHint')}</Text>
            {entity.settable.map((item) => (
              <LawField
                key={item.key}
                item={item}
                value={values[item.key]}
                onChange={(v) =>
                  setValues((all) => {
                    const next = { ...all }
                    if (v === undefined) delete next[item.key]
                    else next[item.key] = v
                    return next
                  })
                }
              />
            ))}
            <Select label={t('basis')} value={basis} options={SETTING_BASES.map((b) => ({ value: b, label: t(basisKey(b)) }))} onChange={(b) => setBasis(b as SettingBasis)} />
            {basis !== 'company' && <TextField label={t('agreementReference')} value={reference} onChange={setReference} />}
          </Stack>
        )}
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

const AREAS = ['entities', 'hr', 'connections'] as const
type Area = (typeof AREAS)[number]
const isArea = (v: string | undefined): v is Area => (AREAS as readonly string[]).includes(v ?? '')

/**
 * HR's settings in three areas, as in HR Leave and HR Core: the rules per legal entity first, then HR for some legal
 * entities (only with several), the connections to other apps last. Each has its own address, so every step of the
 * setup checklist opens its place.
 */
export function SettingsPage({ params }: { params?: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { admin, setup: mayEdit, loading } = useAccess()
  const [editing, setEditing] = useState<string | null>(null)
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', {}, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const { items: setup, loading: setupLoading } = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup[0]?.doneAt)
  const entities = listed.data?.items ?? []
  if (!loading && !mayEdit)
    return (
      <Page title={t('settings')} icon="settings">
        <EmptyState icon="lock" title={t('hrOnly')} description={t('hrOnlyHint')} />
      </Page>
    )
  const areas = AREAS.filter((a) => a === 'entities' || (admin && (a !== 'hr' || entities.length > 1)))
  const area: Area = isArea(params?.area) && areas.includes(params.area) ? params.area : 'entities'
  const table = entities.map((e) => {
    const day = today(e.timeZone)
    const s = settingsOn(rows, e.ref, day)
    const since = rows.filter((r) => r.legalEntity === e.ref && r.validFrom <= day).map((r) => r.validFrom).sort().pop()
    return {
      id: e.ref,
      name: e.name,
      country: e.country ? countryName(e.country, locale) : t('noCountry'),
      rules: t(RULES_TEXT[e.rules]),
      closeDay: String(s.closeDay),
      editDays: String(s.editDays),
      splitHours: String(s.splitHours),
      livePresence: s.livePresence ? t('yes') : t('no'),
      validFrom: since ? formatDate(since, locale) : t('defaults'),
    }
  })
  const open = entities.find((e) => e.ref === editing)
  return (
    <Page
      title={t('settings')}
      subtitle={t('settingsIntro')}
      icon="settings"
      views={areas.length > 1 ? areas.map((a) => ({ value: a, label: t(`area_${a}`) })) : undefined}
      view={area}
      onViewChange={(v) => navigate(`/settings/${v}`)}
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          {admin && setupDone && (
            <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>
              {t('setupShow')}
            </Button>
          )}
          <AboutButton />
        </Stack>
      }
    >
      <Stack gap="xl">
        {admin && !setupLoading && !setupDone && <SetupChecklist entities={entities} configured={new Set(rows.map((r) => r.legalEntity))} onEntity={setEditing} />}
        {area === 'entities' && (
          <Section title={t('settingsEntities')} description={t('settingsHint')} actions={<Help label="helpTerms" texts={['term_rules', 'term_closeDay', 'term_editDays', 'term_splitHours', 'term_livePresence']} />}>
            {table.length ? (
              <Table
                columns={[
                  { key: 'name', label: t('legalEntity') },
                  { key: 'country', label: t('country'), width: 'sm' },
                  { key: 'rules', label: t('rules') },
                  { key: 'closeDay', label: t('closeDay'), width: 'sm' },
                  { key: 'editDays', label: t('editDays'), width: 'sm' },
                  { key: 'splitHours', label: t('splitHours'), width: 'sm' },
                  { key: 'livePresence', label: t('livePresence'), width: 'sm' },
                  { key: 'validFrom', label: t('validFrom') },
                ]}
                rows={table}
                rowActions={mayEdit ? [{ id: 'edit', label: t('edit'), icon: 'edit' }] : []}
                onRowAction={(detail) => {
                  if (detail.actionId === 'edit') setEditing(detail.rowId)
                }}
              />
            ) : (
              <EmptyState icon="settings" title={t('noEntities')} description={t('noEntitiesHint')} />
            )}
          </Section>
        )}
        {area === 'hr' && <HrScopes entities={entities} />}
        {area === 'connections' && <Connections />}
      </Stack>
      {open && (
        <SettingsDialog
          entity={open}
          current={settingsOn(rows, open.ref, today(open.timeZone)) ?? DEFAULTS}
          row={rows.filter((r) => r.legalEntity === open.ref && r.validFrom <= today(open.timeZone)).sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))[0]}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  )
}
