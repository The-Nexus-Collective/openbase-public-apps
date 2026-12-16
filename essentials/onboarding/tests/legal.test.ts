import { beforeAll, describe, expect, it } from 'vitest'
import { repeatKey } from '../server/added'
import { PACKS } from '../rules/registry'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { all, as, countryPack, day, hr, hrCore, packTemplate, people, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; reason: string | null; legal: string | null; blocks: boolean; due: string | null }
type Detail = { run: { id: string; state: string }; steps: StepView[]; blocking: string[]; legal: string[]; readyToStart: boolean }

const legalOf = (d: Detail, code: string) => d.steps.find((s) => s.legal === code)!

const packs: Partial<Record<'DE' | 'PL', Promise<{ steps: number; template: string }>>> = {}
const pack = (country: 'DE' | 'PL') => (packs[country] ??= hr.action<{ steps: number; template: string }>('seedCountryPack', { country }))

beforeAll(async () => {
  await countryPack('DE')
  await countryPack('PL')
})

describe('legal steps from the country packs (O10, §13, §14)', () => {
  it('[S27] HR adds the German pack: its legal steps join the library with a template for Germany', async () => {
    await expect(as('employee').action('seedCountryPack', { country: 'DE' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('seedCountryPack', { country: 'NL' })).rejects.toMatchObject({ status: 400 })
    const seeded = await pack('DE')
    const again = await hr.action<{ template: string }>('seedCountryPack', { country: 'DE' })
    expect(again.template).toBe(seeded.template)
    const legal = await hr.collection('library').list({ where: { country: 'DE' }, limit: 100 })
    expect(legal.filter((s) => s.legal)).toHaveLength(PACKS.DE!.steps.length)
    // The answer counts every step of the template: the legal steps for everyone, the hand-overs, the document to sign.
    expect(seeded.steps).toBe(((await hr.collection('templates').get(seeded.template))!.steps as unknown[]).length)
    expect(legal.find((s) => s.legal === 'de.OD8.instruction')).toMatchObject({ kind: 'legal', name: { en: 'Safety instruction before the first work', de: 'Sicherheitsunterweisung vor der ersten Arbeit' } })
    // The statement is written and filed in HR Core; the step says where (OD1, OD3, OP17).
    expect((legal.find((s) => s.legal === 'de.OD1.first')!.items as { key: string; type: string }[])[0]).toMatchObject({ key: 'how', type: 'text' })
  })

  it('[S27] a fixed-term hire under the German pack gets the paper contract step, conditions without a fact stay for HR', async () => {
    const seeded = await packTemplate('DE', ['de.OD4.fixedTerm', 'de.OD7.idNotice', 'de.OD8.instruction', 'de.OD1.second'])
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
    await pack('DE')
    const laptop = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'ok', type: 'checkbox', label: all('Ok') }] })).id
    const base = { name: all(unique('Lean DE')), rules: [{ country: 'DE' }], steps: [{ key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] }
    await expect(hr.action('saveTemplate', base)).rejects.toMatchObject({ status: 400, issues: expect.arrayContaining([expect.stringContaining('engine.legal.dropped')]) })
    const instruction = (await hr.collection('library').list({ where: { country: 'DE' }, limit: 100 })).filter((s) => s.legal && ['de.OD1.first', 'de.OD1.second', 'de.OD1.rest', 'de.OD8.instruction', 'de.OD13.privacy', 'de.OD14.postings', 'de.OD17.review'].includes(s.legal))
    const dropped = Object.fromEntries(instruction.map((s) => [s.id, 'Covered by the group’s own onboarding at the client']))
    const saved = await hr.action<{ id: string }>('saveTemplate', { ...base, dropped })
    expect(saved.id).toBeTruthy()
  })

  it('[S29] a Polish run is ready to start only once the steps before admission to work are done; a run with open legal steps closes only with a reason', async () => {
    const seeded = await packTemplate('PL', (s) => !!s.blocks || ['pl-OP9-monitoring', 'pl-OP14-language', 'pl-OP17-conditions'].includes(s.key))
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
    const seeded = await pack('DE')
    const { template } = await packTemplate('DE', ['de.OD4.fixedTerm', 'de.OD10.minorExam', 'de.OD9.checkups'])
    const core = await hrCore([{ start: day(25) }])
    await fakeHolder('employment@1', { records: core.records, answers: { ageBands: { result: { employment: core.refs[0], from: day(25), to: day(25), bands: [{ from: day(25), to: day(25), under: null }] } } } })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const d = await hr.action<Detail>('getRun', { run: run!.id })
    expect(legalOf(d, 'de.OD4.fixedTerm')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:fixedTerm' })
    expect(legalOf(d, 'de.OD10.minorExam')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:minor' })
    expect(legalOf(d, 'de.OD9.checkups')).toMatchObject({ state: 'open' })
    const rules = await hr.action<{ items: { country: string; state: string; added: boolean; template: string | null; steps: number; documents: string[] }[] }>('countryRules', {})
    expect(rules.items).toEqual(expect.arrayContaining([expect.objectContaining({ country: 'DE', state: 'active', asOf: '2026-12-08', added: true, template: seeded.template, steps: (await countryPack('DE')).steps.length })]))
    await settle()
  })

  it('[S39] HR Core’s facts decide the steps: a fixed-term contract kind, no work permit needed, no § 2a sector', async () => {
    const seeded = await packTemplate('DE', ['de.OD4.fixedTerm', 'de.OD5.permit', 'de.OD7.idNotice'])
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

describe('legal steps that follow the person after the start (OD2, OD3, OD8, OD11, OP2)', () => {
  const runOf = async (employment: string) => (await hr.collection('runs').list({ where: { employment }, limit: 5 }))[0]!

  it('[S48] in a § 2a sector the statement of terms is signed on paper before the first work; elsewhere that step does not apply', async () => {
    const seeded = await packTemplate('DE', ['de.OD2.paper'])
    const inSector = await hrCore([{ start: day(25) }], { entity: { undeclaredWorkSector: true } })
    await hr.action('startOnboarding', { employment: inSector.refs[0]!, template: seeded.template })
    const d = await hr.action<Detail>('getRun', { run: (await runOf(inSector.refs[0]!)).id })
    expect(legalOf(d, 'de.OD2.paper')).toMatchObject({ state: 'open', blocks: true })
    expect(d.steps.some((s) => s.legal === 'de.OD3.change' || s.legal === 'de.OD8.repeat')).toBe(false)
    const elsewhere = await hrCore([{ start: day(25) }], { entity: { undeclaredWorkSector: false } })
    await hr.action('startOnboarding', { employment: elsewhere.refs[0]!, template: seeded.template })
    const e = await hr.action<Detail>('getRun', { run: (await runOf(elsewhere.refs[0]!)).id })
    expect(legalOf(e, 'de.OD2.paper')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:sector' })
    await settle()
  })

  it('[S49] a term HR Core changes adds no step: HR Core’s person page shows the statement owed, and the first statement step says so', async () => {
    const seeded = await packTemplate('DE', ['de.OD1.first'])
    const core = await hrCore([{ start: day(25) }])
    const employment = core.refs[0]!
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const run = await runOf(employment)
    const change = async (jobTitle: string) => {
      const holder = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, jobTitle }] })
      await holder.raise('changed', employment)
      await settle()
      return hr.action<Detail>('getRun', { run: run.id })
    }
    const first = legalOf(await change('Senior Engineer'), 'de.OD1.first')
    await hr.action('completeStep', { step: first.id, answers: { handedOver: true, on: day(0) } })
    await settle()
    const d = await change('Lead Engineer')
    expect(d.steps.some((s) => s.legal === 'de.OD3.change')).toBe(false)
    const [lib] = await hr.collection('library').list({ where: { legal: 'de.OD1.first', archived: false }, limit: 1 })
    expect((lib!.items as { key: string; type: string }[]).find((i) => i.key === 'changes')).toMatchObject({ type: 'text' })
  })

  it('[S50] the yearly safety instruction falls due again a year after it was given: in the open run, or in a run of its own once the onboarding closed', async () => {
    const seeded = await packTemplate('DE', ['de.OD8.instruction', 'de.OD13.privacy'])
    const core = await hrCore([{ start: day(-340) }])
    const employment = core.refs[0]!
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const run = await runOf(employment)
    const detail = () => hr.action<Detail>('getRun', { run: run.id })
    const yearAfter = (d: string) => {
      const at = new Date(`${d}T00:00:00Z`)
      at.setUTCMonth(at.getUTCMonth() + 12)
      return at.toISOString().slice(0, 10)
    }
    await hr.action('completeStep', { step: legalOf(await detail(), 'de.OD8.instruction').id, answers: { on: day(-350), topics: 'Workplace, fire exits' } })
    await settle()
    expect(legalOf(await detail(), 'de.OD8.repeat')).toMatchObject({ state: 'open', due: yearAfter(day(-350)) })
    // Given again and the onboarding closed before the repeat falls due: the next one comes in a run of its own. Given
    // a year before day 31, its timer waits until tomorrow (30 days ahead), so it cannot fire before HR closes the run.
    const yearBefore = (d: string) => {
      const at = new Date(`${d}T00:00:00Z`)
      at.setUTCMonth(at.getUTCMonth() - 12)
      return at.toISOString().slice(0, 10)
    }
    const given = yearBefore(day(31))
    await hr.action('completeStep', { step: legalOf(await detail(), 'de.OD8.repeat').id, answers: { on: given, topics: 'Workplace, fire exits' } })
    await settle()
    await hr.action('closeRun', { run: run.id, reason: 'Onboarding finished' })
    await settle()
    expect((await hr.collection('runs').list({ where: { employment }, limit: 5 })).some((r) => r.repeat)).toBe(false)
    await hr.triggers.fire('repeatTimer', repeatKey(employment, 'de.OD8.repeat'))
    await settle()
    const again = (await hr.collection('runs').list({ where: { employment }, limit: 5 })).find((r) => r.repeat)!
    expect(again).toMatchObject({ state: 'open', repeat: true, person: people.employee.id })
    const d = await hr.action<Detail>('getRun', { run: again.id })
    expect(d.steps.map((s) => [s.legal, s.state, s.due])).toEqual([['de.OD8.repeat', 'open', yearAfter(given)]])
    expect((await as('manager').action<Detail>('getRun', { run: again.id })).steps).toHaveLength(1)
  })

  it('[S51] a Polish fixed term beyond 33 months or three contracts needs the labour inspector notice; one within the limits does not', async () => {
    const seeded = await packTemplate('PL', ['pl.OP2.oip'])
    const start = async (contracts: number, days: number) => {
      const core = await hrCore([{ start: day(10), country: 'PL' }])
      const employment = core.refs[0]!
      await fakeHolder('employment@1', { records: [{ ...core.records[0]!, contractKind: 'fixed-term' }], answers: { fixedTerms: { result: { employment, contractKind: 'fixed-term', contracts, days } } } })
      await hr.action('startOnboarding', { employment, template: seeded.template })
      return legalOf(await hr.action<Detail>('getRun', { run: (await runOf(employment)).id }), 'pl.OP2.oip')
    }
    expect(await start(4, 700)).toMatchObject({ state: 'open' })
    expect(await start(2, 1100)).toMatchObject({ state: 'open' })
    expect(await start(2, 700)).toMatchObject({ state: 'skipped', reason: 'does-not-apply:beyondFixedTermLimits' })
    await settle()
  })
})

describe('HR Core’s job and employer facts decide and fill legal steps (OD9, OD11, OD14, OP4, OP9)', () => {
  const runOf = async (employment: string) => (await hr.collection('runs').list({ where: { employment }, limit: 5 }))[0]!
  type Full = { id: string; legal: string | null; state: string; reason: string | null; answers: Record<string, unknown>; items: { key: string; body?: Record<string, string> }[] }

  it('[S64] a German job with check-ups and food work gets both steps, the occasions as the reason; the postings that apply and where they hang fill the postings step; a job without them skips them', async () => {
    const seeded = await packTemplate('DE', ['de.OD9.checkups', 'de.OD11.foodWork', 'de.OD14.postings'])
    const core = await hrCore([{ start: day(25) }], { entity: { postings: ['agg', 'arbzg'], postingsUrl: 'https://intranet.acme.test/aushang' } })
    const employment = core.refs[0]!
    await fakeHolder('employment@1', { records: core.records, answers: { jobFacts: { result: { employment, foodWork: true, checkupsSet: true, checkups: ['Bildschirmarbeit', 'Nachtarbeit'] } } } })
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const d = await hr.action<{ steps: Full[] }>('getRun', { run: (await runOf(employment)).id })
    const of = (code: string) => d.steps.find((s) => s.legal === code)!
    expect(of('de.OD9.checkups')).toMatchObject({ state: 'open', answers: { reason: 'Bildschirmarbeit, Nachtarbeit' } })
    expect(of('de.OD11.foodWork')).toMatchObject({ state: 'open' })
    expect(of('de.OD14.postings')).toMatchObject({ answers: { where: 'https://intranet.acme.test/aushang' } })
    expect(of('de.OD14.postings').items.find((i) => i.key === 'which')?.body?.de).toBe('Allgemeines Gleichbehandlungsgesetz (AGG) mit der Beschwerdestelle\nArbeitszeitgesetz (ArbZG) und die geltenden Arbeitszeitregelungen')
    const other = await hrCore([{ start: day(25) }])
    const plain = other.refs[0]!
    await fakeHolder('employment@1', { records: other.records, answers: { jobFacts: { result: { employment: plain, foodWork: false, checkupsSet: true, checkups: [] } } } })
    await hr.action('startOnboarding', { employment: plain, template: seeded.template })
    const e = await hr.action<{ steps: Full[] }>('getRun', { run: (await runOf(plain)).id })
    expect(e.steps.find((s) => s.legal === 'de.OD9.checkups')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:checkups' })
    expect(e.steps.find((s) => s.legal === 'de.OD11.foodWork')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:foodWork' })
    await settle()
  })

  it('[S65] a Polish employer with monitoring shows new hires its information before work; a sanitary job needs the certificate; without monitoring the step is skipped', async () => {
    const seeded = await packTemplate('PL', ['pl.OP9.monitoring', 'pl.OP4.sanitary'])
    const core = await hrCore([{ start: day(15), country: 'PL' }], { plEntity: { monitoring: true, monitoringTerms: 'Kamery w magazynie, bez nagrań dźwięku.' } })
    const employment = core.refs[0]!
    await fakeHolder('employment@1', { records: core.records, answers: { jobFacts: { result: { employment, foodWork: true, checkupsSet: false, checkups: [] } } } })
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const d = await hr.action<{ steps: Full[] }>('getRun', { run: (await runOf(employment)).id })
    const op9 = d.steps.find((s) => s.legal === 'pl.OP9.monitoring')!
    expect(op9.state).toBe('open')
    expect(op9.items.find((i) => i.key === 'terms')?.body?.pl).toBe('Kamery w magazynie, bez nagrań dźwięku.')
    expect(d.steps.find((s) => s.legal === 'pl.OP4.sanitary')).toMatchObject({ state: 'open' })
    const other = await hrCore([{ start: day(15), country: 'PL' }], { plEntity: { monitoring: false } })
    await hr.action('startOnboarding', { employment: other.refs[0]!, template: seeded.template })
    const e = await hr.action<{ steps: Full[] }>('getRun', { run: (await runOf(other.refs[0]!)).id })
    expect(e.steps.find((s) => s.legal === 'pl.OP9.monitoring')).toMatchObject({ state: 'skipped', reason: 'does-not-apply:monitoring' })
    await settle()
  })
})

describe('working-time values from Time (OP17)', () => {
  type Full = { legal: string | null; items: { key: string; body?: Record<string, string> }[] }
  const timeOf = async (employment: string) => {
    const [run] = await hr.collection('runs').list({ where: { employment }, limit: 1 })
    const d = await hr.action<{ steps: Full[] }>('getRun', { run: run!.id })
    return d.steps.find((s) => s.legal === 'pl.OP17.conditions')!.items.find((i) => i.key === 'time')!
  }

  it('[S73] the Polish information on conditions shows the night time and settlement period Time counts with, and where each comes from; without Time’s answer it says where to let Onboarding ask', async () => {
    const seeded = await packTemplate('PL', ['pl.OP17.conditions'])
    const core = await hrCore([{ start: day(15), country: 'PL' }])
    const employment = core.refs[0]!
    await fakeHolder('time-settings@1', {
      records: [{ legalEntity: core.pl, validFrom: '2026-01-01' }],
      answers: {
        settings: {
          result: {
            on: day(15),
            country: 'PL',
            nightWindow: { from: '21:00', to: '05:00', basis: 'work-regulations', validFrom: '2026-01-01', reference: 'Regulamin pracy z 2026-01-01' },
            period: { months: 4, startMonth: 1, from: '2027-01-01', to: '2027-04-30', basis: 'default', source: 'art. 129 § 1 KP' },
          },
        },
      },
    })
    await hr.action('startOnboarding', { employment, template: seeded.template })
    const shown = await timeOf(employment)
    expect(shown.body?.pl).toContain('Pora nocna: 21:00–05:00 (regulamin pracy: Regulamin pracy z 2026-01-01)')
    expect(shown.body?.pl).toContain('długość w miesiącach: 4 (domyślne ustawienie HR Czas pracy')
    expect(shown.body?.en).toContain('Night time: 21:00–05:00 (work regulations: Regulamin pracy z 2026-01-01)')
    for (const l of ['en', 'de', 'pl', 'nb']) expect(shown.body?.[l]?.split('\n')).toHaveLength(2)

    // Time does not let Onboarding ask (no app is named by default): the step keeps its text on where to tick it.
    const other = await hrCore([{ start: day(15), country: 'PL' }])
    await fakeHolder('time-settings@1', { answers: { settings: { error: { status: 403, message: 'Not named' } } } })
    await hr.action('startOnboarding', { employment: other.refs[0]!, template: seeded.template })
    expect((await timeOf(other.refs[0]!)).body).toBeUndefined()
    await settle()
  })
})

describe('a legal step that stops blocking (O10, OPEN-286)', () => {
  it('[S101] HR stops a legal step blocking "Ready to start" only with a reason; the run keeps the change in its history for HR', async () => {
    const seeded = await pack('PL')
    const core = await hrCore([{ start: day(16), country: 'PL' }])
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: seeded.template })
    const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
    const contract = legalOf(await hr.action<Detail>('getRun', { run: run!.id }), 'pl.OP1.contract')
    expect(contract).toMatchObject({ blocks: true })
    await expect(hr.action('editRunStep', { step: contract.id, blocks: false })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('reason')] })
    await expect(hr.action('editRunStep', { step: contract.id, blocks: false, reason: '   ' })).rejects.toMatchObject({ status: 400 })
    await hr.action('editRunStep', { step: contract.id, blocks: false, reason: 'Signed contract arrives by courier; the start goes ahead' })
    const after = await hr.action<Detail & { run: { history: { step: string; what: string; reason: string | null; by: string | null }[] } }>('getRun', { run: run!.id })
    expect(legalOf(after, 'pl.OP1.contract')).toMatchObject({ blocks: false })
    expect(after.run.history).toEqual([expect.objectContaining({ step: contract.id, what: 'blocksOff', reason: 'Signed contract arrives by courier; the start goes ahead', by: people.admin.id })])
    // Blocking again needs no reason and is kept too.
    await hr.action('editRunStep', { step: contract.id, blocks: true })
    expect((await hr.collection('runs').get(run!.id))!.history).toHaveLength(2)
  })
})
