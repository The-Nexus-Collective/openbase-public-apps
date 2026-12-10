import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { POSTINGS, type Posting } from '../../shared/legal-facts'
import { PAY_FOR_MANAGERS, type PayForManagers } from '../../shared/pay'
import { DEFAULT_MODES, MODE_FIELDS, SELF_AREAS, SELF_MODES, type SelfArea, type SelfMode } from '../../shared/proposals'
import { attempt, type Rec } from '../hr'
import { useT } from '../i18n'
import { countryOptions } from '../../shared/country-names'

/** A yes-or-no fact HR may leave open, so the apps reading it leave the decision to HR. */
export const OPEN_FACTS = ['open', 'yes', 'no'] as const
export type OpenFact = (typeof OPEN_FACTS)[number]
export const factOf = (v: boolean | null | undefined): OpenFact => (v == null ? 'open' : v ? 'yes' : 'no')
export const boolOf = (v: OpenFact) => (v === 'open' ? null : v === 'yes')

export function DialogActions({ onClose, ready, loading }: { onClose: () => void; ready: boolean; loading: boolean }) {
  const { t } = useT()
  return (
    <>
      <Button onPress={onClose}>{t('cancel')}</Button>
      <Button variant="primary" type="submit" disabled={!ready} loading={loading}>
        {t('save')}
      </Button>
    </>
  )
}

