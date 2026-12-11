import { useEffect, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, List, ListItem, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt, DEAL_COLLECTIONS, labelOf, ORG_COLLECTIONS, PEOPLE_COLLECTIONS, toMinor, useCrm, useSetup, type Pipelines, type PersonRow, type Rec } from '../lib'

export type PickKind = 'organization' | 'person'
export type Picked = { id: string; name: string }

/** Search and pick one organization or person: a field and the best matches below it, also on a phone. */
export function RecordPicker({ kind, label, value, exclude, onChange }: { kind: PickKind; label: string; value: Picked | null; exclude?: string; onChange: (picked: Picked | null) => void }) {
  const { t } = useCrm()
  const [query, setQuery] = useState('')
  const action = kind === 'organization' ? 'listOrganizationsView' : 'listPeopleView'
  const { data } = useReadAction<{ rows: Array<Rec<'organizations'> | PersonRow> }>(app, action, value ? null : { query: query.trim(), limit: 8 }, {
    collections: kind === 'organization' ? ORG_COLLECTIONS : PEOPLE_COLLECTIONS,
  })
  if (value) {
    return (
      <Stack gap="xs">
        <Text size="sm" tone="muted">
          {label}
        </Text>
        <List>
          <ListItem title={value.name} icon={kind === 'organization' ? 'building' : 'user'} actions={<Button size="sm" variant="ghost" icon="x" label={t('clearChoice')} onPress={() => onChange(null)} />} />
        </List>
      </Stack>
    )
  }
  const rows = (data?.rows ?? []).filter((r) => r.id !== exclude)
  return (
    <Stack gap="xs">
      <TextField label={label} value={query} placeholder={kind === 'organization' ? t('searchOrganizations') : t('searchPeople')} onChange={setQuery} />
      {rows.length ? (
        <List>
          {rows.map((r) => (
            <ListItem
              key={r.id}
              title={r.name}
              subtitle={'jobTitle' in r ? [r.jobTitle, r.organizationName, r.primaryEmail].filter(Boolean).join(' · ') || undefined : (r.primaryDomain ?? undefined)}
              icon={kind === 'organization' ? 'building' : 'user'}
              onPress={() => onChange({ id: r.id, name: r.name })}
            />
          ))}
        </List>
      ) : query.trim() ? (
        <Text size="sm" tone="muted">
          {t('noMatches')}
        </Text>
      ) : null}
    </Stack>
  )
}

function DialogActions({ onClose, busy, disabled, label }: { onClose: () => void; busy: boolean; disabled?: boolean; label: string }) {
  const { t } = useCrm()
  return (
    <>
      <Button onPress={onClose}>{t('cancel')}</Button>
      <Button variant="primary" type="submit" loading={busy} disabled={disabled}>
        {label}
      </Button>
    </>
  )
}

export function NewOrganizationDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useCrm()
  const create = useAction<{ id: string; created: boolean }>(app, 'upsertOrganization')
  const [name, setName] = useState('')
  const [domain, setDomain] = useState('')
  const [industry, setIndustry] = useState('')
  const [country, setCountry] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) [setName, setDomain, setIndustry, setCountry].forEach((s) => s(''))
  }, [open])
  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    let id = ''
    const ok = await attempt(t, async () => {
      const res = await create.run({ name: name.trim(), ...(domain.trim() ? { domain: domain.trim() } : {}), ...(industry.trim() ? { industry: industry.trim() } : {}), ...(country.trim() ? { country: country.trim().toUpperCase() } : {}) })
      id = res.id
    })
    setBusy(false)
    if (ok) onCreated(id)
  }
  return (
    <Dialog open={open} title={t('newOrganization')} onClose={onClose} actions={<DialogActions onClose={onClose} busy={busy} disabled={!name.trim()} label={t('create')} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={name} onChange={setName} required autoFocus />
          <TextField label={t('domain')} value={domain} placeholder={t('domainExample')} description={t('domainHint')} onChange={setDomain} />
          <TextField label={t('industry')} value={industry} onChange={setIndustry} />
          <TextField label={t('country')} value={country} placeholder={t('countryExample')} onChange={setCountry} />
        </Stack>
      </Form>
    </Dialog>
  )
}

