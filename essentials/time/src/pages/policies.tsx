import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, Page, PeopleField, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { attempt, formatDate, useT, useTimeAdmin } from '../i18n'
import { Help } from '../help'
import { useToday } from '../day'
import { Table } from '../table'

type Policy = RecordOf<(typeof app)['collections']['policies']>
const NUMBERS = ['editDays', 'splitHours', 'coveredHours', 'lowerCap', 'upperCap', 'timeOffFactor'] as const
const SWITCHES = ['clock', 'timesheet', 'account', 'managersCorrect', 'countDeficits', 'weekly'] as const

function PolicyDialog({ policy, onClose }: { policy: Policy | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'savePolicy')
  const [name, setName] = useState(policy?.name ?? '')
  const [note, setNote] = useState(policy?.note ?? '')
  const [flags, setFlags] = useState<Record<string, boolean>>(Object.fromEntries(SWITCHES.map((k) => [k, policy?.[k] ?? k !== 'weekly'])))
  const [nums, setNums] = useState<Record<string, string>>(Object.fromEntries(NUMBERS.map((k) => [k, policy?.[k] === null || policy?.[k] === undefined ? '' : String(policy[k])])))
  async function submit() {
    const numbers = Object.fromEntries(NUMBERS.filter((k) => nums[k] !== '').map((k) => [k, Number(nums[k])]))
    if (await attempt(t, () => save.run({ ...(policy ? { id: policy.id } : {}), name, note, ...flags, ...numbers }))) onClose()
  }
  return (
    <Dialog
      open
      title={policy ? policy.name : t('newPolicy')}
      description={t('policiesHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading} disabled={!name.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('name')} value={name} onChange={setName} />
        {SWITCHES.map((k) => (
          <Checkbox key={k} label={t(`policy_${k}`)} checked={flags[k] ?? true} onChange={(on) => setFlags((f) => ({ ...f, [k]: on }))} />
        ))}
        <Text tone="muted">{t('policyValuesHint')}</Text>
        {NUMBERS.map((k) => (
          <TextField key={k} label={t(`policy_${k}`)} type="number" value={nums[k] ?? ''} onChange={(v) => setNums((n) => ({ ...n, [k]: v }))} />
        ))}
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

function AssignDialog({ policies, onClose }: { policies: Policy[]; onClose: () => void }) {
  const { t } = useT()
  const assign = useAction(app, 'assignPolicy')
  const [policy, setPolicy] = useState(policies[0]?.id ?? '')
  const [people, setPeople] = useState<string[]>([])
  const day = useToday('company')
  const [picked, setFrom] = useState<string | null>(null)
  const from = picked ?? day
  const [to, setTo] = useState('')
  async function submit() {
    if (await attempt(t, () => assign.run({ policy, people, from, ...(to ? { to } : {}) }))) onClose()
  }
  return (
    <Dialog
      open
      title={t('assignPolicy')}
      description={t('assignHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={assign.loading} disabled={!policy || !people.length}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Select label={t('policy')} value={policy} options={policies.map((p) => ({ value: p.id, label: p.name }))} onChange={setPolicy} />
        <PeopleField label={t('people')} value={people} onChange={setPeople} />
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('from')} type="date" value={from} onChange={setFrom} />
          <TextField label={t('until')} type="date" value={to} min={from} onChange={setTo} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** HR's policies for groups inside a legal entity and who is assigned to them (§1, §3, §11). */
export function PoliciesPage() {
  const { t, locale } = useT()
  const day = useToday('company')
  const { admin } = useTimeAdmin()
  const [editing, setEditing] = useState<Policy | 'new' | null>(null)
  const [assigning, setAssigning] = useState(false)
  const end = useAction(app, 'endAssignment')
  const { items: policies } = useCollection(app, 'policies', { orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const { items: assigned } = useCollection(app, 'assignments', { orderBy: { field: 'from', direction: 'desc' }, limit: 500 })
  const name = new Map(policies.map((p) => [p.id, p.name]))
  return (
    <Page
      title={t('policies')}
      subtitle={t('policiesHint')}
      icon="list"
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          <Help label="helpWhen" texts={['when_policies']} />
          {admin && (
            <Button variant="secondary" icon="users" disabled={!policies.length} onPress={() => setAssigning(true)}>
              {t('assignPolicy')}
            </Button>
          )}
          {admin && (
            <Button variant="primary" icon="add" onPress={() => setEditing('new')}>
              {t('newPolicy')}
            </Button>
          )}
        </Stack>
      }
    >
      <Stack gap="lg">
        {policies.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'clock', label: t('policy_clock'), type: 'checkbox', width: 'sm' },
              { key: 'timesheet', label: t('policy_timesheet'), type: 'checkbox', width: 'sm' },
              { key: 'account', label: t('policy_account'), type: 'checkbox', width: 'sm' },
              { key: 'managersCorrect', label: t('policy_managersCorrect'), type: 'checkbox', width: 'sm' },
            ]}
            rows={policies.map((p) => ({ id: p.id, name: p.name, clock: p.clock !== false, timesheet: p.timesheet !== false, account: p.account !== false, managersCorrect: p.managersCorrect !== false }))}
            onRowPress={(id) => {
              const p = policies.find((x) => x.id === id)
              if (p && admin) setEditing(p)
            }}
          />
        ) : (
          <EmptyState icon="list" title={t('noPolicies')} description={t('noPoliciesHint')} />
        )}
        {assigned.length > 0 && (
          <Table
            columns={[
              { key: 'person', label: t('person'), type: 'person' },
              { key: 'policy', label: t('policy') },
              { key: 'from', label: t('from'), width: 'sm' },
              { key: 'to', label: t('until'), width: 'sm' },
            ]}
            rows={assigned.map((a) => ({ id: a.id, person: a.person, policy: name.get(a.policy) ?? '', from: formatDate(a.from, locale), to: formatDate(a.to, locale) }))}
            rowActions={admin ? [{ id: 'end', label: t('endFlag'), icon: 'x' }] : []}
            onRowAction={(detail) => {
              if (detail.actionId === 'end') void attempt(t, () => end.run({ id: detail.rowId, to: day }))
            }}
          />
        )}
      </Stack>
      {editing && <PolicyDialog policy={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {assigning && <AssignDialog policies={policies} onClose={() => setAssigning(false)} />}
    </Page>
  )
}