export function EntityDialog({ entity, onClose }: { entity: Rec<'legalEntities'> | 'new' | null; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveLegalEntity')
  const existing = entity && entity !== 'new' ? entity : null
  const [name, setName] = useState('')
  const [country, setCountry] = useState('')
  const [fullTime, setFullTime] = useState('')
  const [next, setNext] = useState('')
  const [keep, setKeep] = useState('')
  const [office, setOffice] = useState({ legalForm: '', registerNumber: '', street: '', postalCode: '', city: '', statementTerms: '' })
  const [currency, setCurrency] = useState('')
  const [dissolvedOn, setDissolvedOn] = useState('')
  const [payForManagers, setPayForManagers] = useState<PayForManagers>('none')
  const [modes, setModes] = useState<Record<SelfArea, SelfMode>>(DEFAULT_MODES)
  const [approveOrg, setApproveOrg] = useState(false)
  const [sector, setSector] = useState(false)
  const [council, setCouncil] = useState(false)
  const [monitoring, setMonitoring] = useState<OpenFact>('open')
  const [monitoringTerms, setMonitoringTerms] = useState('')
  const [postings, setPostings] = useState<Posting[]>([])
  const [postingsUrl, setPostingsUrl] = useState('')
  useEffect(() => {
    setMonitoring(factOf(existing?.monitoring))
    setMonitoringTerms(existing?.monitoringTerms ?? '')
    setPostings(POSTINGS.filter((p) => (existing?.postings ?? []).includes(p)))
    setPostingsUrl(existing?.postingsUrl ?? '')
    setName(existing?.name ?? '')
    setPayForManagers(existing?.payForManagers ?? 'none')
    setModes({ contact: existing?.selfContact ?? DEFAULT_MODES.contact, personalDetails: existing?.selfDetails ?? DEFAULT_MODES.personalDetails, workingTime: existing?.selfWorkingTime ?? DEFAULT_MODES.workingTime })
    setApproveOrg(Boolean(existing?.approveOrgChanges))
    setSector(Boolean(existing?.undeclaredWorkSector))
    setCouncil(Boolean(existing?.worksCouncil))
    setCountry(existing?.country ?? '')
    setFullTime(existing?.fullTimeHours ? String(existing.fullTimeHours) : '')
    setNext(existing?.nextPersonnelNumber ? String(existing.nextPersonnelNumber) : '')
    setKeep(existing?.retentionYears ? String(existing.retentionYears) : '')
    setCurrency(existing?.currency ?? 'EUR')
    setDissolvedOn(existing?.dissolvedOn ?? '')
    setOffice({ legalForm: existing?.legalForm ?? '', registerNumber: existing?.registerNumber ?? '', street: existing?.street ?? '', postalCode: existing?.postalCode ?? '', city: existing?.city ?? '', statementTerms: existing?.statementTerms ?? '' })
    // Filled when another entity is opened, not on every live update of the open one.
  }, [entity === null ? null : (existing?.id ?? 'new')])
  const german = country === 'DE'
  const polish = country === 'PL'
  async function submit() {
    const number = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null)
    const ok = await attempt(() =>
      save.run({ ...(existing ? { legalEntity: existing.id } : {}), name: name.trim(), country: country || null, fullTimeHours: number(fullTime), nextPersonnelNumber: number(next), retentionYears: number(keep), currency: currency.trim().toUpperCase() || null, dissolvedOn: dissolvedOn || null, payForManagers, ...Object.fromEntries(SELF_AREAS.map((a) => [MODE_FIELDS[a], modes[a]])), approveOrgChanges: approveOrg, undeclaredWorkSector: sector, worksCouncil: council, monitoring: boolOf(monitoring), monitoringTerms: monitoringTerms.trim() || null, postings: postings.length ? postings : null, postingsUrl: postingsUrl.trim() || null, ...office }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog open={entity !== null} size="sm" title={existing ? existing.name : t('newLegalEntity')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={name} onChange={setName} required autoFocus />
          <Select label={t('country')} value={country} searchable placeholder={t('choose')} options={countryOptions(locale, country || null)} onChange={setCountry} />
          <TextField label={t('legalForm')} value={office.legalForm} placeholder={german ? t('legalFormExampleDe') : polish ? t('legalFormExamplePl') : undefined} onChange={(v) => setOffice((o) => ({ ...o, legalForm: v }))} />
          <TextField label={t('registerNumber')} value={office.registerNumber} placeholder={german ? t('registerNumberExample') : polish ? t('registerNumberExamplePl') : undefined} onChange={(v) => setOffice((o) => ({ ...o, registerNumber: v }))} />
          <TextField label={t('street')} value={office.street} description={t('officeHint')} onChange={(v) => setOffice((o) => ({ ...o, street: v }))} />
          <TextField label={t('postalCode')} value={office.postalCode} onChange={(v) => setOffice((o) => ({ ...o, postalCode: v }))} />
          <TextField label={t('city')} value={office.city} onChange={(v) => setOffice((o) => ({ ...o, city: v }))} />
          <TextField label={t('fullTimeHours')} type="number" min="1" max="80" step="0.5" suffix="h" value={fullTime} placeholder="40" description={t('fullTimeHint')} onChange={setFullTime} />
          <TextField label={t('nextPersonnelNumber')} type="number" min="1" step="1" value={next} description={t('nextPersonnelNumberHint')} onChange={setNext} />
          <TextField label={t('retentionYears')} type="number" min="1" max="50" step="1" value={keep} placeholder="3" description={t('retentionYearsHint')} onChange={setKeep} />
          <TextField label={t('currency')} value={currency} placeholder="EUR" description={t('currencyHint')} onChange={setCurrency} />
          <Select label={t('payForManagers')} value={payForManagers} options={PAY_FOR_MANAGERS.map((v) => ({ value: v, label: t(`payForManagers_${v}`), description: t(`payForManagers_${v}_hint`) }))} onChange={(v) => setPayForManagers(v as PayForManagers)} />
          <Text tone="muted">{t('selfServiceHint')}</Text>
          {SELF_AREAS.map((area) => (
            <Select key={area} label={t(`self_${area}`)} value={modes[area]} options={SELF_MODES.map((m) => ({ value: m, label: t(`selfMode_${m}`), description: t(`selfMode_${m}_hint`) }))} onChange={(v) => setModes((all) => ({ ...all, [area]: v as SelfMode }))} />
          ))}
          <Switch label={t('approveOrgChanges')} description={t('approveOrgChangesHint')} checked={approveOrg} onChange={setApproveOrg} />
          {german ? <Switch label={t('undeclaredWorkSector')} description={t('undeclaredWorkSectorHint')} checked={sector} onChange={setSector} /> : null}
          <Switch label={t('worksCouncil')} description={t('worksCouncilHint')} checked={council} onChange={setCouncil} />
          <Text tone="muted">{t('monitoringHint')}</Text>
          <Select label={t('monitoring')} value={monitoring} options={OPEN_FACTS.map((v) => ({ value: v, label: t(`fact_${v}`) }))} onChange={(v) => setMonitoring(v as OpenFact)} />
          {monitoring === 'yes' ? <TextField label={t('monitoringTerms')} multiline value={monitoringTerms} description={t('monitoringTermsHint')} onChange={setMonitoringTerms} /> : null}
          {/* The postings are German law (OD14); another country's entity keeps what it had, hidden. */}
          {german ? (
            <>
              <Text tone="muted">{t('postingsHint')}</Text>
              {POSTINGS.map((p) => (
                <Switch key={p} label={t(`posting_${p}`)} checked={postings.includes(p)} onChange={(on) => setPostings((all) => POSTINGS.filter((x) => (x === p ? on : all.includes(x))))} />
              ))}
              <TextField label={t('postingsUrl')} type="url" value={postingsUrl} placeholder="https://" description={t('postingsUrlHint')} onChange={setPostingsUrl} />
            </>
          ) : null}
          <TextField label={t('statementTerms')} multiline value={office.statementTerms} description={t('statementTermsHint')} onChange={(v) => setOffice((o) => ({ ...o, statementTerms: v }))} />
          {existing ? <TextField label={t('dissolvedOn')} type="date" value={dissolvedOn} description={t('dissolvedOnHint')} onChange={setDissolvedOn} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
