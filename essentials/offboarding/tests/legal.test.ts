import { describe, expect, it } from 'vitest'
import type { Problem } from '../engine'
import { all, as, day, hr, hrCore, unique } from './helpers'

type Step = { id: string; key: string; state: string; legal: string | null; reason: string | null; due: string | null }

describe('legal steps of the country packs (O10, §16, §17)', () => {
  it('[S37] HR adds the German pack: legal steps, the hand-over and the leave certificate, with a template for Germany; adding again updates it', async () => {
    await expect(as('employee').action('seedCountryPack', { country: 'DE' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('seedCountryPack', { country: 'NL' })).rejects.toMatchObject({ status: 400 })
    const first = await hr.action<{ steps: number; template: string }>('seedCountryPack', { country: 'DE' })
    const again = await hr.action<{ steps: number; template: string }>('seedCountryPack', { country: 'DE' })
    expect(again.template).toBe(first.template)
    const tpl = await hr.collection('templates').get(first.template)
    expect(tpl).toMatchObject({ rules: [{ country: 'DE' }] })
    expect((tpl!.steps as { key: string }[]).map((s) => s.key)).toEqual(['de-OD18-claim', 'de-OD21-jobSeeking', 'de-OD27-immigration', 'de-OD28-checkups', 'de-OD29-property', 'de-payroll-deregistration', 'common-finalMeeting', 'common-accounts', 'common-reference', 'common-exitInterview', 'de-leaveCertificate'])
    const rules = await hr.action<{ items: { country: string; state: string; added: boolean }[] }>('countryRules', {})
    expect(rules.items).toEqual(expect.arrayContaining([{ country: 'DE', state: 'not-reviewed', steps: 5, added: true }]))
  })

  it('[S38] a German template keeps the legal steps that apply to every exit, or names a reason for leaving one out', async () => {
    await hr.action('seedCountryPack', { country: 'DE' })
    const lib = await hr.collection('library').list({ where: { country: 'DE' }, limit: 50 })
    const property = lib.find((s) => s.legal === 'de.OD29.property')!
    const claim = lib.find((s) => s.legal === 'de.OD18.claim')!
    const base = { name: all(unique('DE short')), rules: [{ country: 'DE' }], steps: [{ key: 'claim', step: claim.id, responsible: [{ role: 'hr' }], deadline: { anchor: 'notice', offset: 3, unit: 'weeks' } }] }
    await expect(hr.action('saveTemplate', base)).rejects.toMatchObject({ status: 400, issues: [`${property.id}: engine.legal.dropped`] })
    const saved = await hr.action<{ problems: Problem[] }>('saveTemplate', { ...base, dropped: { [property.id]: 'Nobody here has company property' } })
    expect(saved.problems.map((p) => p.code)).not.toContain('engine.legal.dropped')
    const pl = await hr.action<{ problems: Problem[] }>('saveTemplate', { name: all(unique('PL before pack')), rules: [{ country: 'PL' }], steps: [{ key: 'claim', step: claim.id, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }] })
    expect(pl.problems.map((p) => p.code)).toContain('ofb.pack.missing')
  })

  it('[S39] a resignation starts the German pack’s run with the steps that need the employer’s notice skipped and the reason kept; the job-seeking notice stays', async () => {
    const core = await hrCore([{ exit: day(40), exitType: 'resignation' }])
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    await fakeHolder('employment@1', { records: core.records, answers: { workPermit: { result: { employment: core.refs[0], on: day(40), needed: false, valid: null } } } })
    const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    // Tests share one environment: the run gets the pack's template by name, not by rule order.
    await hr.action('startOffboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const steps = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps
    const by = (k: string) => steps.find((s) => s.key === k)!
    expect(by('de-OD18-claim')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:byEmployer' })
    expect(by('de-OD27-immigration')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:permit' })
    expect(by('de-OD21-jobSeeking')).toMatchObject({ state: 'open', due: null })
    expect(by('de-OD28-checkups')).toMatchObject({ state: 'open' })
    expect(by('de-OD29-property')).toMatchObject({ state: 'open', due: day(40) })
    expect(by('de-leaveCertificate')).toMatchObject({ state: 'open', due: day(40) })
    await hr.action('setNotice', { run: run!.id, on: day(0) })
    expect((await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps.find((s) => s.key === 'de-OD21-jobSeeking')).toMatchObject({ due: day(0) })
  })

  it('[S40] a Polish notice by the employer waits for the union, and HR sees the notice period and its end', async () => {
    const core = await hrCore([{ exit: day(60), country: 'PL', worksCouncil: true, more: { exitMode: 'notice-by-employer', exitLegalBasis: 'art. 30 § 1 pkt 2 KP', contractKind: 'indefinite', startDate: '2020-01-01' } }])
    const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'PL' })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const checks = await hr.action<{ checks: { code: string; state: string }[]; noticePeriod: { n: number; unit: string; end: string } | null }>('stopChecks', { run: run!.id })
    expect(checks.checks).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'pl.OP19.union', state: 'open' })]))
    expect(checks.noticePeriod).toMatchObject({ n: 3, unit: 'months' })
    await hr.action('recordHearing', { run: run!.id, heardOn: day(-6), kind: 'ordinary', answer: 'none' })
    expect((await hr.action<{ checks: { code: string; state: string }[] }>('stopChecks', { run: run!.id })).checks.find((c) => c.code === 'pl.OP19.union')).toMatchObject({ state: 'ok' })
    const steps = (await hr.action<{ steps: Step[] }>('getRun', { run: run!.id })).steps
    expect(steps.find((s) => s.key === 'pl-OP19-notice')).toMatchObject({ state: 'open', legal: 'pl.OP19.notice' })
    expect(steps.map((s) => s.key)).toEqual(expect.arrayContaining(['pl-workCertificate', 'pl-retentionNotice', 'pl-payroll-deregistration']))
  })
})
