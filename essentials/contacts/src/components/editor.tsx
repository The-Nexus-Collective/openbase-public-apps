import { useEffect, useMemo, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Dialog, Disclosure, Form, Heading, Select, Stack, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Book, Detail } from '../../shared/contacts'
import { displayName, EMPTY_CARD, TYPES, type Address, type Card, type Typed } from '../../shared/vcard'
import { errorText, isConflict, refreshAll, typeLabel, useMarks, type Label } from '../contacts'
import { useT, type T } from '../i18n'

type Draft = Omit<Card, 'uid' | 'fn' | 'hasPhoto'>
type Saved = { book: string; uid: string; etag: string }

const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/
const PHONE = /^[+\d][\d\s()./-]{2,40}$/
const ADDRESS_TYPES = ['home', 'work', 'other'] as const

function draftOf(card: Card | null, seed?: Partial<Draft>): Draft {
  const c = { ...EMPTY_CARD, ...(card ?? {}), ...(seed ?? {}) }
  return {
    prefix: c.prefix,
    given: c.given,
    middle: c.middle,
    family: c.family,
    suffix: c.suffix,
    nickname: c.nickname,
    org: c.org,
    department: c.department,
    title: c.title,
    emails: c.emails.length ? c.emails : [{ type: 'home', value: '' }],
    phones: c.phones.length ? c.phones : [{ type: 'mobile', value: '' }],
    addresses: c.addresses,
    urls: c.urls,
    birthday: c.birthday,
    note: c.note,
  }
}

function clean(d: Draft): Draft {
  return {
    ...d,
    emails: d.emails.map((e) => ({ ...e, value: e.value.trim() })).filter((e) => e.value),
    phones: d.phones.map((p) => ({ ...p, value: p.value.trim() })).filter((p) => p.value),
    urls: d.urls.map((u) => ({ ...u, value: u.value.trim() })).filter((u) => u.value),
    addresses: d.addresses.filter((a) => [a.street, a.city, a.postcode, a.region, a.country].some((v) => v.trim())),
  }
}

type Errors = Partial<Record<'name' | 'birthday' | `email${number}` | `phone${number}`, string>>

function validate(d: Draft, t: T): Errors {
  const out: Errors = {}
  if (!displayName({ ...clean(d), fn: '' })) out.name = t('needName')
  d.emails.forEach((e, i) => {
    if (e.value.trim() && !ADDRESS.test(e.value.trim())) out[`email${i}`] = t('invalidEmail')
  })
  d.phones.forEach((p, i) => {
    if (p.value.trim() && !PHONE.test(p.value.trim())) out[`phone${i}`] = t('invalidPhone')
  })
  const b = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(d.birthday)
  if (d.birthday && !b) out.birthday = t('invalidDate')
  if (b) {
    const year = b[1] === '-' ? 2000 : Number(b[1])
    const date = new Date(year, Number(b[2]) - 1, Number(b[3]))
    if (date.getMonth() !== Number(b[2]) - 1 || date.getDate() !== Number(b[3])) out.birthday = t('invalidDate')
  }
  return out
}

export type EditorTarget = { mode: 'new'; book?: string; seed?: Partial<Draft> } | { mode: 'edit'; detail: Detail }

