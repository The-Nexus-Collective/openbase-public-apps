import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Value } from '../../rules/core'
import { categoryKey, lawSourceKey, type Key } from '../../shared/strings'
import { Help } from '../help'
import { formatDate, formatValue, useRoles, useT } from '../i18n'
import type { Entity } from './home'

type Row = { key: string; value: Value; unit: string; validFrom: string; validUntil: string | null; source: string; url: string | null; checked: string; note: string | null }

const valueKey = (key: string) => `value_${key.replace(/[.-]/g, '_')}` as Key
const checkedKey = (checked: string) => `checked_${checked.replace(/-/g, '_')}` as Key

/**
 * The law values of a country in force on a day, with their sources: what the checks and hints read. Pure information,
 * so it opens as a dialog where the reader is (Settings, the month close), not as a page of its own.
 */
export function RulesDialog({ entities, onClose }: { entities: readonly Entity[]; onClose: () => void }) {
  const { t, locale } = useT()
  const { payroll } = useRoles()
  const [country, setCountry] = useState(() => (entities.find((e) => e.country === 'PL' || e.country === 'DE')?.country ?? 'DE'))
  // Empty asks for today as the server counts it, in the company's zone; the answer names the day.
  const [typed, setOn] = useState<string | null>(null)
  const res = useReadAction<{ items: Row[]; reviewed: boolean; unverified: number; on: string }>(app, 'lawValues', payroll ? { country, ...(typed ? { on: typed } : {}) } : null, { collections: [] })
  const on = typed ?? res.data?.on ?? ''
  const items = res.data?.items ?? []
  const categories = entities.find((e) => e.country === country)?.categories ?? []
  return (
    <Dialog
      open
      size="lg"
      title={t('rules')}
      description={t('rulesHint')}
      onClose={onClose}
    >
      <Stack gap="md">
        <Stack direction="horizontal" wrap gap="md">
          <Select label={t('country')} value={country} options={[{ value: 'DE', label: t('countryDE') }, { value: 'PL', label: t('countryPL') }]} onChange={setCountry} />
          <TextField label={t('on')} type="date" value={on} onChange={setOn} />
          <Help terms={['countryRules', 'reviewed', 'category']} />
        </Stack>
        {res.data && !res.data.reviewed && (
          <Banner tone="warning" title={t('notReviewedTitle')}>
            {t('unverifiedRows', { n: res.data.unverified })}
          </Banner>
        )}
        {items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('valueName') },
              { key: 'value', label: t('value'), width: 'sm' },
              { key: 'since', label: t('validFrom'), width: 'sm' },
              { key: 'source', label: t('source') },
              { key: 'checked', label: t('checked'), width: 'sm' },
            ]}
            rows={items.map((r) => ({
              id: `${r.key}:${r.validFrom}`,
              name: t(valueKey(r.key)),
              value: formatValue(t, r.value, r.unit, locale, r.key),
              since: formatDate(r.validFrom, locale),
              source: t(lawSourceKey(r.key, r.validFrom)),
              checked: t(checkedKey(r.checked)),
            }))}
          />
        ) : (
          <EmptyState icon="globe" title={t('noValues')} description={t('noValuesHint')} />
        )}
        {categories.length > 0 && <Text tone="muted">{t('categoriesOf', { list: categories.map((c) => t(categoryKey(c))).join(', ') })}</Text>}
        <Text tone="muted">{t('notLegalAdvice')}</Text>
      </Stack>
    </Dialog>
  )
}

/** Opens the country rules where the reader is. */
export function RulesButton({ entities }: { entities: readonly Entity[] }) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" icon="globe" onPress={() => setOpen(true)}>
        {t('rules')}
      </Button>
      {open && <RulesDialog entities={entities} onClose={() => setOpen(false)} />}
    </>
  )
}
