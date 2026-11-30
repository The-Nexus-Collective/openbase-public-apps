import { useState } from 'react'
import { Button, Select, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import { useChoices } from '../hr'
import { useT } from '../i18n'

const OTHER = '__other'

/** A job title from the list in Settings, or any other text; a plain text field while there is no list. */
export function JobTitleField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useT()
  const { jobTitles } = useChoices()
  const known = jobTitles.some((j) => j.name === value)
  const [typing, setTyping] = useState(false)
  if (!jobTitles.length) return <TextField label={t('jobTitle')} value={value} onChange={onChange} />
  const other = typing || (Boolean(value) && !known)
  return (
    <Stack gap="sm">
      <Select
        label={t('jobTitle')}
        value={other ? OTHER : value}
        searchable
        placeholder={t('choose')}
        options={[{ value: '', label: t('none') }, ...jobTitles.map((j) => ({ value: j.name, label: j.name })), { value: OTHER, label: t('otherTitle') }]}
        onChange={(v) => {
          setTyping(v === OTHER)
          onChange(v === OTHER ? '' : v)
        }}
      />
      {other ? <TextField label={t('otherTitle')} value={value} onChange={onChange} autoFocus /> : null}
    </Stack>
  )
}

/** A cost centre from the list that applies to the legal entity, or any text while that list is empty. */
export function CostCenterField({ value, legalEntity, onChange }: { value: string; legalEntity: string | null; onChange: (value: string) => void }) {
  const { t } = useT()
  const { costCenters } = useChoices()
  const scope = costCenters.filter((c) => !c.legalEntity || c.legalEntity === legalEntity)
  if (!scope.length) return <TextField label={t('costCenter')} value={value} onChange={onChange} />
  return (
    <Select
      label={t('costCenter')}
      value={value}
      searchable
      placeholder={t('none')}
      options={[{ value: '', label: t('none') }, ...scope.map((c) => ({ value: c.code, label: c.name ? `${c.code} · ${c.name}` : c.code }))]}
      onChange={onChange}
    />
  )
}

export type SplitRow = { code: string; share: string }

/** Costs across several cost centres: one row per cost centre with its share in percent; the shares add up to 100. */
export function CostSplitField({ rows, legalEntity, onChange }: { rows: SplitRow[]; legalEntity: string | null; onChange: (rows: SplitRow[]) => void }) {
  const { t, locale } = useT()
  const total = rows.reduce((sum, r) => sum + (Number(r.share) || 0), 0)
  const set = (i: number, patch: Partial<SplitRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <Stack gap="sm">
      {rows.map((r, i) => (
        <Stack key={i} direction="horizontal" gap="sm" align="end">
          <CostCenterField value={r.code} legalEntity={legalEntity} onChange={(code) => set(i, { code })} />
          <TextField label={t('sharePercent')} type="number" min="0.01" max="100" step="0.01" value={r.share} onChange={(share) => set(i, { share })} />
          <Button icon="trash" label={t('delete')} variant="ghost" onPress={() => onChange(rows.filter((_, j) => j !== i))} />
        </Stack>
      ))}
      <Stack direction="horizontal" gap="sm" justify="between" align="center">
        <Button icon="add" disabled={rows.length >= 10} onPress={() => onChange([...rows, { code: '', share: String(Math.max(0, 100 - total)) }])}>
          {t('addCostCenter')}
        </Button>
        <Text tone={Math.round(total * 100) === 10000 ? 'muted' : 'danger'} size="sm">
          {t('splitTotal', { total: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(total) })}
        </Text>
      </Stack>
    </Stack>
  )
}