export function NewPersonDialog({ open, organization, onClose, onCreated }: { open: boolean; organization?: Picked | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useCrm()
  const setup = useSetup()
  const create = useAction<{ id: string; created: boolean }>(app, 'upsertPerson')
  const link = useAction(app, 'linkAffiliation')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [org, setOrg] = useState<Picked | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    ;[setName, setEmail, setPhone, setAddress, setTitle].forEach((s) => s(''))
    setOrg(organization ?? null)
  }, [open])
  async function submit() {
    if (!name.trim()) return
    setBusy(true)
    let id = ''
    const ok = await attempt(t, async () => {
      const res = await create.run({
        name: name.trim(),
        kind: org ? 'business' : 'private',
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(address.trim() ? { address: address.trim() } : {}),
      })
      id = res.id
      if (org) await link.run({ person: res.id, organization: org.id, ...(title.trim() ? { title: title.trim() } : {}), primary: true })
    })
    setBusy(false)
    if (ok) onCreated(id)
  }
  return (
    <Dialog open={open} title={t('newPerson')} onClose={onClose} actions={<DialogActions onClose={onClose} busy={busy} disabled={!name.trim()} label={t('create')} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={name} onChange={setName} required autoFocus />
          <TextField label={t('email')} type="email" value={email} onChange={setEmail} />
          <TextField label={t('phone')} value={phone} onChange={setPhone} />
          <TextField label={t('address')} value={address} onChange={setAddress} />
          {setup.customers !== 'private' || org ? <RecordPicker kind="organization" label={t('organizationOptional')} value={org} onChange={setOrg} /> : null}
          {org ? <TextField label={t('jobTitle')} value={title} onChange={setTitle} /> : null}
          {!org && setup.customers !== 'private' ? <Text size="sm" tone="muted">{t('privateCustomerHint')}</Text> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

export function NewDealDialog({
  open,
  organization,
  person,
  pipeline,
  stage,
  onClose,
  onCreated,
}: {
  open: boolean
  organization?: Picked | null
  person?: Picked | null
  pipeline?: string
  stage?: string
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const { t, language } = useCrm()
  const { word } = useSetup()
  const create = useAction<{ id: string }>(app, 'openDeal')
  const { data: pipes } = useReadAction<Pipelines>(app, 'listPipelines', open ? {} : null, { collections: DEAL_COLLECTIONS })
  const [title, setTitle] = useState('')
  const [org, setOrg] = useState<Picked | null>(null)
  const [who, setWho] = useState<Picked | null>(null)
  const [pipe, setPipe] = useState('')
  const [stg, setStg] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('EUR')
  const [closeDate, setCloseDate] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setTitle('')
    setOrg(organization ?? null)
    setWho(person ?? null)
    setPipe(pipeline ?? '')
    setStg(stage ?? '')
    setAmount('')
    setCloseDate('')
  }, [open])
  const pipelineKey = pipe || pipes?.pipelines.find((p) => p.isDefault)?.key || pipes?.pipelines[0]?.key || ''
  const stages = (pipes?.stages ?? []).filter((s) => s.pipeline === pipelineKey && s.kind === 'open')
  const stageKey = stg && stages.some((s) => s.key === stg) ? stg : (stages[0]?.key ?? '')
  const parsed = amount.trim() ? Number(amount.replace(',', '.')) : null
  const amountBad = parsed !== null && (!Number.isFinite(parsed) || parsed < 0)
  const currencyBad = parsed !== null && !/^[A-Za-z]{3}$/.test(currency.trim())
  const ready = Boolean(title.trim() && (org || who) && !amountBad && !currencyBad)
  async function submit() {
    if (!ready) return
    setBusy(true)
    let id = ''
    const cur = currency.trim().toUpperCase()
    const ok = await attempt(t, async () => {
      const res = await create.run({
        title: title.trim(),
        ...(org ? { organization: org.id } : {}),
        ...(who ? { person: who.id } : {}),
        ...(pipelineKey ? { pipeline: pipelineKey } : {}),
        ...(stageKey ? { stage: stageKey } : {}),
        ...(parsed !== null ? { amount: toMinor(parsed, cur), currency: cur } : {}),
        ...(closeDate ? { closeDate } : {}),
      })
      id = res.id
    })
    setBusy(false)
    if (ok) onCreated(id)
  }
  return (
    <Dialog open={open} title={word('newDeal')} onClose={onClose} actions={<DialogActions onClose={onClose} busy={busy} disabled={!ready} label={t('create')} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('dealTitle')} value={title} placeholder={t('dealTitleExample')} onChange={setTitle} required autoFocus />
          <RecordPicker kind="organization" label={t('organization')} value={org} onChange={setOrg} />
          <RecordPicker kind="person" label={t('person')} value={who} onChange={setWho} />
          {!org && !who ? <Text size="sm" tone="muted">{t('dealNeedsParty')}</Text> : null}
          {(pipes?.pipelines.length ?? 0) > 1 ? (
            <Select label={t('pipeline')} value={pipelineKey} options={(pipes?.pipelines ?? []).map((p) => ({ value: p.key, label: labelOf(p.labels, language, p.key) }))} onChange={setPipe} />
          ) : null}
          <Select label={t('stage')} value={stageKey} options={stages.map((s) => ({ value: s.key, label: labelOf(s.labels, language, s.key) }))} onChange={setStg} />
          <Stack direction="horizontal" gap="sm" wrap>
            <TextField label={t('amount')} type="number" min="0" step="0.01" value={amount} error={amountBad ? t('amountInvalid') : undefined} onChange={setAmount} />
            <TextField label={t('currency')} value={currency} placeholder="EUR" error={currencyBad ? t('currencyInvalid') : undefined} onChange={setCurrency} />
          </Stack>
          <TextField label={t('closeDate')} type="date" value={closeDate} onChange={setCloseDate} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** A choice that cannot be undone: says so and asks again; `confirmWord` must be typed for the strongest ones. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  confirmWord,
  danger,
  onClose,
  onConfirm,
}: {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  confirmWord?: string
  danger?: boolean
  onClose: () => void
  onConfirm: () => Promise<boolean>
}) {
  const { t } = useCrm()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setTyped('')
  }, [open])
  const ready = !confirmWord || typed.trim() === confirmWord
  return (
    <Dialog
      open={open}
      size="sm"
      title={title}
      onClose={onClose}
      dismissible={!busy}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            disabled={!ready}
            onPress={() => {
              setBusy(true)
              void onConfirm().then((ok) => {
                setBusy(false)
                if (ok) onClose()
              })
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <Banner tone={danger ? 'danger' : 'warning'}>{body}</Banner>
        {confirmWord ? <TextField label={t('typeToConfirm', { word: confirmWord })} value={typed} onChange={setTyped} /> : null}
      </Stack>
    </Dialog>
  )
}

/** Asks for the reason a deal was lost, which the lost stage needs. */
export function LostReasonDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<boolean> }) {
  const { t } = useCrm()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setReason('')
  }, [open])
  async function submit() {
    if (!reason.trim()) return
    setBusy(true)
    const ok = await onConfirm(reason.trim())
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog open={open} size="sm" title={t('lostReasonTitle')} description={t('lostReasonHint')} onClose={onClose} actions={<DialogActions onClose={onClose} busy={busy} disabled={!reason.trim()} label={t('markLost')} />}>
      <Form onSubmit={() => void submit()}>
        <TextField label={t('lostReason')} value={reason} placeholder={t('lostReasonExample')} multiline onChange={setReason} required autoFocus />
      </Form>
    </Dialog>
  )
}

