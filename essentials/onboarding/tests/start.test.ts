import { describe, expect, it } from 'vitest'
import { startKey } from '../server/start'
import { as, day, hr, hrCore, officeTemplate, settle } from './helpers'

const runOf = async (employment: string) => (await hr.collection('runs').list({ where: { employment }, limit: 1 }))[0]
const missOf = async (employment: string) => (await hr.collection('starts').list({ where: { employment }, limit: 1 }))[0]
const told = async (miss: string) => (await as('admin').notifications.list({ limit: 100 })).items.filter((n) => n.record.collection === 'starts' && n.record.id === miss)

describe('a hire starts its onboarding on its own, or HR hears why not (OPEN-224)', () => {
  it('[S80] a hire at a legal entity HR Core gives with its country starts a run with the template for that country', async () => {
    const core = await hrCore([{ start: day(12), country: 'SE' }])
    // A country rule, as the packs' templates have it: the run hangs on the legal entity's country, read as the app.
    await officeTemplate({ country: 'SE', legalEntity: core.se })
    await core.employments.raise('hired', core.refs[0]!)
    await settle()
    const run = await runOf(core.refs[0]!)
    expect(run).toMatchObject({ state: 'open', country: 'SE', total: 3 })
    expect(await missOf(core.refs[0]!)).toBeUndefined()
  })

  it('[S81] when HR Core does not give the legal entity, no run starts on a guess: the app asks again, then tells HR, and HR starts it by hand', async () => {
    const seId = crypto.randomUUID()
    const core = await hrCore([{ start: day(12), country: 'SE' }], { seEntity: { id: seId, readable: false } })
    const { template } = await officeTemplate({ country: 'SE', legalEntity: core.se })
    const employment = core.refs[0]!
    await core.employments.raise('hired', employment)
    await settle()
    expect(await runOf(employment)).toBeUndefined()
    // Nothing is told while the app still asks again.
    expect(await missOf(employment)).toBeUndefined()
    for (let attempt = 0; attempt < 3; attempt++) {
      await hr.triggers.fire('startTimer', startKey(employment))
      await settle()
    }
    expect(await runOf(employment)).toBeUndefined()
    const miss = await missOf(employment)
    expect(miss).toMatchObject({ problem: 'unread' })
    expect((await told(miss!.id)).map((n) => n.title)).toEqual(['No onboarding started for New0 Hire'])
    const listed = await hr.action<{ items: { employment: string; problem: string | null }[] }>('hiresWithoutRun', {})
    expect(listed.items.find((h) => h.employment === employment)).toMatchObject({ problem: 'unread' })
    // HR naming the template decides the steps; the kept reason goes.
    await hr.action('startOnboarding', { employment, template })
    expect(await runOf(employment)).toMatchObject({ state: 'open' })
    expect(await missOf(employment)).toBeUndefined()
    const runs = await hr.triggers.runs({ trigger: 'startTimer' })
    expect(runs.filter((r) => r.status === 'failed')).toEqual([])
  })

  it('[S82] when HR Core answers on a later try, the run starts then and HR is not told', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const seId = crypto.randomUUID()
    const core = await hrCore([{ start: day(12), country: 'SE' }], { seEntity: { id: seId, readable: false } })
    await officeTemplate({ country: 'SE', legalEntity: core.se })
    const employment = core.refs[0]!
    await core.employments.raise('hired', employment)
    await settle()
    expect(await runOf(employment)).toBeUndefined()
    // HR Core lets the app read the legal entity now: the same records, readable.
    await fakeHolder('legal-entity@1', { records: [{ id: seId, name: 'Acme AB', country: 'SE' }] })
    await hr.triggers.fire('startTimer', startKey(employment))
    await settle()
    expect(await runOf(employment)).toMatchObject({ state: 'open', country: 'SE' })
    expect(await missOf(employment)).toBeUndefined()
  })

  it('[S83] a hire no template fits is kept with the reason and HR is told once', async () => {
    const core = await hrCore([{ start: day(15), country: 'SE', relationship: 'intern' }])
    await officeTemplate({ country: 'SE', legalEntity: core.se, relationship: 'contractor' })
    const employment = core.refs[0]!
    await core.employments.raise('hired', employment)
    await settle()
    await core.employments.raise('hired', employment)
    await settle()
    expect(await runOf(employment)).toBeUndefined()
    const miss = await missOf(employment)
    expect(miss).toMatchObject({ problem: 'noTemplate' })
    expect(await told(miss!.id)).toHaveLength(1)
    // Someone without HR (onboarding) never reads why.
    expect(await as('employee').collection('starts').list({ where: { employment }, limit: 1 })).toEqual([])
  })

  it('[S86] a hire whose start lies more than the pack’s days in the past (staff taken over) starts no run and tells HR nothing; HR can still start one (OPEN-246)', async () => {
    const core = await hrCore([{ start: day(-4000), country: 'SE' }, { start: day(-31), country: 'SE' }, { start: day(-30), country: 'SE' }, { start: day(20), country: 'SE' }])
    await officeTemplate({ country: 'SE', legalEntity: core.se })
    const [years, month, late, coming] = core.refs as [string, string, string, string]
    const misses = async () => (await as('admin').notifications.list({ limit: 100 })).items.filter((n) => n.record.collection === 'starts').length
    const before = await misses()
    await Promise.all(core.refs.map((ref) => core.employments.raise('hired', ref)))
    await settle()
    for (const ref of [years, month]) {
      expect(await runOf(ref)).toBeUndefined()
      expect(await missOf(ref)).toBeUndefined()
    }
    expect(await misses()).toBe(before)
    // Up to 30 days late (a country without a pack, as Germany and Poland by default) is still a new hire.
    expect(await runOf(late)).toMatchObject({ state: 'open' })
    expect(await runOf(coming)).toMatchObject({ state: 'open' })
    expect(await hr.action('startOnboarding', { employment: years })).toMatchObject({ run: expect.any(String) })
  })
})
