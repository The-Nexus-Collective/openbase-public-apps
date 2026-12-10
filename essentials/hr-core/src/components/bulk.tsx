import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { WORK_MODES } from '../../shared/hr'
import { attempt, useChoices, useCompanyDay } from '../hr'
import { useT } from '../i18n'
import { picked, shown } from '../select'

/** A choice that leaves the value of each person as it is. */
const KEEP = '__keep'

type OrgKey = 'team' | 'manager' | 'dottedLineManager' | 'location' | 'workMode' | 'jobTitle' | 'costCenter'

/**
 * Changes several people at once: org values from a date or back to each
 * start, or the working time of a template. The server checks everyone first
 * and changes nobody when one of them cannot be changed.
 */
export function BulkDialog({ open, employments, onClose, onDone }: { open: 'org' | 'time' | null; employments: string[]; onClose: () => void; onDone: () => void }) {
  const today = useCompanyDay()
  const { t } = useT()
  const choices = useChoices()
  const bulkAssign = useAction(app, 'bulkAssign')
  const bulkTime = useAction(app, 'bulkWorkingTime')
  const blank: Record<OrgKey, string> = { team: KEEP, manager: KEEP, dottedLineManager: KEEP, location: KEEP, workMode: KEEP, jobTitle: KEEP, costCenter: KEEP }
  const [values, setValues] = useState(blank)
  const [validFrom, setValidFrom] = useState('')
  const [fromStart, setFromStart] = useState(false)
  const [until, setUntil] = useState('')
  const [template, setTemplate] = useState('')
  useEffect(() => {
    if (!open) return
    setValues(blank)
    setValidFrom(today)
    setFromStart(false)
    setUntil('')
    setTemplate(choices.templates.find((x) => x.isDefault)?.id ?? '')
    // A fresh form each time the dialog opens.
  }, [open])
  const set = (k: OrgKey) => (v: string) => setValues((x) => ({ ...x, [k]: v }))
  const given = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== KEEP).map(([k, v]) => [k, v.trim() || null])) as Partial<Record<OrgKey, string | null>>
  const when = fromStart ? { fromStart: true } : { validFrom }
  const ready = (fromStart || Boolean(validFrom)) && (open === 'time' ? Boolean(template) : Object.keys(given).length > 0)
  const busy = bulkAssign.loading || bulkTime.loading
  async function submit() {
    const ok = await attempt(() =>
      open === 'time'
        ? bulkTime.run({ employments, template, ...when })
        : bulkAssign.run({ employments, ...when, ...(until && !fromStart ? { until } : {}), ...given, ...(given.workMode !== undefined ? { workMode: given.workMode as (typeof WORK_MODES)[number] | null } : {}) }),
    )
    if (ok) onDone()
  }
  const keep = { value: KEEP, label: t('keepAsIs') }
  const none = { value: shown(''), label: t('none') }
  const people = choices.peopleOptions
  return (
    <Dialog
      open={open !== null}
      title={open === 'time' ? t('bulkWorkingTime') : t('bulkOrgChange')}
      description={t('bulkHint', { n: employments.length })}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!ready} loading={busy}>
            {t('apply')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Switch label={t('fromEachStart')} description={t('fromEachStartHint')} checked={fromStart} onChange={setFromStart} />
          {fromStart ? null : <TextField label={t('validFrom')} type="date" value={validFrom} onChange={setValidFrom} required />}
          {open === 'time' ? (
            <Select label={t('template')} value={template} options={choices.templateOptions} onChange={setTemplate} />
          ) : (
            <>
              {fromStart ? null : <TextField label={t('until')} type="date" value={until} description={t('untilHint')} onChange={setUntil} />}
              <Text tone="muted">{t('keepAsIsHint')}</Text>
              {choices.jobTitles.length ? (
                <Select label={t('jobTitle')} value={values.jobTitle || shown('')} searchable options={[keep, none, ...choices.jobTitles.map((j) => ({ value: j.name, label: j.name }))]} onChange={(v) => set('jobTitle')(picked(v))} />
              ) : (
                <TextField label={t('jobTitle')} value={values.jobTitle === KEEP ? '' : values.jobTitle} placeholder={t('keepAsIs')} onChange={(v) => set('jobTitle')(v || KEEP)} />
              )}
              <Select label={t('team')} value={values.team || shown('')} searchable options={[keep, none, ...choices.teamOptions]} onChange={(v) => set('team')(picked(v))} />
              <Select label={t('manager')} value={values.manager || shown('')} searchable options={[keep, none, ...people]} onChange={(v) => set('manager')(picked(v))} />
              <Select label={t('dottedLineManager')} value={values.dottedLineManager || shown('')} searchable options={[keep, none, ...people]} onChange={(v) => set('dottedLineManager')(picked(v))} />
              <Select label={t('location')} value={values.location || shown('')} options={[keep, none, ...choices.locationOptions]} onChange={(v) => set('location')(picked(v))} />
              <Select label={t('workMode')} value={values.workMode || shown('')} options={[keep, none, ...WORK_MODES.map((m) => ({ value: m, label: t(`workMode_${m}`) }))]} onChange={(v) => set('workMode')(picked(v))} />
              {choices.costCenters.length ? (
                <Select
                  label={t('costCenter')}
                  value={values.costCenter || shown('')}
                  searchable
                  options={[keep, none, ...choices.costCenters.map((c) => ({ value: c.code, label: c.name ? `${c.code} · ${c.name}` : c.code }))]}
                  onChange={(v) => set('costCenter')(picked(v))}
                />
              ) : (
                <TextField label={t('costCenter')} value={values.costCenter === KEEP ? '' : values.costCenter} placeholder={t('keepAsIs')} onChange={(v) => set('costCenter')(v || KEEP)} />
              )}
            </>
          )}
        </Stack>
      </Form>
    </Dialog>
  )
}
