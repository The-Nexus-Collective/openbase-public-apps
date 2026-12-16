import { describe, expect, it } from 'vitest'
import type { Problem } from '../engine'
import { all, as, day, hr, hrCore, people, unique } from './helpers'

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
    expect((tpl!.steps as { key: string }[]).map((s) => s.key)).toEqual(['de-OD18-claim', 'de-OD21-jobSeeking', 'de-OD27-immigration', 'de-OD28-checkups', 'de-OD29-property', 'de-payroll-deregistration', 'common-finalMeeting', 'common-accounts', 'common-reference', 'common-exitInterview', 'common-handOverWork', 'common-returnProperty', 'de-leaveCertificate'])
    expect(first.steps).toBe(13)
    const rules = await hr.action<{ items: { country: string; state: string; added: boolean; template: string | null; steps: number; documents: string[] }[] }>('countryRules', {})
    expect(rules.items).toEqual(expect.arrayContaining([{ country: 'DE', state: 'active', asOf: '2026-12-08', added: true, template: first.template, steps: 13, documents: ['de.leaveCertificate'] }]))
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

  it('[S57] a Polish notice hears the union and checks pregnancy and parental leave (art. 177, 186⁸ KP); a qualified e-signature is written form', async () => {
    const core = await hrCore([{ exit: day(90), country: 'PL', worksCouncil: true, exitType: 'dismissal', more: { exitMode: 'notice-by-employer', exitLegalBasis: 'art. 30 § 1 pkt 2 KP', contractKind: 'indefinite', startDate: '2020-01-01' } }])
    const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'PL' })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    type Checks = { checks: { code: string; state: string; needs?: string }[]; representation: string | null; forms: string[] }
    const first = await hr.action<Checks>('stopChecks', { run: run!.id })
    expect(first).toMatchObject({ representation: 'union', forms: ['paper', 'qualified'] })
    // Without HR Leave's answer the protection is not known (the pack's scenarios hold a protected person, pl-28).
    expect(first.checks).toEqual([
      expect.objectContaining({ code: 'pl.OP19.union', state: 'open', needs: 'hearUnion' }),
      expect.objectContaining({ code: 'pl.OP19.maternity', state: 'unknown' }),
      expect.objectContaining({ code: 'pl.OP19.parentalLeave', state: 'unknown' }),
    ])
    await hr.action('recordHearing', { run: run!.id, heardOn: day(-6), kind: 'ordinary', answer: 'none' })
    const send = { run: run!.id, signedAs: 'qualified', sentOn: day(0), how: 'handedOver', deliveredOn: day(0) }
    await expect(hr.action('recordDismissal', send)).rejects.toMatchObject({ status: 400, issues: ['pl.OP19.maternity', 'pl.OP19.parentalLeave'] })
    const reasons = { 'pl.OP19.maternity': 'The person confirmed in writing she is not pregnant', 'pl.OP19.parentalLeave': 'No parental leave was requested' }
    // No signature named, or a simple one, never meets the written form.
    await expect(hr.action('recordDismissal', { ...send, signedAs: undefined, reasons })).rejects.toMatchObject({ status: 400, issues: ['signedAs'] })
    await hr.action('recordDismissal', { ...send, reasons })
    expect(await hr.collection('runs').get(run!.id)).toMatchObject({ dismissal: { form: 'qualified', sentOn: day(0), reasons }, noticeOn: day(0) })
  })

  it('[S58] a German dismissal signed with a qualified e-signature is refused: only paper meets § 623 BGB', async () => {
    const core = await hrCore([{ exit: day(90), exitType: 'resignation' }])
    const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    expect(await hr.action('stopChecks', { run: run!.id })).toMatchObject({ representation: 'worksCouncil', forms: ['paper'] })
    await expect(hr.action('recordDismissal', { run: run!.id, signedAs: 'qualified', sentOn: day(0), how: 'handedOver' })).rejects.toMatchObject({ status: 400, issues: ['signedAs'] })
    await hr.action('recordDismissal', { run: run!.id, signedAs: 'paper', sentOn: day(0), how: 'handedOver' })
  })

  it('[S60] the leaver has steps of their own: once HR releases the run they hand over their work and give back company property', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    type Mine = { steps: { id: string; key?: string; name?: unknown }[]; own: { id: string }[] }
    expect((await as('employee').action<Mine>('myTasks', {})).own.map((r) => r.id)).not.toContain(run!.id)
    await hr.action('releaseRun', { run: run!.id })
    const steps = (await hr.action<{ steps: (Step & { people: string[] })[] }>('getRun', { run: run!.id })).steps
    const own = steps.filter((s) => s.key === 'common-handOverWork' || s.key === 'common-returnProperty')
    expect(own.map((s) => [s.key, s.people])).toEqual([['common-handOverWork', [people.employee.id]], ['common-returnProperty', [people.employee.id]]])
    const mine = await as('employee').action<Mine>('myTasks', {})
    expect(mine.own.map((r) => r.id)).toContain(run!.id)
    expect(mine.steps.map((s) => s.id)).toEqual(expect.arrayContaining(own.map((s) => s.id)))
    await as('employee').action('completeStep', { step: own[1]!.id, answers: { returned: true, items: 'Laptop, badge' } })
    expect(await hr.collection('steps').get(own[1]!.id)).toMatchObject({ state: 'done' })
  })
})
