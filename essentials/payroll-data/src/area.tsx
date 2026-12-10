import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, Form, Heading, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { FieldDef, Values } from '../rules/fields'
import { localDay } from '../shared/day'
import { changedOf, FieldsForm, areaKey, fieldKey, formatField } from './fields'
import { attempt, formatDate, useT } from './i18n'
import type { Key } from '../shared/strings'

export type AreaView = { area: string; fields: FieldDef[]; validFrom: string | null; source: string | null; values: Values; suggested: Values; planned: { validFrom: string; values: Values }[]; history: { id: string; validFrom: string; source: string; values: Values; note: string | null; at: string }[] }
export type EmploymentView = {
  employment: { ref: string; personnelNumber: string | null; relationship: string | null; startDate: string | null; exitDate: string | null }
  person: { ref: string | null; name: string; account: string | null }
  legalEntity: { ref: string; name: string; country: string | null }
  /** The zone the person's days count in, as the server names it. */
  timeZone: string
  areas: AreaView[]
  missing: string[]
  proposals: { id: string; area: string; validFrom: string; changes: Values; approval: string | null; createdAt: string }[]
}

/** Edits one area: HR saves directly, the person proposes (P10). */
export function AreaDialog({ employment, timeZone, view, self, onClose }: { employment: string; timeZone: string; view: AreaView; self: boolean; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveMasterData')
  const propose = useAction(app, 'proposeChange')
  const [values, setValues] = useState<Values>(view.values)
  const [validFrom, setValidFrom] = useState(() => localDay(timeZone))
  const [note, setNote] = useState('')
  async function submit() {
    const changes = changedOf(view.values, values)
    const ok = await attempt(t, () =>
      self ? propose.run({ employment, area: view.area as never, validFrom, changes, language: locale }) : save.run({ employment, area: view.area as never, validFrom, values: changes, note }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={t(areaKey(view.area))}
      description={t(self ? 'proposeHint' : 'saveHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading || propose.loading}>
            {t(self ? 'propose' : 'save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('validFrom')} type="date" value={validFrom} onChange={setValidFrom} />
        <FieldsForm t={t} defs={view.fields} values={values} onChange={setValues} self={self} />
        {!self && <TextField label={t('note')} multiline value={note} onChange={setNote} />}
      </Form>
    </Dialog>
  )
}

/** One area's values as a card; the history below it for the payroll roles. */
export function AreaCard({ view, onEdit, editLabel }: { view: AreaView; onEdit?: () => void; editLabel: string }) {
  const { t, locale } = useT()
  const shown = view.fields.filter((d) => view.values[d.key] !== undefined || d.required)
  return (
    <Card>
      <Stack gap="sm">
        <Stack direction="horizontal" justify="between" align="center">
          <Heading level={3}>{t(areaKey(view.area))}</Heading>
          {onEdit && (
            <Button variant="secondary" onPress={onEdit}>
              {editLabel}
            </Button>
          )}
        </Stack>
        {view.validFrom && <Text tone="muted">{t('since', { day: formatDate(view.validFrom, locale) })}</Text>}
        {shown.length ? (
          shown.map((d) => (
            <Text key={d.key}>
              {t(fieldKey(d.key))}: {formatField(t, d, view.values[d.key], locale)}
            </Text>
          ))
        ) : (
          <Text tone="muted">{t('nothingYet')}</Text>
        )}
        {Object.entries(view.suggested ?? {})
          .filter(([k, v]) => view.values[k] !== v)
          .map(([k, v]) => (
            <Text key={k} tone="muted">
              {t('suggested', { field: t(fieldKey(k)), value: String(v) })}
            </Text>
          ))}
        {view.planned.map((p) => (
          <Text key={p.validFrom} tone="muted">
            {t('plannedFrom', { day: formatDate(p.validFrom, locale) })}
          </Text>
        ))}
        {view.history.length > 1 && (
          <Stack gap="xs">
            <Text weight="medium">{t('history')}</Text>
            {view.history.map((h) => (
              <Text key={h.id} tone="muted">
                {formatDate(h.validFrom, locale)} · {t(`source_${h.source}` as Key)}
                {h.note ? ` · ${h.note}` : ''}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  )
}
