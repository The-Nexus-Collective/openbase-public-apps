import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { all, as, day, hr, hrCore, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; reason: string | null; legal: string | null; blocks: boolean; due: string | null }
type Detail = { run: { id: string; state: string }; steps: StepView[]; blocking: string[]; legal: string[]; readyToStart: boolean }

const legalOf = (d: Detail, code: string) => d.steps.find((s) => s.legal === code)!

describe('legal steps from the country packs (O10, §13, §14)', () => {
  it('[S27] HR adds the German pack: its legal steps join the library with a template for Germany; a fixed-term hire gets the paper contract step, conditions without a fact stay for HR', async () => {
    await expect(as('employee').action('seedCountryPack', { country: 'DE' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('seedCountryPack', { country: 'NL' })).rejects.toMatchObject({ status: 400 })
    const seeded = await hr.action<{ steps: number; template: string }>('seedCountryPack', { country: 'DE' })
    const again = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    expect(again.template).toBe(seeded.template)
    const legal = await hr.collection('library').list({ where: { country: 'DE' }, limit: 100 })
    expect(legal.filter((s) => s.legal)).toHaveLength(seeded.steps)
    expect(legal.find((s) => s.legal === 'de.OD8.instruction')).toMatchObject({ kind: 'legal', name: { en: 'Safety instruction before the first work', de: 'Sicherheitsunterweisung vor der ersten Arbeit' } })
    const core = await hrCore([{ start: day(20) }])
    await fakeHolder('employment@1', { records: [{ ...core.records[0]!, contractEndDate: day(400) }] })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    expect(legalOf(d, 'de.OD4.fixedTerm')).toMatchObject({ state: 'open', blocks: true })
    expect(legalOf(d, 'de.OD7.idNotice')).toMatchObject({ state: 'open' })
    expect(legalOf(d, 'de.OD8.instruction')).toMatchObject({ state: 'open' })
    expect(legalOf(d, 'de.OD8.instruction').due! >= day(20)).toBe(true)
    expect(legalOf(d, 'de.OD1.second')).toMatchObject({ due: day(27) })
    expect(d.readyToStart).toBe(false)
  })

  it('[S28] once the pack is in the library, a German template leaves out an always-applying legal step only with a reason', async () => {
    await hr.action('seedCountryPack', { country: 'DE' })
    const laptop = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok') }] })).id
    const base = { name: all(unique('Lean DE')), rules: [{ country: 'DE' }], steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] }
    await expect(hr.action('saveTemplate', base)).rejects.toMatchObject({ status: 400, issues: expect.arrayContaining([expect.stringContaining('engine.legal.dropped')]) })
    const instruction = (await hr.collection('library').list({ where: { country: 'DE' }, limit: 100 })).filter((s) => s.legal && ['de.OD1.first', 'de.OD1.second', 'de.OD1.rest', 'de.OD8.instruction', 'de.OD13.privacy', 'de.OD14.postings', 'de.OD17.review'].includes(s.legal))
    const dropped = Object.fromEntries(instruction.map((s) => [s.id, 'Covered by the group’s own onboarding at the client']))
    const saved = await hr.action<{ id: string }>('saveTemplate', { ...base, dropped })
    expect(saved.id).toBeTruthy()
  })

  it('[S29] a Polish run is ready to start only once the steps before admission to work are done; a run with open legal steps closes only with a reason', async () => {
    const seeded = await hr.action<{ template: string }>('seedCountryPack', { country: 'PL' })
    const core = await hrCore([{ start: day(15), country: 'PL' }])
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    expect(legalOf(d, 'pl.OP1.contract')).toMatchObject({ state: 'open', blocks: true })
    expect(legalOf(d, 'pl.OP9.monitoring')).toMatchObject({ state: 'open' })
    expect(legalOf(d, 'pl.OP14.language')).toMatchObject({ state: 'open' })
    // Seven days after admission: the first working day, which may fall after a weekend start.
    expect(legalOf(d, 'pl.OP17.conditions').due! >= day(22)).toBe(true)
    expect(d.blocking.length).toBeGreaterThan(5)
    await expect(hr.action('closeRun', { run: run!.id })).rejects.toMatchObject({ status: 400 })
    await hr.action('closeRun', { run: run!.id, reason: 'Hire withdrawn before the start' })
    expect(await hr.collection('runs').get(run!.id)).toMatchObject({ state: 'closed', reason: 'Hire withdrawn before the start' })
  })

  it('[S30] a step whose fact rules it out is skipped with the reason: no fixed term, an adult (HR Core’s age bands)', async () => {
    const seeded = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    const core = await hrCore([{ start: day(25) }])
    await fakeHolder('employment@1', { records: core.records, answers: { ageBands: { result: { employment: core.refs[0], from: day(25), to: day(25), bands: [{ from: day(25), to: day(25), under: null }] } } } })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    expect(legalOf(d, 'de.OD4.fixedTerm')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:fixedTerm' })
    expect(legalOf(d, 'de.OD10.minorExam')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:minor' })
    expect(legalOf(d, 'de.OD9.checkups')).toMatchObject({ state: 'open' })
    const rules = await hr.action<{ items: { country: string; state: string; added: boolean }[] }>('countryRules', {})
    expect(rules.items).toEqual(expect.arrayContaining([expect.objectContaining({ country: 'DE', state: 'not-reviewed', added: true })]))
    await settle()
  })

  it('[S39] HR Core’s facts decide the steps: a fixed-term contract kind, no work permit needed, no § 2a sector', async () => {
    const seeded = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    const core = await hrCore([{ start: day(25) }], { entity: { undeclaredWorkSector: false } })
    const employment = core.refs[0]!
    const holder = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, contractKind: 'fixed-term' }], answers: { workPermit: { result: { employment, on: day(25), needed: false, valid: null } } } })
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    expect(legalOf(d, 'de.OD4.fixedTerm')).toMatchObject({ state: 'open' })
    expect(legalOf(d, 'de.OD5.permit')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:foreigner' })
    expect(legalOf(d, 'de.OD7.idNotice')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:sector' })
    const calls = (await holder.calls()) as { action: string; input: Record<string, unknown> }[]
    expect(calls.find((c) => c.action === 'workPermit')?.input).toEqual({ employment, on: day(25) })
    await settle()
  })
})
