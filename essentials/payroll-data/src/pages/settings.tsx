import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEFAULTS, PRORATION, RELATIONSHIPS, settingsOn, VARIABLE_ITEMS, type Proration, type Settings, type VariableItems } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, RULES_TEXT, useRoles, useT } from '../i18n'
import type { Values } from '../../rules/fields'
import { changedOf, FieldsForm } from '../fields'
import { ReviewBanner, type Entity } from './home'

const todayIso = () => new Date().toISOString().slice(0, 10)
const relKey = (r: string) => `relationship_${r.replace(/-/g, '_')}` as Key
const variableKey = (v: VariableItems) => `variable_${v.replace(/-/g, '_')}` as Key
const prorationKey = (p: Proration) => `proration_${p.replace(/-/g, '_')}` as Key

function SettingsDialog({ entity, current, onClose }: { entity: Entity; current: Settings; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveSettings')
  const [validFrom, setValidFrom] = useState(todayIso())
  const [notOnPayroll, setNotOnPayroll] = useState<string[]>(current.notOnPayroll)
  const [variableItems, setVariableItems] = useState<VariableItems>(current.variableItems)
  const [payDay, setPayDay] = useState(current.payDay ? String(current.payDay) : '')
  const [reminderDay, setReminderDay] = useState(current.reminderDay ? String(current.reminderDay) : '')
  const [proration, setProration] = useState<Proration>(current.proration)
  const [fourEyes, setFourEyes] = useState(current.fourEyes)
  const [note, setNote] = useState('')
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({ legalEntity: entity.ref, validFrom, notOnPayroll, variableItems, ...(payDay ? { payDay: Number(payDay) } : {}), ...(reminderDay ? { reminderDay: Number(reminderDay) } : {}), proration, fourEyes, note }),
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
        <Stack gap="sm">
          <Text weight="medium">{t('notOnPayroll')}</Text>
          <Text tone="muted">{t('notOnPayrollHint')}</Text>
          {RELATIONSHIPS.map((r) => (
            <Checkbox key={r} label={t(relKey(r))} checked={notOnPayroll.includes(r)} onChange={(on) => setNotOnPayroll((all) => (on ? [...all, r] : all.filter((x) => x !== r)))} />
          ))}
        </Stack>
        <Text tone="muted">{t('variableItemsHint')}</Text>
        <Select label={t('variableItems')} value={variableItems} options={VARIABLE_ITEMS.map((v) => ({ value: v, label: t(variableKey(v)) }))} onChange={(v) => setVariableItems(v as VariableItems)} />
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('payDay')} description={t('payDayHint')} type="number" min="1" max="31" value={payDay} onChange={setPayDay} />
          <TextField label={t('reminderDay')} description={t('reminderDayHint')} type="number" min="1" max="28" value={reminderDay} onChange={setReminderDay} />
        </Stack>
        <Text tone="muted">{t('prorationHint')}</Text>
        <Select label={t('proration')} value={proration} options={PRORATION.map((p) => ({ value: p, label: t(prorationKey(p)) }))} onChange={(p) => setProration(p as Proration)} />
        <Checkbox label={`${t('fourEyes')} (${t('fourEyesHint')})`} checked={fourEyes} onChange={setFourEyes} />
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

function EmployerDialog({ entity, current, onClose }: { entity: Entity; current: Values; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveEmployer')
  const [validFrom, setValidFrom] = useState(todayIso())
  const [values, setValues] = useState<Values>(current)
  const [note, setNote] = useState('')
  async function submit() {
    if (await attempt(t, () => save.run({ legalEntity: entity.ref, validFrom, values: changedOf(current, values), note }))) onClose()
  }
  return (
    <Dialog
      open
      title={t('employerNumbers')}
      description={entity.name}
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
        <FieldsForm t={t} defs={entity.employerFields} values={values} onChange={setValues} locations={entity.locations} />
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

export function SettingsPage() {
  const { t, locale } = useT()
  const { admin, payroll } = useRoles()
  const [editing, setEditing] = useState<string | null>(null)
  const [employer, setEmployer] = useState<string | null>(null)
  const { items: employers } = useCollection(app, 'employers', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const entities = listed.data?.items ?? []
  const day = todayIso()
  const open = entities.find((e) => e.ref === editing)
  return (
    <Page title={t('settings')} subtitle={t('settingsHint')} icon="settings">
      <Stack gap="md">
        <ReviewBanner entities={entities} />
        {entities.length ? (
          <Table
            columns={[
              { key: 'name', label: t('legalEntity') },
              { key: 'rules', label: t('rules') },
              { key: 'variable', label: t('variableItems') },
              { key: 'payDay', label: t('payDay'), width: 'sm' },
              { key: 'proration', label: t('proration') },
              { key: 'validFrom', label: t('validFrom'), width: 'sm' },
            ]}
            rows={entities.map((e) => {
              const s = settingsOn(rows, e.ref, day)
              const since = rows.filter((r) => r.legalEntity === e.ref && r.validFrom <= day).map((r) => r.validFrom).sort().pop()
              return {
                id: e.ref,
                name: e.name,
                rules: t(RULES_TEXT[e.rules]),
                variable: t(variableKey(s.variableItems)),
                payDay: s.payDay ? String(s.payDay) : '—',
                proration: t(prorationKey(s.proration)),
                validFrom: since ? formatDate(since, locale) : t('defaults'),
              }
            })}
            rowActions={admin ? [{ id: 'edit', label: t('edit'), icon: 'edit' }, { id: 'employer', label: t('employerNumbers'), icon: 'building' }] : []}
            onRowAction={(detail) => {
              if (detail.actionId === 'edit') setEditing(detail.rowId)
              if (detail.actionId === 'employer') setEmployer(detail.rowId)
            }}
          />
        ) : (
          <EmptyState icon="settings" title={t('noEntities')} description={t('noEntitiesHint')} />
        )}
      </Stack>
      {employer && entities.find((e) => e.ref === employer) && (
        <EmployerDialog
          entity={entities.find((e) => e.ref === employer)!}
          current={(employers.filter((r) => r.legalEntity === employer && r.validFrom <= day).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]?.values ?? {}) as Values}
          onClose={() => setEmployer(null)}
        />
      )}
      {open && <SettingsDialog entity={open} current={settingsOn(rows, open.ref, day) ?? DEFAULTS} onClose={() => setEditing(null)} />}
    </Page>
  )
}
