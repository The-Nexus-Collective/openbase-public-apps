import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, Form, PersonSelect, Select, Stack, Switch, Text, TextField, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays, addMonths } from '../../shared/dates'
import { RELATIONSHIPS, WORK_MODES, defaultTemplate, phoneExample, templatesFor, type WorkMode } from '../../shared/hr'
import { attempt, useChoices, useCompanyDay } from '../hr'
import { JobTitleField } from './fields'
import { useT, type Language } from '../i18n'

type Props = {
  open: boolean
  onClose: () => void
  onHired: (result: { id: string; employee: string }) => void
  /** A person HR Core knows: the dialog starts a new employment of theirs. */
  employee?: { id: string; name: string }
}

const EMPTY = {
  firstName: '',
  lastName: '',
  workEmail: '',
  workPhone: '',
  account: '',
  startDate: '',
  relationship: 'employee',
  jobTitle: '',
  team: '',
  manager: '',
  location: '',
  workMode: '',
  legalEntity: '',
  template: '',
  personnelNumber: '',
  probationEndDate: '',
  contractEndDate: '',
  collectiveAgreement: '',
  jobDescription: '',
}

const LANGUAGES: readonly Language[] = ['en', 'de', 'pl', 'nb']

export function HireDialog({ open, onClose, onHired, employee }: Props) {
  const today = useCompanyDay()
  const { t, lang } = useT()
  const hire = useAction<{ id: string; employee: string; invite?: string }>(app, 'hire')
  // ADR 0063: the new person's Openbase account is invited with the hire, in their language.
  const [invite, setInvite] = useState(true)
  const [inviteLanguage, setInviteLanguage] = useState<Language>(lang)
  const choices = useChoices()
  const [form, setForm] = useState(EMPTY)
  const [withReason, setWithReason] = useState(false)
  // Until HR picks a working time, it follows the legal entity: a Polish hire gets the Polish default (OPEN-229).
  const [templatePicked, setTemplatePicked] = useState(false)
  useEffect(() => {
    if (!open) return
    setForm({ ...EMPTY, startDate: today })
    setTemplatePicked(false)
    setWithReason(false)
    setInvite(true)
    setInviteLanguage(lang)
    // Filled when the dialog opens, not on every live update of the templates.
  }, [open])
  const entity = choices.hireEntities.find((e) => e.id === form.legalEntity) ?? choices.hireEntities[0]
  const templates = templatesFor(choices.templates, entity?.id)
  useEffect(() => {
    if (!open || templatePicked) return
    setForm((f) => ({ ...f, template: defaultTemplate(choices.templates, entity?.id)?.id ?? '' }))
  }, [open, templatePicked, entity?.id, choices.templates.length])
  const numbered = Boolean(entity?.nextPersonnelNumber)
  // An HR team covering only some locations hires at those, unless it covers the chosen legal entity as a whole.
  const limits = choices.hrLimits
  const locationOptions = !limits || (entity && limits.legalEntities.includes(entity.id)) ? choices.locationOptions : choices.locationOptions.filter((o) => limits.locations.includes(o.value))
  const set = (k: keyof typeof EMPTY) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  // The location's legal entity is proposed; HR can still pick another one.
  const setLocation = (v: string) => {
    const runBy = choices.locations.find((l) => l.id === v)?.legalEntity
    setForm((f) => ({ ...f, location: v, ...(runBy ? { legalEntity: runBy } : {}) }))
  }
  const ready = Boolean(form.startDate && (employee || (form.firstName.trim() && form.lastName.trim())))
  const given = (v: string) => (v.trim() ? v.trim() : undefined)
  const canInvite = !employee && Boolean(form.workEmail.trim()) && !form.account

  async function submit() {
    if (!ready) return
    const out: { made?: { id: string; employee: string; invite?: string } } = {}
    const ok = await attempt(async () => {
      out.made = await hire.run({
        ...(employee ? { employee: employee.id } : { firstName: form.firstName.trim(), lastName: form.lastName.trim(), workEmail: given(form.workEmail), workPhone: given(form.workPhone), account: given(form.account) }),
        startDate: form.startDate,
        relationship: form.relationship,
        jobTitle: given(form.jobTitle),
        team: given(form.team),
        manager: given(form.manager),
        location: given(form.location),
        ...(form.workMode ? { workMode: form.workMode as WorkMode } : {}),
        legalEntity: given(form.legalEntity) ?? (choices.hireEntities.length < choices.entities.length ? choices.hireEntities[0]?.id : undefined),
        template: given(form.template),
        personnelNumber: given(form.personnelNumber),
        probationEndDate: given(form.probationEndDate),
        contractEndDate: given(form.contractEndDate),
        ...(given(form.contractEndDate) ? { fixedTermWithReason: withReason } : {}),
        collectiveAgreement: given(form.collectiveAgreement),
        jobDescription: given(form.jobDescription),
        ...(canInvite && invite ? { inviteLanguage } : {}),
      })
    })
    if (ok && out.made) {
      const sent = out.made.invite
      if (sent === 'invited') void notify({ message: t('inviteSent'), tone: 'success' })
      else if (sent === 'not_chosen') void notify({ message: t('inviteNotChosen'), tone: 'warning' })
      else if (sent && sent !== 'member') void notify({ message: t('inviteFailed'), tone: 'warning' })
      onClose()
      onHired(out.made)
    }
  }

  return (
    <Dialog
      open={open}
      size="lg"
      title={employee ? t('newEmploymentOf', { name: employee.name }) : t('addPerson')}
      description={employee ? t('newEmploymentHint') : t('addPersonHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!ready} loading={hire.loading}>
            {employee ? t('createEmployment') : t('hire')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {employee ? null : (
            <>
              <TextField label={t('firstName')} value={form.firstName} onChange={set('firstName')} required autoFocus />
              <TextField label={t('lastName')} value={form.lastName} onChange={set('lastName')} required />
              <TextField label={t('workEmail')} type="email" value={form.workEmail} onChange={set('workEmail')} />
              <TextField label={t('workPhone')} value={form.workPhone} placeholder={phoneExample(entity?.country)} onChange={set('workPhone')} />
              <PersonSelect app={app} label={t('account')} value={form.account || null} placeholder={t('accountPlaceholder')} onChange={set('account')} />
              {canInvite ? (
                <>
                  <Switch label={t('inviteToOpenbase')} checked={invite} onChange={setInvite} />
                  {invite ? (
                    <Select label={t('inviteLanguage')} value={inviteLanguage} options={LANGUAGES.map((l) => ({ value: l, label: t(`language_${l}`) }))} onChange={(v) => setInviteLanguage(v as Language)} />
                  ) : null}
                </>
              ) : null}
            </>
          )}
          <TextField label={t('startDate')} type="date" value={form.startDate} onChange={set('startDate')} required />
          <Select label={t('relationship')} value={form.relationship} options={RELATIONSHIPS.map((r) => ({ value: r, label: t(`rel_${r}`) }))} onChange={set('relationship')} />
          <JobTitleField value={form.jobTitle} onChange={set('jobTitle')} />
          <Select label={t('team')} value={form.team} placeholder={choices.teams.length ? t('choose') : t('noTeamsYet')} options={choices.teamOptions} onChange={set('team')} />
          <Select label={t('manager')} value={form.manager} searchable placeholder={t('choose')} options={choices.peopleOptions.filter((o) => o.value !== employee?.id)} onChange={set('manager')} />
          <Select label={t('location')} value={form.location} placeholder={choices.locations.length ? t('choose') : t('noLocationsYet')} options={locationOptions} onChange={setLocation} />
          <Select label={t('workMode')} value={form.workMode} placeholder={t('choose')} options={WORK_MODES.map((m) => ({ value: m, label: t(`workMode_${m}`) }))} onChange={set('workMode')} />
          {choices.entities.length > 1 ? (
            <Select label={t('legalEntity')} value={form.legalEntity} placeholder={choices.hireEntities[0]?.name} options={choices.hireEntities.map((e) => ({ value: e.id, label: e.name }))} onChange={set('legalEntity')} />
          ) : null}
          <Select
            label={t('workingTime')}
            value={form.template}
            placeholder={templates.length ? t('choose') : t('noTemplatesYet')}
            options={templates.map((x) => ({ value: x.id, label: x.name }))}
            onChange={(v) => {
              setTemplatePicked(true)
              set('template')(v)
            }}
          />
          <Disclosure title={t('moreDetails')}>
            <Stack gap="md">
              <TextField label={t('personnelNumber')} value={form.personnelNumber} placeholder={numbered ? t('personnelNumberAuto') : undefined} onChange={set('personnelNumber')} />
              <Select
                label={t('probationMonths')}
                value=""
                placeholder={t('probationMonthsPick')}
                options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: t('monthsN', { n }) }))}
                onChange={(v) => (v && form.startDate ? setForm((f) => ({ ...f, probationEndDate: addDays(addMonths(f.startDate, Number(v)), -1) })) : undefined)}
              />
              <TextField label={t('probationEndDate')} type="date" value={form.probationEndDate} onChange={set('probationEndDate')} />
              <TextField label={t('contractEndDate')} type="date" value={form.contractEndDate} onChange={set('contractEndDate')} description={t('contractEndHint')} />
              {form.contractEndDate ? <Switch label={t('fixedTermWithReason')} checked={withReason} onChange={setWithReason} /> : null}
              <TextField label={t('collectiveAgreement')} value={form.collectiveAgreement} onChange={set('collectiveAgreement')} />
              <TextField label={t('jobDescription')} multiline value={form.jobDescription} onChange={set('jobDescription')} />
            </Stack>
          </Disclosure>
          {choices.entities.length ? null : <Text tone="muted">{t('firstEntityHint')}</Text>}
        </Stack>
      </Form>
    </Dialog>
  )
}
