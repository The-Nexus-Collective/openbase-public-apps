import type { ReactNode } from 'react'
import { Button, Checkbox, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import { isShown, MEMBER_RELATIONS, type Child, type Establishment, type FieldDef, type Member, type Values } from '../rules/fields'
import { fieldKey, optionKey, strings, type Key } from '../shared/strings'
import { formatDate, type T } from './i18n'

export { areaKey, fieldKey, optionKey } from '../shared/strings'

/** A value of a field as the person reads it: options in their language, days in their format, lists counted. */
export function formatField(t: T, def: FieldDef, value: unknown, locale: string): string {
  if (value === null || value === undefined || value === '') return '—'
  switch (def.kind) {
    case 'enum':
      return t(optionKey(def.key, String(value)))
    case 'boolean':
      return t(value ? 'yes' : 'no')
    case 'date':
      return formatDate(String(value), locale)
    case 'number':
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(Number(value))
    case 'children':
      return (value as Child[]).map((c) => formatDate(c.birthDate, locale)).join(', ') || '—'
    case 'members':
      return (value as Member[]).map((m) => `${m.name} (${t(optionKey('relation', m.relation))})`).join(', ') || '—'
    case 'establishments':
      return (value as Establishment[]).map((e) => e.companyNumber).join(', ') || '—'
    default:
      return String(value)
  }
}

function ChildrenField({ t, label, value, onChange }: { t: T; label: string; value: Child[]; onChange: (v: Child[]) => void }) {
  return (
    <Stack gap="sm">
      <Text weight="medium">{label}</Text>
      {value.map((c, i) => (
        <Stack key={i} direction="horizontal" wrap gap="md">
          <TextField label={t('field_birthDate')} type="date" value={c.birthDate} onChange={(birthDate) => onChange(value.map((x, j) => (j === i ? { ...x, birthDate } : x)))} />
          <TextField label={t('field_proofOn')} type="date" value={c.proofOn ?? ''} onChange={(proofOn) => onChange(value.map((x, j) => (j === i ? { ...x, proofOn: proofOn || null } : x)))} />
          <Button variant="secondary" onPress={() => onChange(value.filter((_, j) => j !== i))}>
            {t('remove')}
          </Button>
        </Stack>
      ))}
      <Button variant="secondary" onPress={() => onChange([...value, { birthDate: '', proofOn: null }])}>
        {t('addChild')}
      </Button>
    </Stack>
  )
}

const SOURCE = strings.table('en') ?? {}

/** A sentence that says what a field is and where to find its value, for the fields people often do not know (`fieldHint_<key>`). */
export function fieldHint(t: T, key: string): string | undefined {
  const k = `fieldHint_${key}`
  return k in SOURCE ? t(k as Key) : undefined
}

/** The form of one area: only the fields its country names, each drawn by its kind; `self` shows only what the person may propose. */
export function FieldsForm({ t, defs, values, onChange, self, locations = [] }: { t: T; defs: readonly FieldDef[]; values: Values; onChange: (v: Values) => void; self?: boolean; locations?: readonly { ref: string; name: string }[] }) {
  const set = (key: string, v: unknown) => onChange({ ...values, [key]: v })
  return (
    <Stack gap="md">
      {defs
        .filter((d) => (!self || d.self) && isShown(defs, values, d))
        .map((d) => {
          const label = `${t(fieldKey(d.key))}${d.required ? ' *' : ''}`
          const v = values[d.key]
          const hint = fieldHint(t, d.key)
          const described = hint ? { description: hint } : {}
          // Select and Checkbox take no description: the hint stands under them.
          const withHint = (control: ReactNode) =>
            hint ? (
              <Stack key={d.key} gap="xs">
                {control}
                <Text tone="muted">{hint}</Text>
              </Stack>
            ) : (
              control
            )
          switch (d.kind) {
            case 'enum':
              return withHint(<Select key={d.key} label={label} value={typeof v === 'string' ? v : ''} options={[{ value: '', label: '—' }, ...(d.values ?? []).map((o) => ({ value: o, label: t(optionKey(d.key, o)) }))]} onChange={(o) => set(d.key, o || null)} />)
            case 'boolean':
              return withHint(<Checkbox key={d.key} label={label} checked={v === true} onChange={(on) => set(d.key, on)} />)
            case 'date':
              return <TextField key={d.key} label={label} {...described} type="date" value={typeof v === 'string' ? v : ''} onChange={(x) => set(d.key, x || null)} />
            case 'number':
              return <TextField key={d.key} label={label} {...described} type="number" value={typeof v === 'number' ? String(v) : ''} onChange={(x) => set(d.key, x === '' ? null : Number(x))} />
            case 'children':
              return <ChildrenField key={d.key} t={t} label={`${label} (${t('childrenHint')})`} value={Array.isArray(v) ? (v as Child[]) : []} onChange={(x) => set(d.key, x)} />
            case 'members': {
              const list = Array.isArray(v) ? (v as Member[]) : []
              const put = (i: number, m: Partial<Member>) => set(d.key, list.map((x, j) => (j === i ? { ...x, ...m } : x)))
              return (
                <Stack key={d.key} gap="sm">
                  <Text weight="medium">{label}</Text>
                  {list.map((m, i) => (
                    <Stack key={i} direction="horizontal" wrap gap="md">
                      <Select label={t('field_relation')} value={m.relation} options={MEMBER_RELATIONS.map((r) => ({ value: r, label: t(optionKey('relation', r)) }))} onChange={(relation) => put(i, { relation })} />
                      <TextField label={t('field_memberName')} value={m.name} onChange={(name) => put(i, { name })} />
                      <TextField label={t('field_birthDate')} type="date" value={m.birthDate} onChange={(birthDate) => put(i, { birthDate })} />
                      <TextField label={t('field_pesel')} value={m.nationalId ?? ''} onChange={(nationalId) => put(i, { nationalId: nationalId || null })} />
                      <Button variant="secondary" onPress={() => set(d.key, list.filter((_, j) => j !== i))}>
                        {t('remove')}
                      </Button>
                    </Stack>
                  ))}
                  <Button variant="secondary" onPress={() => set(d.key, [...list, { relation: 'child', name: '', birthDate: '', nationalId: null }])}>
                    {t('addMember')}
                  </Button>
                </Stack>
              )
            }
            case 'establishments': {
              const list = Array.isArray(v) ? (v as Establishment[]) : []
              const put = (i: number, e: Partial<Establishment>) => set(d.key, list.map((x, j) => (j === i ? { ...x, ...e } : x)))
              return (
                <Stack key={d.key} gap="sm">
                  <Text weight="medium">{label}</Text>
                  {list.map((e, i) => (
                    <Stack key={i} direction="horizontal" wrap gap="md">
                      <Select label={t('field_location')} value={e.location} options={locations.map((l) => ({ value: l.ref, label: l.name }))} onChange={(location) => put(i, { location })} />
                      <TextField label={t('field_companyNumber')} value={e.companyNumber} onChange={(companyNumber) => put(i, { companyNumber })} />
                      <Button variant="secondary" onPress={() => set(d.key, list.filter((_, j) => j !== i))}>
                        {t('remove')}
                      </Button>
                    </Stack>
                  ))}
                  {locations.length > 0 && (
                    <Button variant="secondary" onPress={() => set(d.key, [...list, { location: locations[0]!.ref, companyNumber: '' }])}>
                      {t('addEstablishment')}
                    </Button>
                  )}
                </Stack>
              )
            }
            default:
              return <TextField key={d.key} label={label} {...described} value={typeof v === 'string' ? v : ''} onChange={(x) => set(d.key, x)} />
          }
        })}
    </Stack>
  )
}

/** The values that differ from those in force: what a save or a proposal sends. */
export function changedOf(before: Values, after: Values): Values {
  const out: Values = {}
  for (const [k, v] of Object.entries(after)) if (JSON.stringify(v ?? null) !== JSON.stringify(before[k] ?? null)) out[k] = v === '' ? null : v
  return out
}