/** Picks the other record and merges: the one picked here stays, this one goes into it. */
export function MergeDialog({ open, kind, record, onClose, onMerged }: { open: boolean; kind: PickKind; record: Picked; onClose: () => void; onMerged: (survivor: string) => void }) {
  const { t } = useCrm()
  const merge = useAction(app, kind === 'organization' ? 'mergeOrganizations' : 'mergePeople')
  const [other, setOther] = useState<Picked | null>(null)
  const [keep, setKeep] = useState<'this' | 'other'>('other')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) {
      setOther(null)
      setKeep('other')
    }
  }, [open])
  async function submit() {
    if (!other) return
    setBusy(true)
    const [source, target] = keep === 'other' ? [record, other] : [other, record]
    const ok = await attempt(t, () => merge.run({ source: source.id, target: target.id }), t('merged'))
    setBusy(false)
    if (ok) onMerged(target.id)
  }
  const survivor = keep === 'other' ? other : record
  const gone = keep === 'other' ? record : other
  return (
    <Dialog
      open={open}
      title={kind === 'organization' ? t('mergeOrganizationTitle') : t('mergePersonTitle')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="danger" loading={busy} disabled={!other} onPress={() => void submit()}>
            {t('mergeNow')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <RecordPicker kind={kind} label={kind === 'organization' ? t('mergeWithOrganization') : t('mergeWithPerson')} value={other} exclude={record.id} onChange={setOther} />
        {other ? (
          <>
            <Select
              label={t('mergeKeep')}
              value={keep}
              options={[
                { value: 'other', label: other.name },
                { value: 'this', label: record.name },
              ]}
              onChange={(v) => setKeep(v === 'this' ? 'this' : 'other')}
            />
            <Banner tone="danger" title={t('mergeCannotUndo')}>
              {t(kind === 'organization' ? 'mergeOrganizationExplain' : 'mergePersonExplain', { gone: gone?.name ?? '', survivor: survivor?.name ?? '' })}
            </Banner>
          </>
        ) : null}
      </Stack>
    </Dialog>
  )
}
