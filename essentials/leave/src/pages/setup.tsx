import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Form, Page, Section, Select, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CATEGORIES } from '../../rules/leave'
import type { TypeDef } from '../../shared/catalog'
import type { Key } from '../../shared/strings'
import { attempt, typeName, useAccess, useT } from '../i18n'

function NewType({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveType')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('other')
  const [counts, setCounts] = useState('none')
  const [approval, setApproval] = useState('request')
  const [limit, setLimit] = useState('')
  async function submit() {
    const key = `c-${name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'type'}`
    const ok = await attempt(t, () => save.run({ key, name, category, counts, approval, ...(counts === 'own' ? { limitDays: Number(limit) } : {}) }))
    if (ok) {
      setName('')
      onClose()
    }
  }
  return (
    <Dialog
      open={open}
      title={t('newType')}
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
        <Select label={t('category')} value={category} options={CATEGORIES.map((c) => ({ value: c, label: t(`category-${c}` as Key) }))} onChange={setCategory} />
        <Select label={t('takes')} value={counts} options={(['annual', 'own', 'none'] as const).map((c) => ({ value: c, label: t(`takes_${c}`) }))} onChange={setCounts} />
        {counts === 'own' && <TextField label={t('limitDays')} type="number" value={limit} onChange={setLimit} />}
        <Select label={t('approvalMode')} value={approval} options={(['request', 'grant', 'none'] as const).map((c) => ({ value: c, label: t(`approval_${c}`) }))} onChange={setApproval} />
      </Form>
    </Dialog>
  )
}

function Policy() {
  const { t } = useT()
  const save = useAction(app, 'savePolicy')
  const policies = useCollection(app, 'policies', { where: { type: 'vacation', legalEntity: '*' }, orderBy: { field: 'fromYear', direction: 'desc' }, limit: 1 })
  const current = policies.items[0]
  const [fromYear, setFromYear] = useState(String(new Date().getFullYear() + 1))
  const [extra, setExtra] = useState('')
  const [negative, setNegative] = useState('')
  const [expires, setExpires] = useState('')
  async function submit() {
    await attempt(t, () =>
      save.run({ legalEntity: '*', fromYear: Number(fromYear), extraDays: Number(extra || current?.extraDays || 0), negativeDays: Number(negative || current?.negativeDays || 0), contractualExpires: expires || current?.contractualExpires || '' }),
    )
  }
  return (
    <Section title={t('policies')}>
      <Text tone="muted">{t('policyHint')}</Text>
      <Form onSubmit={() => void submit()}>
        <TextField label={t('fromYear')} type="number" value={fromYear} onChange={setFromYear} />
        <TextField label={t('extraDays')} type="number" value={extra} placeholder={String(current?.extraDays ?? 0)} onChange={setExtra} />
        <TextField label={t('negativeDays')} type="number" value={negative} placeholder={String(current?.negativeDays ?? 0)} onChange={setNegative} />
        <TextField label={t('contractualExpires')} value={expires} placeholder={current?.contractualExpires ?? '03-31'} onChange={setExpires} />
        <Button variant="primary" type="submit" loading={save.loading}>
          {t('save')}
        </Button>
      </Form>
    </Section>
  )
}

/** HR for leave: types, shown to colleagues, on or off, and the leave policy. */
export function SetupPage() {
  const { t } = useT()
  const { hr } = useAccess()
  const [open, setOpen] = useState(false)
  const save = useAction(app, 'saveType')
  const listed = useReadAction<{ types: TypeDef[] }>(app, 'listTypes', hr ? {} : null, { collections: ['types'] })
  if (!hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('errorForbidden')} /></Page>
  const types = listed.data?.types ?? []
  const set = (key: string, patch: Record<string, boolean>) => void attempt(t, () => save.run({ key, ...patch }))
  return (
    <Page
      title={t('setup')}
      icon="settings"
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          {t('newType')}
        </Button>
      }
    >
      <Section title={t('types')}>
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'takes', label: t('takes') },
            { key: 'approval', label: t('approvalMode') },
            { key: 'on', label: t('on'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
            { key: 'shown', label: t('shown'), width: 'sm', type: 'checkbox', editor: { type: 'checkbox' } },
          ]}
          rows={types.map((x) => ({
            id: x.key,
            name: typeName(t, x.key, x.name),
            takes: t(`takes_${x.counts}`),
            approval: t(`approval_${x.approval}`),
            on: x.active,
            shown: x.shown,
          }))}
          onCellChange={(c) => {
            const row = types.find((x) => x.key === c.rowId)
            if (!row || typeof c.value !== 'boolean' || (c.key === 'shown' && row.health)) return
            set(row.key, c.key === 'on' ? { active: c.value } : { shown: c.value })
          }}
        />
      </Section>
      <Policy />
      <NewType open={open} onClose={() => setOpen(false)} />
    </Page>
  )
}