export function ContactEditor({ target, books, labels, onClose, onSaved }: { target: EditorTarget | null; books: Book[]; labels: Label[]; onClose: () => void; onSaved: (saved: Saved) => void }) {
  const { t } = useT()
  const save = useAction<Saved>(app, 'save')
  const marks = useMarks()
  const writable = books.filter((b) => !b.directory)
  const startBook = target?.mode === 'edit' ? target.detail.book : (target?.book ?? writable.find((b) => b.own && b.isDefault)?.id ?? writable[0]?.id ?? '')
  const [draft, setDraft] = useState<Draft>(() => draftOf(null))
  const [book, setBook] = useState(startBook)
  const [chosen, setChosen] = useState<string[]>([])
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const open = target !== null

  useEffect(() => {
    if (!target) return
    const card = target.mode === 'edit' ? target.detail.card : null
    setDraft(draftOf(card, target.mode === 'new' ? target.seed : undefined))
    setBook(startBook)
    setChosen(target.mode === 'edit' ? marks.of({ book: target.detail.book, uid: target.detail.uid }).labels : [])
    setShown(false)
    setError(null)
    setBusy(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  const errors = useMemo(() => (shown ? validate(draft, t) : {}), [draft, shown, t])
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const extraNames = Boolean(draft.prefix || draft.middle || draft.suffix || draft.nickname)

  async function submit() {
    setShown(true)
    if (Object.keys(validate(draft, t)).length || !target) return
    setBusy(true)
    setError(null)
    try {
      const card = clean(draft)
      const labelIds = chosen.filter((id) => labels.some((l) => l.id === id))
      const r =
        target.mode === 'edit'
          ? await save.run({ book: target.detail.book, uid: target.detail.uid, etag: target.detail.etag, card, labels: labelIds, ...(book !== target.detail.book ? { moveTo: book } : {}) })
          : await save.run({ book, card, labels: labelIds })
      await refreshAll()
      void notify(target.mode === 'edit' ? t('saved') : t('created'))
      onSaved(r)
    } catch (err) {
      setError(isConflict(err) ? t('conflict') : errorText(err))
      setBusy(false)
    }
  }

  const typeOptions = (types: readonly string[]) => types.map((v) => ({ value: v, label: typeLabel(t, v) }))

  return (
    <Dialog
      open={open}
      size="lg"
      title={target?.mode === 'edit' ? t('editContact') : t('newContact')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} onPress={() => void submit()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="lg">
          {error && <Banner tone="danger">{error}</Banner>}
          <Stack gap="sm">
            <Stack direction="horizontal" gap="sm" wrap>
              <Stack grow>
                <TextField label={t('given')} value={draft.given} onChange={(v) => set('given', v)} error={errors.name} />
              </Stack>
              <Stack grow>
                <TextField label={t('family')} value={draft.family} onChange={(v) => set('family', v)} />
              </Stack>
            </Stack>
            <Disclosure title={t('showNameFields')} open={extraNames || undefined}>
              <Stack gap="sm">
                <Stack direction="horizontal" gap="sm" wrap>
                  <Stack grow>
                    <TextField label={t('prefix')} value={draft.prefix} onChange={(v) => set('prefix', v)} />
                  </Stack>
                  <Stack grow>
                    <TextField label={t('middle')} value={draft.middle} onChange={(v) => set('middle', v)} />
                  </Stack>
                  <Stack grow>
                    <TextField label={t('suffix')} value={draft.suffix} onChange={(v) => set('suffix', v)} />
                  </Stack>
                </Stack>
                <TextField label={t('nickname')} value={draft.nickname} onChange={(v) => set('nickname', v)} />
              </Stack>
            </Disclosure>
          </Stack>

          <Stack gap="sm">
            <Heading level={3}>{t('company')}</Heading>
            <TextField label={t('company')} value={draft.org} onChange={(v) => set('org', v)} />
            <Stack direction="horizontal" gap="sm" wrap>
              <Stack grow>
                <TextField label={t('jobTitle')} value={draft.title} onChange={(v) => set('title', v)} />
              </Stack>
              <Stack grow>
                <TextField label={t('department')} value={draft.department} onChange={(v) => set('department', v)} />
              </Stack>
            </Stack>
          </Stack>

          <TypedRows
            title={t('email')}
            rows={draft.emails}
            types={typeOptions(['home', 'work', 'other'])}
            fieldType="email"
            addLabel={t('addEmail')}
            errorOf={(i) => errors[`email${i}`]}
            onChange={(rows) => set('emails', rows)}
            fallbackType="home"
            t={t}
          />
          <TypedRows
            title={t('phone')}
            rows={draft.phones}
            types={typeOptions(TYPES)}
            fieldType="text"
            addLabel={t('addPhone')}
            errorOf={(i) => errors[`phone${i}`]}
            onChange={(rows) => set('phones', rows)}
            fallbackType="mobile"
            t={t}
          />

          <Stack gap="sm">
            <Heading level={3}>{t('address')}</Heading>
            {draft.addresses.map((a, i) => (
              <AddressRow
                key={i}
                value={a}
                types={typeOptions(ADDRESS_TYPES)}
                t={t}
                onChange={(next) => set('addresses', draft.addresses.map((x, j) => (j === i ? next : x)))}
                onRemove={() => set('addresses', draft.addresses.filter((_, j) => j !== i))}
              />
            ))}
            <Stack direction="horizontal">
              <Button variant="ghost" icon="add" onPress={() => set('addresses', [...draft.addresses, { type: 'home', street: '', city: '', region: '', postcode: '', country: '' }])}>
                {t('addAddress')}
              </Button>
            </Stack>
          </Stack>

          <BirthdayField value={draft.birthday} error={errors.birthday} onChange={(v) => set('birthday', v)} t={t} />

          <TypedRows
            title={t('website')}
            rows={draft.urls}
            types={typeOptions(['home', 'work', 'other'])}
            fieldType="url"
            addLabel={t('addWebsite')}
            errorOf={() => undefined}
            onChange={(rows) => set('urls', rows)}
            fallbackType="work"
            t={t}
            optional
          />

          <TextField label={t('note')} multiline value={draft.note} onChange={(v) => set('note', v)} />

          {labels.length > 0 && (
            <Stack gap="sm">
              <Heading level={3}>{t('labels')}</Heading>
              <Stack direction="horizontal" gap="md" wrap>
                {labels.map((l) => (
                  <Checkbox key={l.id} label={l.name} checked={chosen.includes(l.id)} onChange={(on) => setChosen((c) => (on ? [...c, l.id] : c.filter((x) => x !== l.id)))} />
                ))}
              </Stack>
            </Stack>
          )}

          {writable.length > 1 && (
            <Select
              label={target?.mode === 'edit' ? t('moveTo') : t('addressBook')}
              value={book}
              options={writable.map((b) => ({ value: b.id, label: b.name, description: b.own ? undefined : b.accountName }))}
              onChange={setBook}
            />
          )}
        </Stack>
      </Form>
    </Dialog>
  )
}

function TypedRows({
  title,
  rows,
  types,
  fieldType,
  addLabel,
  errorOf,
  onChange,
  fallbackType,
  optional,
  t,
}: {
  title: string
  rows: Typed[]
  types: { value: string; label: string }[]
  fieldType: 'email' | 'text' | 'url'
  addLabel: string
  errorOf: (i: number) => string | undefined
  onChange: (rows: Typed[]) => void
  fallbackType: string
  optional?: boolean
  t: T
}) {
  const update = (i: number, patch: Partial<Typed>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <Stack gap="sm">
      <Heading level={3}>{title}</Heading>
      {rows.map((r, i) => (
        <Stack key={i} direction="horizontal" gap="sm" align="start">
          <Stack grow>
            <TextField label={title} type={fieldType} value={r.value} error={errorOf(i)} onChange={(v) => update(i, { value: v })} />
          </Stack>
          <Select label={t('type')} value={types.some((x) => x.value === r.type) ? r.type : 'other'} options={types} onChange={(v) => update(i, { type: v })} />
          {(rows.length > 1 || optional || r.value) && <Button variant="ghost" icon="x" label={t('remove')} onPress={() => onChange(rows.filter((_, j) => j !== i))} />}
        </Stack>
      ))}
      <Stack direction="horizontal">
        <Button variant="ghost" icon="add" onPress={() => onChange([...rows, { type: fallbackType, value: '' }])}>
          {addLabel}
        </Button>
      </Stack>
    </Stack>
  )
}

function AddressRow({ value, types, onChange, onRemove, t }: { value: Address; types: { value: string; label: string }[]; onChange: (a: Address) => void; onRemove: () => void; t: T }) {
  const set = (k: keyof Address, v: string) => onChange({ ...value, [k]: v })
  return (
    <Stack gap="sm">
      <Stack direction="horizontal" gap="sm" align="end">
        <Stack grow>
          <TextField label={t('street')} value={value.street} onChange={(v) => set('street', v)} />
        </Stack>
        <Select label={t('type')} value={value.type} options={types} onChange={(v) => set('type', v)} />
        <Button variant="ghost" icon="x" label={t('remove')} onPress={onRemove} />
      </Stack>
      <Stack direction="horizontal" gap="sm" wrap>
        <TextField label={t('postcode')} value={value.postcode} onChange={(v) => set('postcode', v)} />
        <Stack grow>
          <TextField label={t('city')} value={value.city} onChange={(v) => set('city', v)} />
        </Stack>
      </Stack>
      <Stack direction="horizontal" gap="sm" wrap>
        <Stack grow>
          <TextField label={t('region')} value={value.region} onChange={(v) => set('region', v)} />
        </Stack>
        <Stack grow>
          <TextField label={t('country')} value={value.country} onChange={(v) => set('country', v)} />
        </Stack>
      </Stack>
    </Stack>
  )
}

function BirthdayField({ value, error, onChange, t }: { value: string; error?: string; onChange: (v: string) => void; t: T }) {
  const m = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(value)
  const [open, setOpen] = useState(Boolean(value))
  const [year, setYear] = useState(m && m[1] !== '-' ? m[1]! : '')
  const [month, setMonth] = useState(m ? String(Number(m[2])) : '')
  const [day, setDay] = useState(m ? String(Number(m[3])) : '')
  useEffect(() => {
    const p = /^(\d{4}|-)-(\d{2})-(\d{2})$/.exec(value)
    setOpen(Boolean(value))
    setYear(p && p[1] !== '-' ? p[1]! : '')
    setMonth(p ? String(Number(p[2])) : '')
    setDay(p ? String(Number(p[3])) : '')
  }, [value])
  const emit = (y: string, mo: string, d: string) => {
    if (!mo || !d) return onChange(mo || d || y ? `${/^\d{4}$/.test(y) ? y : '-'}-${mo.padStart(2, '0') || '00'}-${d.padStart(2, '0') || '00'}` : '')
    onChange(`${/^\d{4}$/.test(y) ? y : '-'}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`)
  }
  const months = t('months').split(',')
  if (!open)
    return (
      <Stack direction="horizontal">
        <Button variant="ghost" icon="calendar" onPress={() => setOpen(true)}>
          {t('addBirthday')}
        </Button>
      </Stack>
    )
  return (
    <Stack gap="sm">
      <Heading level={3}>{t('birthday')}</Heading>
      <Stack direction="horizontal" gap="sm" align="start" wrap>
        <TextField
          label={t('day')}
          type="number"
          min="1"
          max="31"
          value={day}
          error={error}
          onChange={(v) => {
            setDay(v)
            emit(year, month, v)
          }}
        />
        <Select
          label={t('monthLabel')}
          value={month}
          options={months.map((name, i) => ({ value: String(i + 1), label: name }))}
          onChange={(v) => {
            setMonth(v)
            emit(year, v, day)
          }}
        />
        <TextField
          label={t('year')}
          type="number"
          min="1900"
          max="2100"
          value={year}
          onChange={(v) => {
            setYear(v)
            emit(v, month, day)
          }}
        />
        <Button
          variant="ghost"
          icon="x"
          label={t('remove')}
          onPress={() => {
            onChange('')
            setOpen(false)
          }}
        />
      </Stack>
    </Stack>
  )
}
